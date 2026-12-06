const DIRECT_API_BASE = "https://api.catchmail.io/api/v1";
const PROXY_API_BASE = "/api/catchmail";
const STORAGE_KEY = "catchmail_active_address";
const MODE_STORAGE_KEY = "catchmail_request_mode";

const usernameInput = document.getElementById("usernameInput");
const domainSelect = document.getElementById("domainSelect");
const customDomainGroup = document.getElementById("customDomainGroup");
const customDomainInput = document.getElementById("customDomainInput");
const modeSelect = document.getElementById("modeSelect");
const activeEmailText = document.getElementById("activeEmailText");
const randomBtn = document.getElementById("randomBtn");
const applyBtn = document.getElementById("applyBtn");
const copyBtn = document.getElementById("copyBtn");
const refreshBtn = document.getElementById("refreshBtn");
const autoRefreshCheckbox = document.getElementById("autoRefreshCheckbox");
const feedbackBar = document.getElementById("feedbackBar");
const messageCountEl = document.getElementById("messageCount");
const lastSyncText = document.getElementById("lastSyncText");
const messageListEl = document.getElementById("messageList");
const messageReaderEl = document.getElementById("messageReader");
const deleteMsgBtn = document.getElementById("deleteMsgBtn");

let currentAddress = "";
let messages = [];
let selectedMessageId = null;
let selectedMessageDetail = null;
let activeBodyMode = "html";
let pollTimer = null;

function setFeedback(msg, type = "") {
  feedbackBar.textContent = msg;
  feedbackBar.className = "feedback-bar" + (type ? ` ${type}` : "");
}

function generateRandomUsername() {
  const chars = "abcdefghijklmnopqrstuvwxyz0123456789";
  let out = "tm_";
  for (let i = 0; i < 9; i++) {
    out += chars[Math.floor(Math.random() * chars.length)];
  }
  return out;
}

function getSelectedDomain() {
  if (domainSelect.value === "custom") {
    return customDomainInput.value.trim().toLowerCase().replace(/^@+/, "");
  }
  return domainSelect.value;
}

function syncDomainVisibility() {
  if (domainSelect.value === "custom") {
    customDomainGroup.classList.remove("hidden");
  } else {
    customDomainGroup.classList.add("hidden");
  }
}

async function requestCatchmail(pathWithQuery, options = {}) {
  const mode = modeSelect.value;
  const targets = [];

  if (mode === "direct") {
    targets.push(`${DIRECT_API_BASE}${pathWithQuery}`);
  } else if (mode === "proxy") {
    targets.push(`${PROXY_API_BASE}${pathWithQuery}`);
  } else {
    targets.push(`${DIRECT_API_BASE}${pathWithQuery}`);
    targets.push(`${PROXY_API_BASE}${pathWithQuery}`);
  }

  let lastError = null;

  for (let i = 0; i < targets.length; i++) {
    const url = targets[i];
    try {
      const res = await fetch(url, {
        ...options,
        headers: {
          Accept: "application/json",
          ...(options.headers || {})
        }
      });

      const contentType = res.headers.get("content-type") || "";
      const isJson = contentType.includes("application/json");
      const payload = isJson ? await res.json().catch(() => ({})) : await res.text().catch(() => "");

      if (!res.ok) {
        const apiMsg =
          typeof payload === "object" && payload !== null
            ? payload?.error?.message || payload?.message
            : "";
        throw new Error(apiMsg || `HTTP ${res.status} (${url})`);
      }

      if (typeof payload !== "object" || payload === null) {
        throw new Error(`Respons bukan JSON dari ${url}`);
      }

      if (mode === "auto" && i > 0) {
        setFeedback("Terhubung melalui proxy /api/catchmail.", "ok");
      }
      return payload;
    } catch (err) {
      lastError = err;
    }
  }

  const detail = lastError?.message || "Failed to fetch";
  if (detail.includes("Failed to fetch") || detail.includes("NetworkError")) {
    throw new Error(
      "Failed to fetch (kemungkinan terblokir CORS/ISP/adblocker atau API Catchmail sedang tidak merespons). Pastikan /api/catchmail sudah ter-deploy di Vercel."
    );
  }
  throw lastError;
}

function setActiveAddress(address, shouldFetch = true) {
  currentAddress = address.trim().toLowerCase();
  activeEmailText.textContent = currentAddress || "-";
  localStorage.setItem(STORAGE_KEY, currentAddress);

  const parts = currentAddress.split("@");
  if (parts.length === 2) {
    usernameInput.value = parts[0];
    if (parts[1] === "catchmail.io") {
      domainSelect.value = "catchmail.io";
      customDomainGroup.classList.add("hidden");
    } else {
      domainSelect.value = "custom";
      customDomainInput.value = parts[1];
      customDomainGroup.classList.remove("hidden");
    }
  }

  selectedMessageId = null;
  selectedMessageDetail = null;
  deleteMsgBtn.disabled = true;
  renderReaderEmpty("Pilih salah satu pesan di sebelah kiri untuk membaca konten lengkapnya.");

  if (shouldFetch && currentAddress) {
    fetchMailbox();
  }
}

function applyInputs() {
  const rawUser = usernameInput.value.trim().toLowerCase().replace(/[^a-z0-9._-]/g, "");
  const domain = getSelectedDomain();

  if (!rawUser) {
    setFeedback("Username tidak boleh kosong.", "error");
    return;
  }
  if (!domain || !domain.includes(".")) {
    setFeedback("Domain tidak valid. Masukkan domain yang benar (misal: catchmail.io).", "error");
    return;
  }

  setFeedback(`Mengaktifkan alamat ${rawUser}@${domain}...`, "ok");
  setActiveAddress(`${rawUser}@${domain}`, true);
}

async function fetchMailbox() {
  if (!currentAddress) return;

  refreshBtn.disabled = true;
  try {
    const query = `/mailbox?address=${encodeURIComponent(currentAddress)}&page=1&page_size=50`;
    const data = await requestCatchmail(query);

    messages = Array.isArray(data.messages) ? data.messages : [];
    messageCountEl.textContent = String(data.total ?? messages.length);
    lastSyncText.textContent = `Sinkron ${new Date().toLocaleTimeString("id-ID")}`;
    renderMessageList();

    if (selectedMessageId && !messages.some((m) => m.id === selectedMessageId)) {
      selectedMessageId = null;
      selectedMessageDetail = null;
      deleteMsgBtn.disabled = true;
      renderReaderEmpty("Pesan yang dipilih sudah tidak ada.");
    }
  } catch (err) {
    lastSyncText.textContent = "Gagal sinkron";
    setFeedback(`Gagal memuat kotak masuk: ${err.message}`, "error");
  } finally {
    refreshBtn.disabled = false;
  }
}

function renderMessageList() {
  if (!messages.length) {
    messageListEl.innerHTML = `<div class="empty-state">Belum ada pesan masuk untuk <strong>${escapeHtml(currentAddress)}</strong>.</div>`;
    return;
  }

  messageListEl.innerHTML = messages
    .map((msg) => {
      const isActive = msg.id === selectedMessageId ? "active" : "";
      const dateStr = msg.date ? new Date(msg.date).toLocaleString("id-ID") : "-";
      return `
        <div class="msg-item ${isActive}" data-id="${escapeAttr(msg.id)}">
          <div class="msg-from">${escapeHtml(msg.from || "(Tanpa Pengirim)")}</div>
          <div class="msg-subject">${escapeHtml(msg.subject || "(Tanpa Subjek)")}</div>
          <div class="msg-date">${escapeHtml(dateStr)}</div>
        </div>
      `;
    })
    .join("");

  messageListEl.querySelectorAll(".msg-item").forEach((el) => {
    el.addEventListener("click", () => {
      const id = el.getAttribute("data-id");
      if (id) openMessage(id);
    });
  });
}

async function openMessage(id) {
  if (!currentAddress || !id) return;
  selectedMessageId = id;
  deleteMsgBtn.disabled = false;
  renderMessageList();
  renderReaderEmpty("Memuat isi pesan...");

  try {
    const query = `/message/${encodeURIComponent(id)}?mailbox=${encodeURIComponent(currentAddress)}`;
    const data = await requestCatchmail(query);

    selectedMessageDetail = data;
    const hasHtml = Boolean(data?.body?.html);
    const hasText = Boolean(data?.body?.text);
    activeBodyMode = hasHtml ? "html" : hasText ? "text" : "text";
    renderMessageDetail();
  } catch (err) {
    renderReaderEmpty(`Gagal membuka pesan: ${err.message}`);
  }
}

function renderMessageDetail() {
  const d = selectedMessageDetail;
  if (!d) return;

  const htmlBody = d?.body?.html || "";
  const textBody = d?.body?.text || "(Tidak ada konten teks)";
  const attachments = Array.isArray(d.attachments) ? d.attachments : [];

  const attHtml = attachments.length
    ? `
      <div class="attachments-box">
        <strong>Lampiran (${attachments.length}):</strong>
        <ul>
          ${attachments
            .map((att) => {
              const dlUrl = att.download_url
                ? (att.download_url.startsWith("http")
                    ? att.download_url
                    : `${DIRECT_API_BASE}${att.download_url.replace(/^\/api\/v1/, "")}`)
                : "";
              const label = `${escapeHtml(att.filename || "file")} (${att.size ?? 0} bytes)`;
              return dlUrl
                ? `<li><a href="${escapeAttr(dlUrl)}" target="_blank" rel="noopener noreferrer">${label}</a></li>`
                : `<li>${label}</li>`;
            })
            .join("")}
        </ul>
      </div>
    `
    : "";

  const bodyView =
    activeBodyMode === "html" && htmlBody
      ? `<iframe class="html-frame" sandbox="" srcdoc="${escapeAttr(htmlBody)}"></iframe>`
      : `<pre class="text-body-pre">${escapeHtml(textBody)}</pre>`;

  messageReaderEl.innerHTML = `
    <div class="msg-meta-box">
      <p><strong>Subjek:</strong> ${escapeHtml(d.subject || "(Tanpa Subjek)")}</p>
      <p><strong>Dari:</strong> ${escapeHtml(d.from || "-")}</p>
      <p><strong>Kepada:</strong> ${escapeHtml(d.mailbox || currentAddress)}</p>
      <p><strong>Tanggal:</strong> ${escapeHtml(d.date ? new Date(d.date).toLocaleString("id-ID") : "-")}</p>
    </div>
    <div class="body-tabs">
      ${htmlBody ? `<button type="button" class="tab-btn ${activeBodyMode === "html" ? "active" : ""}" data-tab="html">HTML</button>` : ""}
      <button type="button" class="tab-btn ${activeBodyMode === "text" ? "active" : ""}" data-tab="text">Plain Text</button>
    </div>
    ${bodyView}
    ${attHtml}
  `;

  messageReaderEl.querySelectorAll(".tab-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      activeBodyMode = btn.getAttribute("data-tab") || "text";
      renderMessageDetail();
    });
  });
}

async function deleteSelectedMessage() {
  if (!selectedMessageId || !currentAddress) return;
  deleteMsgBtn.disabled = true;

  try {
    const query = `/message/${encodeURIComponent(selectedMessageId)}?mailbox=${encodeURIComponent(currentAddress)}`;
    await requestCatchmail(query, { method: "DELETE" });

    selectedMessageId = null;
    selectedMessageDetail = null;
    renderReaderEmpty("Pesan berhasil dihapus.");
    setFeedback("Pesan dihapus.", "ok");
    await fetchMailbox();
  } catch (err) {
    deleteMsgBtn.disabled = false;
    setFeedback(`Gagal menghapus pesan: ${err.message}`, "error");
  }
}

function renderReaderEmpty(text) {
  messageReaderEl.innerHTML = `<div class="empty-state">${escapeHtml(text)}</div>`;
}

function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function escapeAttr(str) {
  return escapeHtml(str);
}

function startPolling() {
  if (pollTimer) clearInterval(pollTimer);
  pollTimer = setInterval(() => {
    if (autoRefreshCheckbox.checked && currentAddress && document.visibilityState === "visible") {
      fetchMailbox();
    }
  }, 8000);
}

domainSelect.addEventListener("change", syncDomainVisibility);
modeSelect.addEventListener("change", () => {
  localStorage.setItem(MODE_STORAGE_KEY, modeSelect.value);
  if (currentAddress) fetchMailbox();
});
applyBtn.addEventListener("click", applyInputs);
randomBtn.addEventListener("click", () => {
  const domain = getSelectedDomain() || "catchmail.io";
  const addr = `${generateRandomUsername()}@${domain}`;
  setFeedback(`Alamat acak dibuat: ${addr}`, "ok");
  setActiveAddress(addr, true);
});
copyBtn.addEventListener("click", async () => {
  if (!currentAddress) return;
  try {
    await navigator.clipboard.writeText(currentAddress);
    setFeedback(`Tersalin ke clipboard: ${currentAddress}`, "ok");
  } catch {
    setFeedback("Gagal menyalin otomatis. Salin manual alamat di atas.", "error");
  }
});
refreshBtn.addEventListener("click", fetchMailbox);
deleteMsgBtn.addEventListener("click", deleteSelectedMessage);

// Init
const savedMode = localStorage.getItem(MODE_STORAGE_KEY);
if (savedMode && ["auto", "direct", "proxy"].includes(savedMode)) {
  modeSelect.value = savedMode;
}

const saved = localStorage.getItem(STORAGE_KEY);
if (saved && saved.includes("@")) {
  setActiveAddress(saved, true);
} else {
  setActiveAddress(`${generateRandomUsername()}@catchmail.io`, true);
}
startPolling();
