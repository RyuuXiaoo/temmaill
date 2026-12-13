const BASE_URL = window.location.origin;
const PROXY_API = "/api/catchmail"; // relatif: selalu ke domain yang sama (tanpa CORS)
const DIRECT_API = "https://api.catchmail.io/api/v1";
const DOMAINS = ["xs-pedia.cyou", "xs-pedia.cv", "xs-pedia.web.id"];
const DEFAULT_DOMAIN = DOMAINS[0];
const STORAGE_ADDR = "pow_catchmail_addr";

const FIRST_NAMES = [
  "aruna", "bagas", "citra", "dimas", "eka", "fajar", "gita", "hendra",
  "indah", "joko", "kirana", "lukman", "maya", "naufal", "oka", "putri",
  "rizky", "salsa", "taufik", "ulia", "vina", "wira", "yuni", "zaki",
  "adrian", "bima", "chandra", "deni", "elena", "felix", "galih", "hana"
];

const GOOD_WORDS = [
  "senja", "angkasa", "samudra", "pelita", "cakrawala", "bayu", "kencana",
  "mutiara", "lentera", "aroma", "cendana", "nirwana", "surya", "bintang",
  "rembulan", "merpati", "anggrek", "samudera", "harmoni", "karsa", "citra",
  "mega", "fajar", "nusa", "ruang", "padi", "kopi", "teh", "langit", "awan"
];

const navMailBtn = document.getElementById("navMailBtn");
const navDocsBtn = document.getElementById("navDocsBtn");
const backFromDocsBtn = document.getElementById("backFromDocsBtn");
const mailboxView = document.getElementById("mailboxView");
const docsView = document.getElementById("docsView");

const usernameInput = document.getElementById("usernameInput");
const domainSelect = document.getElementById("domainSelect");
const copyBtn = document.getElementById("copyBtn");
const linkBtn = document.getElementById("linkBtn");
const randomBtn = document.getElementById("randomBtn");
const refreshBtn = document.getElementById("refreshBtn");
const createEmailBtn = document.getElementById("createEmailBtn");
const latestMsgBtn = document.getElementById("latestMsgBtn");
const activeEmailText = document.getElementById("activeEmailText");
const statusDot = document.getElementById("statusDot");
const statusText = document.getElementById("statusText");
const noticeText = document.getElementById("noticeText");
const inboxMeta = document.getElementById("inboxMeta");
const messageListEl = document.getElementById("messageList");
const detailPanel = document.getElementById("messageDetailPanel");
const backToListBtn = document.getElementById("backToListBtn");
const tabHtmlBtn = document.getElementById("tabHtmlBtn");
const tabTextBtn = document.getElementById("tabTextBtn");
const deleteBtn = document.getElementById("deleteBtn");
const detailSubject = document.getElementById("detailSubject");
const detailFrom = document.getElementById("detailFrom");
const detailDate = document.getElementById("detailDate");
const detailTo = document.getElementById("detailTo");
const detailBodyWrap = document.getElementById("detailBodyWrap");
const detailAttachments = document.getElementById("detailAttachments");

let currentEmail = "";
let messages = [];
let selectedId = null;
let selectedDetail = null;
let bodyMode = "html";
let timer = null;

function switchPage(pageName, updateHash = true) {
  const isDocs = pageName === "docs";
  mailboxView.classList.toggle("hidden", isDocs);
  docsView.classList.toggle("hidden", !isDocs);
  navMailBtn.classList.toggle("active", !isDocs);
  navDocsBtn.classList.toggle("active", isDocs);

  if (updateHash) {
    const targetHash = isDocs ? "#api-docs" : "";
    if (window.location.hash !== targetHash) {
      history.replaceState(null, "", window.location.pathname + targetHash);
    }
  }
}

function setNotice(msg, kind = "") {
  noticeText.textContent = msg;
  noticeText.className = "notice-text" + (kind ? ` ${kind}` : "");
}

function setOnlineStatus(ok, text) {
  online = ok;
  statusDot.className = "status-dot" + (ok ? "" : " err");
  statusText.textContent = text;
}

function pick(arr) {
  return arr[Math.floor(Math.random() * arr.length)];
}

function randomUsername() {
  const num = Math.floor(10 + Math.random() * 890);
  const style = Math.floor(Math.random() * 3);
  if (style === 0) {
    return `${pick(FIRST_NAMES)}.${pick(GOOD_WORDS)}${num}`;
  }
  if (style === 1) {
    return `${pick(GOOD_WORDS)}_${pick(FIRST_NAMES)}${Math.floor(1 + Math.random() * 99)}`;
  }
  return `${pick(FIRST_NAMES)}${pick(GOOD_WORDS)}${num}`;
}

function currentDomain() {
  const v = domainSelect.value;
  return DOMAINS.includes(v) ? v : DEFAULT_DOMAIN;
}

function parseAddressFromPath() {
  const rawPath = decodeURIComponent(window.location.pathname || "/").replace(/^\/+|\/+$/g, "");
  if (!rawPath) return "";
  if (rawPath.includes("@")) {
    const clean = rawPath.trim().toLowerCase();
    const parts = clean.split("@");
    const user = (parts[0] || "").replace(/[^a-z0-9._+-]/g, "");
    const dom = DOMAINS.includes(parts[1]) ? parts[1] : currentDomain();
    if (user) {
      return `${user}@${dom}`;
    }
  } else {
    const user = rawPath.trim().toLowerCase().replace(/[^a-z0-9._+-]/g, "");
    if (user && !user.includes(".")) {
      return `${user}@${currentDomain()}`;
    }
  }
  return "";
}

function applyEmail(email, updateUrl = false) {
  const clean = email.trim().toLowerCase();
  const user = (clean.split("@")[0] || "").replace(/[^a-z0-9._+-]/g, "") || randomUsername();
  const wanted = clean.split("@")[1];
  const domain = DOMAINS.includes(wanted) ? wanted : currentDomain();
  currentEmail = `${user}@${domain}`;

  usernameInput.value = user;
  domainSelect.value = domain;
  activeEmailText.textContent = currentEmail;
  localStorage.setItem(STORAGE_ADDR, currentEmail);

  if (updateUrl) {
    const nextPath = `/${encodeURIComponent(currentEmail)}`;
    if (window.location.pathname !== nextPath) {
      window.history.replaceState({}, "", nextPath);
    }
  }

  closeDetail();
  loadMailbox();
}

// CatchMail: batas laju 1 permintaan / 20 detik (HTTP 429 + header Retry-After).
const POLL_MS = 21000;
let rateLimitUntil = 0;   // kapan boleh request lagi (setelah kena 429)
let cooldownTotal = 0;    // total ms hitung mundur yang sedang berjalan
let nextPollAt = Date.now() + POLL_MS;
let detailLoading = false;
let online = true;
const detailCache = new Map();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function apiErrorMessage(data, status) {
  if (data && typeof data === "object") {
    if (typeof data.detail === "string") return data.detail; // format CatchMail: {"detail": "..."}
    if (data.error?.message) return data.error.message;
  }
  return `HTTP ${status}`;
}

function cooldownLeftMs() {
  return Math.max(0, rateLimitUntil - Date.now());
}

// Tampilan hitung mundur real-time (notice + panel detail)
function renderCountdown() {
  const left = cooldownLeftMs();
  const secs = Math.ceil(left / 1000);
  if (left > 0) {
    setNotice(`⏳ Batas laju API CatchMail, lanjut otomatis dalam ${secs} detik...`, "");
  } else if (noticeText.textContent.startsWith("⏳")) {
    setNotice("", "");
  }
  if (detailLoading) {
    if (left > 0) {
      const pct = cooldownTotal ? Math.min(100, ((cooldownTotal - left) / cooldownTotal) * 100) : 0;
      detailBodyWrap.innerHTML = `
        <div class="cooldown-box">
          <div class="cooldown-num">${secs}</div>
          <div class="cooldown-label">detik lagi, pesan akan tampil otomatis</div>
          <div class="cooldown-bar"><span style="width:${pct}%"></span></div>
        </div>`;
    } else {
      detailBodyWrap.innerHTML = `<pre class="msg-text-pre">Memuat konten...</pre>`;
    }
  }
}

async function waitCooldown() {
  const start = cooldownLeftMs();
  if (start <= 0) return;
  cooldownTotal = start;
  while (cooldownLeftMs() > 0) {
    renderCountdown();
    await sleep(250);
  }
  renderCountdown();
}

// Semua request dijalankan satu per satu agar tidak saling tabrakan batas laju
let apiChain = Promise.resolve();
function callCatchmail(pathAndQuery, method = "GET") {
  const run = () => callCatchmailRaw(pathAndQuery, method, 0);
  const result = apiChain.then(run, run);
  apiChain = result.catch(() => {});
  return result;
}

async function callCatchmailRaw(pathAndQuery, method, attempt) {
  if (cooldownLeftMs() > 25000) {
    throw new Error(`Batas laju API, coba lagi ${Math.ceil(cooldownLeftMs() / 1000)} detik lagi`);
  }
  await waitCooldown();

  // Proxy Vercel dulu; jika proxy tidak bisa dijangkau, coba langsung ke CatchMail
  const endpoints = [`${PROXY_API}${pathAndQuery}`, `${DIRECT_API}${pathAndQuery}`];
  let lastErr = null;

  try {
    for (const url of endpoints) {
      try {
        const res = await fetch(url, {
          method,
          headers: { Accept: "application/json" },
          cache: "no-store"
        });

        if (res.status === 429) {
          const retryAfter = parseInt(res.headers.get("retry-after") || "", 10);
          const secs = Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter : 20;
          rateLimitUntil = Date.now() + secs * 1000;
          if (attempt < 2) return await callCatchmailRaw(pathAndQuery, method, attempt + 1);
          throw new Error(`Batas laju terlampaui, tunggu ${secs} detik`);
        }

        if (res.status === 204 || (method === "DELETE" && res.ok)) return {};

        const ct = res.headers.get("content-type") || "";
        const data = ct.includes("application/json")
          ? await res.json().catch(() => ({}))
          : await res.text().catch(() => "");

        if (!res.ok) {
          const e = new Error(apiErrorMessage(data, res.status));
          e.fromApi = true; // jawaban resmi dari server: jangan coba endpoint lain
          throw e;
        }
        if (typeof data !== "object" || data === null) {
          throw new Error("Respons tidak valid");
        }
        return data;
      } catch (err) {
        lastErr = err;
        if (err.fromApi || /Batas laju/.test(err.message)) break;
      }
    }
    throw lastErr || new Error("Gagal terhubung ke API");
  } finally {
    // setiap request mengundur jadwal cek otomatis berikutnya
    nextPollAt = Date.now() + POLL_MS;
  }
}

let mailboxLoading = false;
async function loadMailbox(autoOpenLatest = false) {
  if (!currentEmail || mailboxLoading) return;
  mailboxLoading = true;
  refreshBtn.disabled = true;
  latestMsgBtn.disabled = true;
  try {
    const q = `/mailbox?address=${encodeURIComponent(currentEmail)}&page=1&page_size=50`;
    const data = await callCatchmail(q, "GET");
    messages = Array.isArray(data.messages) ? data.messages : [];
    const total = data.total ?? messages.length;
    inboxMeta.textContent = `${total} pesan • ${new Date().toLocaleTimeString("id-ID")}`;
    setOnlineStatus(true, "Online");
    setNotice("", "");
    renderList();

    if (autoOpenLatest && messages.length > 0) {
      await openDetail(messages[0].id);
      setNotice("Menampilkan pesan terbaru.", "ok");
    } else if (autoOpenLatest && messages.length === 0) {
      setNotice("Belum ada pesan masuk di kotak masuk ini.", "err");
    }
  } catch (err) {
    if (/Batas laju/.test(err.message)) {
      setOnlineStatus(true, "Online");
      setNotice(err.message, "");
    } else {
      setOnlineStatus(false, "Offline / gagal cek");
      setNotice(`Gagal memuat: ${err.message}`, "err");
    }
  } finally {
    mailboxLoading = false;
    refreshBtn.disabled = false;
    latestMsgBtn.disabled = false;
  }
}

function renderList() {
  if (!messages.length) {
    messageListEl.innerHTML = `
      <div class="waiting-state">
        <div class="spinner-ring" aria-hidden="true"></div>
        <div class="waiting-bubble">Menunggu pesan masuk..</div>
      </div>
    `;
    return;
  }

  messageListEl.innerHTML = messages
    .map((m) => {
      const activeClass = m.id === selectedId ? "selected" : "";
      const timeStr = m.date
        ? new Date(m.date).toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" })
        : "";
      return `
        <div class="msg-row ${activeClass}" data-id="${escapeAttr(m.id)}">
          <div class="msg-row-top">
            <span class="msg-row-sender">${escapeHtml(m.from || "(Tanpa Pengirim)")}</span>
            <span class="msg-row-time">${escapeHtml(timeStr)}</span>
          </div>
          <div class="msg-row-subject">${escapeHtml(m.subject || "(Tanpa Subjek)")}</div>
        </div>
      `;
    })
    .join("");

  messageListEl.querySelectorAll(".msg-row").forEach((row) => {
    row.addEventListener("click", () => {
      const id = row.getAttribute("data-id");
      if (id) openDetail(id);
    });
  });
}

async function openDetail(id) {
  if (!id || !currentEmail) return;
  selectedId = id;
  selectedDetail = null;
  renderList();
  detailPanel.classList.remove("hidden");
  detailTo.textContent = `kepada: ${currentEmail}`;
  detailAttachments.classList.add("hidden");

  const row = messages.find((m) => m.id === id);
  detailSubject.textContent = row?.subject || "Memuat pesan...";
  detailFrom.textContent = row?.from || "-";
  detailDate.textContent = row?.date ? new Date(row.date).toLocaleString("id-ID") : "-";

  const cacheKey = `${currentEmail}|${id}`;
  if (detailCache.has(cacheKey)) {
    selectedDetail = detailCache.get(cacheKey);
    bodyMode = selectedDetail?.body?.html ? "html" : "text";
    renderDetail();
    return;
  }

  detailLoading = true;
  detailBodyWrap.innerHTML = `<pre class="msg-text-pre">Memuat konten...</pre>`;
  renderCountdown();

  try {
    const q = `/message/${encodeURIComponent(id)}?mailbox=${encodeURIComponent(currentEmail)}`;
    const d = await callCatchmail(q, "GET");
    detailCache.set(cacheKey, d);
    if (selectedId !== id) return; // user sudah pindah ke pesan lain
    detailLoading = false;
    selectedDetail = d;
    bodyMode = d?.body?.html ? "html" : "text";
    renderDetail();
  } catch (err) {
    if (selectedId !== id) return;
    detailLoading = false;
    detailSubject.textContent = "Gagal membuka pesan";
    detailBodyWrap.innerHTML = `<pre class="msg-text-pre">${escapeHtml(err.message)}</pre>`;
  } finally {
    if (selectedId === id) detailLoading = false;
  }
}

function renderDetail() {
  const d = selectedDetail;
  if (!d) return;

  const htmlContent = d?.body?.html || "";
  const textContent = d?.body?.text || "(Tidak ada teks)";
  const toStr = Array.isArray(d.to) ? d.to.join(", ") : d.mailbox || currentEmail;

  detailSubject.textContent = d.subject || "(Tanpa Subjek)";
  detailFrom.textContent = d.from || "-";
  detailDate.textContent = d.date ? new Date(d.date).toLocaleString("id-ID") : "-";
  detailTo.textContent = `kepada: ${toStr}`;

  tabHtmlBtn.classList.toggle("hidden", !htmlContent);
  tabHtmlBtn.classList.toggle("active", bodyMode === "html" && Boolean(htmlContent));
  tabTextBtn.classList.toggle("active", bodyMode === "text" || !htmlContent);

  if (bodyMode === "html" && htmlContent) {
    detailBodyWrap.innerHTML = `<iframe class="msg-iframe" sandbox="" srcdoc="${escapeAttr(htmlContent)}"></iframe>`;
  } else {
    detailBodyWrap.innerHTML = `<pre class="msg-text-pre">${escapeHtml(textContent)}</pre>`;
  }

  const atts = Array.isArray(d.attachments) ? d.attachments : [];
  if (atts.length) {
    detailAttachments.classList.remove("hidden");
    detailAttachments.innerHTML = `
      <strong>Lampiran (${atts.length}):</strong>
      <ul>
        ${atts
          .map((a) => {
            const url = a.download_url
              ? a.download_url.startsWith("http")
                ? a.download_url
                : `${PROXY_API}${a.download_url.replace(/^\/api\/v1/, "")}`
              : "";
            const label = `${escapeHtml(a.filename || "lampiran")} (${a.size ?? 0} B)`;
            return url
              ? `<li><a href="${escapeAttr(url)}" target="_blank" rel="noopener noreferrer">${label}</a></li>`
              : `<li>${label}</li>`;
          })
          .join("")}
      </ul>
    `;
  } else {
    detailAttachments.classList.add("hidden");
  }
}

function closeDetail() {
  detailLoading = false;
  selectedId = null;
  selectedDetail = null;
  detailPanel.classList.add("hidden");
  renderList();
}

async function deleteMessage() {
  if (!selectedId || !currentEmail) return;
  deleteBtn.disabled = true;
  try {
    const q = `/message/${encodeURIComponent(selectedId)}?mailbox=${encodeURIComponent(currentEmail)}`;
    await callCatchmail(q, "DELETE");
    detailCache.delete(`${currentEmail}|${selectedId}`);
    closeDetail();
    setNotice("Pesan dihapus.", "ok");
    await loadMailbox(false);
  } catch (err) {
    setNotice(`Gagal hapus: ${err.message}`, "err");
  } finally {
    deleteBtn.disabled = false;
  }
}

function escapeHtml(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function escapeAttr(s) {
  return escapeHtml(s);
}

navMailBtn.addEventListener("click", () => switchPage("mail", true));
navDocsBtn.addEventListener("click", () => switchPage("docs", true));
backFromDocsBtn.addEventListener("click", () => switchPage("mail", true));

domainSelect.addEventListener("change", () => {
  const u = usernameInput.value.trim() || randomUsername();
  applyEmail(`${u}@${currentDomain()}`, true);
});

usernameInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter") {
    const u = usernameInput.value.trim() || randomUsername();
    applyEmail(`${u}@${currentDomain()}`, true);
  }
});

usernameInput.addEventListener("change", () => {
  const u = usernameInput.value.trim() || randomUsername();
  applyEmail(`${u}@${currentDomain()}`, true);
});

createEmailBtn.addEventListener("click", () => {
  const raw = usernameInput.value.trim();
  const u = raw ? raw.toLowerCase().replace(/[^a-z0-9._+-]/g, "") : randomUsername();
  applyEmail(`${u}@${currentDomain()}`, true);
  setNotice(`Email aktif dibuat: ${u}@${currentDomain()}`, "ok");
});

latestMsgBtn.addEventListener("click", () => {
  loadMailbox(true);
});

randomBtn.addEventListener("click", () => {
  const generated = randomUsername();
  applyEmail(`${generated}@${currentDomain()}`, true);
  setNotice(`Username acak: ${generated}`, "ok");
});

refreshBtn.addEventListener("click", () => {
  loadMailbox(false);
});

copyBtn.addEventListener("click", async () => {
  if (!currentEmail) return;
  try {
    await navigator.clipboard.writeText(currentEmail);
    setNotice(`Tersalin: ${currentEmail}`, "ok");
  } catch {
    setNotice("Gagal menyalin otomatis.", "err");
  }
});

linkBtn.addEventListener("click", async () => {
  if (!currentEmail) return;
  const shareUrl = `${BASE_URL}/${encodeURIComponent(currentEmail)}`;
  window.history.replaceState({}, "", `/${encodeURIComponent(currentEmail)}`);
  try {
    await navigator.clipboard.writeText(shareUrl);
    setNotice(`Link tersalin: ${shareUrl}`, "ok");
  } catch {
    setNotice(shareUrl, "ok");
  }
});

backToListBtn.addEventListener("click", closeDetail);
tabHtmlBtn.addEventListener("click", () => {
  bodyMode = "html";
  renderDetail();
});
tabTextBtn.addEventListener("click", () => {
  bodyMode = "text";
  renderDetail();
});
deleteBtn.addEventListener("click", async () => {
  if (!selectedId) return;
  const ok = await confirmComic();
  if (ok) deleteMessage();
});

window.addEventListener("popstate", () => {
  const fromUrl = parseAddressFromPath();
  if (fromUrl) {
    applyEmail(fromUrl, false);
  }
  switchPage(window.location.hash === "#api-docs" ? "docs" : "mail", false);
});

if (window.location.hash === "#api-docs" || window.location.hash === "#gmail-docs") {
  switchPage("docs", false);
}

const urlEmail = parseAddressFromPath();
const savedEmail = localStorage.getItem(STORAGE_ADDR);
if (urlEmail) {
  applyEmail(urlEmail, false);
} else if (savedEmail && savedEmail.includes("@")) {
  applyEmail(savedEmail, false);
} else {
  applyEmail(`${randomUsername()}@${DEFAULT_DOMAIN}`, false);
}

// Ticker 1 detik: hitung mundur real-time + jadwal cek otomatis
timer = setInterval(() => {
  const now = Date.now();
  const cd = cooldownLeftMs();

  if (cd > 0) {
    renderCountdown();
  } else if (noticeText.textContent.startsWith("⏳")) {
    setNotice("", "");
  }

  if (online) {
    if (mailboxLoading) {
      statusText.textContent = "Online • memeriksa pesan...";
    } else if (cd > 0) {
      statusText.textContent = `Online • menunggu batas laju ${Math.ceil(cd / 1000)} dtk`;
    } else {
      const left = Math.max(0, Math.ceil((nextPollAt - now) / 1000));
      statusText.textContent = `Online • cek berikutnya ${left} dtk`;
    }
  } else {
    const left = Math.max(0, Math.ceil((nextPollAt - now) / 1000));
    statusText.textContent = `Offline / gagal cek • coba lagi ${left} dtk`;
  }

  if (currentEmail && document.visibilityState === "visible" && !mailboxLoading && !detailLoading && now >= nextPollAt) {
    loadMailbox(false);
  }
}, 1000);

// Tampilkan base URL sesuai domain yang sedang dipakai di halaman dokumentasi
const baseUrlText = document.getElementById("baseUrlText");
if (baseUrlText) baseUrlText.textContent = window.location.origin;

// ---- Pop-up konfirmasi gaya komik
const confirmModal = document.getElementById("confirmModal");
const confirmOkBtn = document.getElementById("confirmOkBtn");
const confirmCancelBtn = document.getElementById("confirmCancelBtn");

function confirmComic() {
  return new Promise((resolve) => {
    confirmModal.classList.remove("hidden");
    void confirmModal.offsetWidth; // paksa reflow supaya animasi jalan
    confirmModal.classList.add("show");
    confirmCancelBtn.focus();

    const finish = (result) => {
      confirmModal.classList.remove("show");
      setTimeout(() => confirmModal.classList.add("hidden"), 220);
      confirmOkBtn.removeEventListener("click", onOk);
      confirmCancelBtn.removeEventListener("click", onCancel);
      confirmModal.removeEventListener("click", onOverlay);
      document.removeEventListener("keydown", onKey);
      resolve(result);
    };
    const onOk = () => finish(true);
    const onCancel = () => finish(false);
    const onOverlay = (e) => { if (e.target === confirmModal) finish(false); };
    const onKey = (e) => { if (e.key === "Escape") finish(false); };

    confirmOkBtn.addEventListener("click", onOk);
    confirmCancelBtn.addEventListener("click", onCancel);
    confirmModal.addEventListener("click", onOverlay);
    document.addEventListener("keydown", onKey);
  });
}
