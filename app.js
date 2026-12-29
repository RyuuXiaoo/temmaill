const BASE_URL = window.location.origin;
const PROXY_API = "/api/v1"; // relatif: selalu ke domain yang sama (tanpa CORS)
const LS_DOMAINS = "xsmail_domains_v1";
let DOMAINS = [];          // diisi otomatis dari server (/api/v1/domains)
let HIDDEN_DOMAINS = [];
const isUsableDomain = (d) => /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(d || "") && !HIDDEN_DOMAINS.includes(d);
const STORAGE_ADDR = "pow_catchmail_addr";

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
const detailId = document.getElementById("detailId");
const refreshWarn = document.getElementById("refreshWarn");
const docsLiveList = document.getElementById("docsLiveList");
const docsLiveEmail = document.getElementById("docsLiveEmail");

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

// Username benar-benar acak: huruf kecil + angka, panjang 8-12 karakter, diawali huruf
function randomUsername() {
  const letters = "abcdefghijklmnopqrstuvwxyz";
  const chars = letters + "0123456789";
  const len = 8 + (randInt(5)); // 8..12
  let out = letters[randInt(letters.length)];
  for (let i = 1; i < len; i++) out += chars[randInt(chars.length)];
  return out;
}

function randInt(max) {
  const buf = new Uint32Array(1);
  crypto.getRandomValues(buf);
  return buf[0] % max;
}

function currentDomain() {
  const v = domainSelect.value;
  return v || DOMAINS[0] || "";
}

function setDomainOptions(list) {
  const keep = domainSelect.value;
  domainSelect.replaceChildren(...list.map((d) => new Option(d, d)));
  if (keep && isUsableDomain(keep)) selectDomain(keep);
}

function selectDomain(domain) {
  if (![...domainSelect.options].some((o) => o.value === domain)) domainSelect.add(new Option(domain, domain));
  domainSelect.value = domain;
}

function useDomains(data) {
  HIDDEN_DOMAINS = data.hidden || [];
  DOMAINS = data.domains;
  setDomainOptions(DOMAINS);
}

async function loadDomains() {
  try {
    const res = await fetch(`${PROXY_API}/domains`, { cache: "no-store", signal: AbortSignal.timeout(10000) });
    const data = await res.json();
    if (!res.ok || !data.domains?.length) throw new Error();
    useDomains(data);
    localStorage.setItem(LS_DOMAINS, JSON.stringify(data));
    fillDocs();
  } catch {
    if (!DOMAINS.length) setNotice("Gagal memuat daftar domain, coba muat ulang halaman.", "err");
  }
}

function parseAddressFromPath() {
  const rawPath = decodeURIComponent(window.location.pathname || "/").replace(/^\/+|\/+$/g, "");
  if (!rawPath) return "";
  if (rawPath.includes("@")) {
    const clean = rawPath.trim().toLowerCase();
    const parts = clean.split("@");
    const user = (parts[0] || "").replace(/[^a-z0-9._+-]/g, "");
    const dom = isUsableDomain(parts[1]) ? parts[1] : currentDomain();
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
  const domain = isUsableDomain(wanted) ? wanted : currentDomain();
  if (!domain) return;
  if (`${user}@${domain}` !== currentEmail) checkedIds.clear();
  currentEmail = `${user}@${domain}`;

  usernameInput.value = user;
  selectDomain(domain);
  activeEmailText.textContent = currentEmail;
  localStorage.setItem(STORAGE_ADDR, currentEmail);

  if (updateUrl) {
    const nextPath = `/${encodeURIComponent(currentEmail)}`;
    if (window.location.pathname !== nextPath) {
      window.history.replaceState({}, "", nextPath);
    }
  }

  closeDetail();
  messages = readList(currentEmail);
  inboxMeta.textContent = `${messages.length} pesan`;
  renderList();
  loadMailbox();
}

// Jika kena batas laju (HTTP 429), tunggu sesuai header Retry-After.
const POLL_MS = 5000;       // cek pesan masuk otomatis tiap 5 detik
const SPACING_MS = 1100;    // jarak aman antar request untuk prefetch di latar belakang
let rateLimitUntil = 0;     // kapan boleh request lagi (setelah kena 429)
let cooldownTotal = 0;
let lastReqAt = 0;
let nextPollAt = Date.now() + POLL_MS;
let detailLoading = false;
let online = true;
let userBusy = 0;           // >0 = ada aksi user; prefetch latar belakang mengalah
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---- Hitung mundur batas laju tetap jalan walau halaman di-refresh (disimpan di localStorage)
const LS_RL = "xsmail_rl_v1";
(function restoreRateState() {
  try {
    const st = JSON.parse(localStorage.getItem(LS_RL) || "{}");
    const now = Date.now();
    if (st.rateLimitUntil > now && st.rateLimitUntil - now <= 120000) rateLimitUntil = st.rateLimitUntil;
    if (st.lastReqAt > now - 120000 && st.lastReqAt <= now) lastReqAt = st.lastReqAt;
    if (st.nextPollAt > now && st.nextPollAt - now <= POLL_MS) nextPollAt = st.nextPollAt;
  } catch {}
})();
function persistRateState() {
  try { localStorage.setItem(LS_RL, JSON.stringify({ rateLimitUntil, lastReqAt, nextPollAt })); } catch {}
}
setInterval(persistRateState, 500);
window.addEventListener("pagehide", persistRateState);
document.addEventListener("visibilitychange", persistRateState);

// ---- Penyimpanan lokal: pesan yang sudah pernah dimuat tampil instan
const LS_LIST = "xsmail_list_v1";
const LS_DETAIL = "xsmail_detail_v1";
function lsGet(k, def) {
  try { return JSON.parse(localStorage.getItem(k)) || def; } catch { return def; }
}
function lsSet(k, v) {
  try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch { return false; }
}
const detailCache = new Map(Object.entries(lsGet(LS_DETAIL, {})));
const detailKey = (id) => `${currentEmail}|${id}`;

function slimDetail(d) {
  return {
    id: d.id, mailbox: d.mailbox, from: d.from, to: d.to, subject: d.subject,
    date: d.date, size: d.size, body: d.body, attachments: d.attachments
  };
}
function saveDetail(key, d) {
  detailCache.delete(key);
  detailCache.set(key, slimDetail(d));
  while (detailCache.size > 40) detailCache.delete(detailCache.keys().next().value);
  if (!lsSet(LS_DETAIL, Object.fromEntries(detailCache))) {
    while (detailCache.size > 10) detailCache.delete(detailCache.keys().next().value);
    lsSet(LS_DETAIL, Object.fromEntries(detailCache));
  }
}
function dropDetail(key) {
  detailCache.delete(key);
  lsSet(LS_DETAIL, Object.fromEntries(detailCache));
}
function saveList(email, list) {
  const all = lsGet(LS_LIST, {});
  delete all[email];
  all[email] = { messages: list.slice(0, 50), ts: Date.now() };
  const keys = Object.keys(all);
  while (keys.length > 8) delete all[keys.shift()];
  lsSet(LS_LIST, all);
}
function readList(email) {
  const e = lsGet(LS_LIST, {})[email];
  return Array.isArray(e?.messages) ? e.messages : [];
}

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

function updateRefreshLabel() {
  const cd = Math.ceil(cooldownLeftMs() / 1000);
  refreshBtn.textContent = mailboxLoading ? "MEMERIKSA..." : cd > 0 ? `REFRESH (${cd})` : "REFRESH";
}

// Tampilan status batas laju: hanya muncul kalau ada yang sedang menunggu isi pesan
function renderCountdown() {
  const left = cooldownLeftMs();
  const secs = Math.ceil(left / 1000);
  const userWaiting = detailLoading || userBusy > 0;
  if (left > 0 && userWaiting) {
    setNotice(`⏳ Menunggu giliran server email, ${secs} detik...`, "");
  } else if (noticeText.textContent.startsWith("⏳")) {
    setNotice("", "");
  }
  if (detailLoading && !selectedDetail) {
    const wait = Math.max(left, lastReqAt + SPACING_MS - Date.now());
    const txt = wait > 0 ? `Isi pesan tampil otomatis dalam ${Math.ceil(wait / 1000)} detik...` : "Mengambil isi pesan...";
    let pre = detailBodyWrap.querySelector(".msg-text-pre[data-loading]");
    if (!pre) {
      detailBodyWrap.innerHTML = `<pre class="msg-text-pre" data-loading="1"></pre>`;
      pre = detailBodyWrap.querySelector("pre");
    }
    pre.textContent = txt;
  }
  updateRefreshLabel();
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
function callCatchmail(pathAndQuery, method = "GET", proxyExtra = "") {
  const run = () => callCatchmailRaw(pathAndQuery, method, 0, proxyExtra);
  const result = apiChain.then(run, run);
  apiChain = result.catch(() => {});
  return result;
}

async function callCatchmailRaw(pathAndQuery, method, attempt) {
  if (cooldownLeftMs() > 25000) {
    throw new Error(`Batas laju API, coba lagi ${Math.ceil(cooldownLeftMs() / 1000)} detik lagi`);
  }
  await waitCooldown();
  try {
    lastReqAt = Date.now();
    persistRateState();
    const res = await fetch(`${PROXY_API}${pathAndQuery}`, {
      method, headers: { Accept: "application/json" }, cache: "no-store", signal: AbortSignal.timeout(20000)
    });
    if (res.status === 429) {
      const secs = parseInt(res.headers.get("retry-after") || "", 10) || 10;
      rateLimitUntil = Date.now() + secs * 1000;
      if (attempt < 1) return await callCatchmailRaw(pathAndQuery, method, attempt + 1);
      throw new Error(`Batas laju terlampaui, tunggu ${secs} detik`);
    }
    if (res.status === 204) return {};
    const data = await res.json().catch(() => null);
    if (!res.ok) throw new Error(apiErrorMessage(data, res.status));
    if (!data) throw new Error("Respons tidak valid");
    return data;
  } finally {
    nextPollAt = Date.now() + POLL_MS;
  }
}

// Ambil isi pesan langsung (tanpa antre), simpan ke cache
async function fetchDetailFast(email, id) {
  const key = `${email}|${id}`;
  if (detailCache.has(key)) return detailCache.get(key);
  try {
    const res = await fetch(`${PROXY_API}/message/${encodeURIComponent(id)}?mailbox=${encodeURIComponent(email)}`, { cache: "no-store" });
    if (!res.ok) return null;
    const d = await res.json();
    saveDetail(key, d);
    return d;
  } catch {
    return null;
  }
}

// ---- Prefetch isi pesan terbaru di latar belakang, supaya saat diklik langsung tampil
let prefetchRunning = false;
async function prefetchDetails() {
  if (prefetchRunning || !currentEmail) return;
  prefetchRunning = true;
  const email = currentEmail;
  try {
    const targets = messages.slice(0, 2).map((m) => m.id).filter((id) => !detailCache.has(`${email}|${id}`));
    for (const id of targets) {
      if (email !== currentEmail) return;
      const fast = await fetchDetailFast(email, id);
      if (fast) {
        if (selectedId === id && detailLoading && email === currentEmail) {
          detailLoading = false;
          selectedDetail = fast;
          bodyMode = fast?.body?.html ? "html" : "text";
          renderDetail();
        }
        continue;
      }
      while (Date.now() < lastReqAt + SPACING_MS || cooldownLeftMs() > 0) {
        if (userBusy > 0 || email !== currentEmail) return;
        await sleep(500);
      }
      if (userBusy > 0 || email !== currentEmail) return;
      if (detailCache.has(`${email}|${id}`)) continue;
      try {
        const d = await callCatchmail(`/message/${encodeURIComponent(id)}?mailbox=${encodeURIComponent(email)}`, "GET");
        saveDetail(`${email}|${id}`, d);
        if (selectedId === id && detailLoading && email === currentEmail) {
          detailLoading = false;
          selectedDetail = d;
          bodyMode = d?.body?.html ? "html" : "text";
          renderDetail();
        }
      } catch {
        return;
      }
    }
  } finally {
    prefetchRunning = false;
    if (email === currentEmail && !selectedId && messages.length) renderList();
  }
}

let mailboxLoading = false;
let pendingRefresh = null;
async function loadMailbox(autoOpenLatest = false, manual = false) {
  if (!currentEmail) return;
  if (mailboxLoading) {
    // refresh manual saat sedang memeriksa: antre, jangan diabaikan
    if (manual || autoOpenLatest) pendingRefresh = { autoOpenLatest };
    return;
  }
  mailboxLoading = true;
  const isUser = manual || autoOpenLatest;
  if (isUser) userBusy++;
  updateRefreshLabel();
  const email = currentEmail;
  try {
    const q = `/mailbox?address=${encodeURIComponent(email)}&page=1&page_size=50`;
    // lewat proxy: minta sekalian isi pesan terbaru yang belum tersimpan (1 panggilan, tanpa menunggu lagi)
    const cachedIds = [...detailCache.keys()]
      .filter((k) => k.startsWith(`${email}|`))
      .map((k) => k.slice(email.length + 1))
      .slice(-30);
    const extra = `&with_latest=1&cached=${encodeURIComponent(cachedIds.join(","))}`;
    const data = await callCatchmail(q, "GET", extra);
    if (email !== currentEmail) return;
    if (data && data.latest && data.latest.id) {
      saveDetail(`${email}|${data.latest.id}`, data.latest);
      delete data.latest;
    }

    const fresh = (Array.isArray(data.messages) ? data.messages : []).filter((m) => !isPendingDelete(email, m.id));
    const knownIds = new Set(messages.map((m) => m.id));
    const newCount = fresh.filter((m) => !knownIds.has(m.id)).length;

    // Pesan baru: ambil isi pesan terbarunya DULU (jalur cepat, maks 7 detik) baru ditampilkan,
    // supaya saat diklik langsung terbuka tanpa loading.
    if (fresh.length && !detailCache.has(`${email}|${fresh[0].id}`)) {
      await Promise.race([fetchDetailFast(email, fresh[0].id), sleep(7000)]);
      if (email !== currentEmail) return;
      // Masih belum ada? Tunggu (dan ulangi bila perlu) sampai isi pesan benar-benar terambil
      // SEBELUM pesan ditampilkan di kotak masuk, jadi saat diklik isinya langsung muncul.
      const latestId = fresh[0].id;
      for (let t = 0; t < 4 && !detailCache.has(`${email}|${latestId}`); t++) {
        try {
          const d = await callCatchmail(`/message/${encodeURIComponent(latestId)}?mailbox=${encodeURIComponent(email)}`, "GET");
          saveDetail(`${email}|${latestId}`, d);
        } catch {
          await sleep(1500);
        }
        if (email !== currentEmail) return;
      }
    }

    const changed = fresh.map((m) => m.id).join("|") !== messages.map((m) => m.id).join("|");
    messages = fresh;
    saveList(email, fresh);

    const total = data.total ?? messages.length;
    inboxMeta.textContent = `${total} pesan • ${new Date().toLocaleTimeString("id-ID")}`;
    setOnlineStatus(true, "Online");
    if (!noticeText.textContent.startsWith("⏳")) setNotice("", "");
    if (changed) renderList();
    if (newCount > 0 && knownIds.size > 0) {
      setNotice(`📩 ${newCount} pesan baru masuk!`, "ok");
      // langsung tampilkan pesan terbaru kalau tidak sedang membuka pesan lain
      if (!selectedId && !autoOpenLatest && messages.length) openDetail(messages[0].id);
    }

    if (autoOpenLatest && messages.length > 0) {
      await openDetail(messages[0].id);
    } else if (autoOpenLatest && messages.length === 0) {
      setNotice("Belum ada pesan masuk di kotak masuk ini.", "err");
    }
    prefetchDetails();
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
    if (isUser) userBusy--;
    updateRefreshLabel();
    if (pendingRefresh) {
      const p = pendingRefresh;
      pendingRefresh = null;
      loadMailbox(p.autoOpenLatest, true);
    }
  }
}

// Ambil kode OTP untuk ditampilkan di daftar pesan
function findOtp(m) {
  if (m.code) return String(m.code);
  const d = detailCache.get(detailKey(m.id));
  const html = (d?.body?.html || "").replace(/<(style|script)[\s\S]*?<\/\1>/gi, " ").replace(/<[^>]+>|&nbsp;/g, " ");
  const text = `${m.subject || ""} ${d?.body?.text || ""} ${html}`.replace(/\s+/g, " ");
  const hit = text.match(/(?:otp|kode|code|verif)\D{0,120}?(?<!\d)(\d(?: ?\d){3,7})(?!\d)/i);
  return hit ? hit[1].replace(/ /g, "") : "";
}

const inboxBox = document.querySelector(".inbox-box");
const bulkBar = document.getElementById("bulkBar");
const selectAllBox = document.getElementById("selectAllBox");
const selectCount = document.getElementById("selectCount");
const deleteSelectedBtn = document.getElementById("deleteSelectedBtn");
const clearAllBtn = document.getElementById("clearAllBtn");
const checkedIds = new Set();   // pesan yang dicentang

function updateBulkBar() {
  const n = checkedIds.size;
  bulkBar.classList.toggle("hidden", !messages.length || !!selectedId);
  selectAllBox.checked = n > 0 && n === messages.length;
  selectAllBox.indeterminate = n > 0 && n < messages.length;
  selectCount.textContent = n ? `${n} dipilih` : "Pilih semua";
  deleteSelectedBtn.disabled = !n;
}

function renderList() {
  renderDocsLive();
  if (selectedId && !messages.some((m) => m.id === selectedId)) {
    selectedId = null; selectedDetail = null; detailLoading = false;
  }
  inboxBox.classList.toggle("reading", !!selectedId);
  detailPanel.classList.toggle("hidden", !selectedId);
  for (const id of checkedIds) if (!messages.some((m) => m.id === id)) checkedIds.delete(id);
  updateBulkBar();
  if (!messages.length) {
    messageListEl.innerHTML = `
      <div class="waiting-state">
        <div class="spinner-ring" aria-hidden="true"></div>
        <div class="waiting-bubble">Menunggu pesan masuk..</div>
      </div>`;
    return;
  }

  messageListEl.innerHTML = messages.map((m) => {
    const from = m.from || "(Tanpa Pengirim)";
    const name = from.replace(/\s*<.*>$/, "") || from;
    const date = m.date ? new Date(m.date) : null;
    const time = !date ? "" : date.toDateString() === new Date().toDateString()
      ? date.toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" })
      : date.toLocaleDateString("id-ID", { day: "numeric", month: "short" });
    const otp = findOtp(m);
    return `
      <div class="msg-row" data-id="${escapeAttr(m.id)}" role="button" tabindex="0">
        <input type="checkbox" class="msg-check" aria-label="Pilih pesan" ${checkedIds.has(m.id) ? "checked" : ""} />
        <span class="msg-avatar">${escapeHtml(name.charAt(0).toUpperCase())}</span>
        <span class="msg-main">
          <span class="msg-row-top">
            <span class="msg-row-sender">${escapeHtml(name)}</span>
            <span class="msg-row-time">${escapeHtml(time)}</span>
          </span>
          <span class="msg-row-subject">${escapeHtml(m.subject || "(Tanpa Subjek)")}</span>
        </span>
        ${otp ? `<button type="button" class="otp-chip" data-otp="${escapeAttr(otp)}" title="Salin kode">${escapeHtml(otp)}</button>` : ""}
      </div>`;
  }).join("");

  messageListEl.querySelectorAll("[data-otp]").forEach((el) => {
    el.addEventListener("click", (e) => {
      e.stopPropagation();
      copyText(el.dataset.otp, "Kode OTP");
    });
  });
  messageListEl.querySelectorAll(".msg-row").forEach((row) => {
    const box = row.querySelector(".msg-check");
    box.addEventListener("click", (e) => e.stopPropagation());
    box.addEventListener("change", () => {
      box.checked ? checkedIds.add(row.dataset.id) : checkedIds.delete(row.dataset.id);
      updateBulkBar();
    });
    row.addEventListener("click", () => openDetail(row.dataset.id));
    row.addEventListener("keydown", (e) => { if (e.key === "Enter" && e.target === row) openDetail(row.dataset.id); });
  });
}

async function openDetail(id) {
  if (!id || !currentEmail) return;
  selectedId = id;
  selectedDetail = null;
  detailTo.textContent = `kepada: ${currentEmail}`;
  setDetailId(id);
  detailAttachments.classList.add("hidden");

  const row = messages.find((m) => m.id === id);
  detailSubject.textContent = row?.subject || "Memuat pesan...";
  detailFrom.textContent = row?.from || "-";
  detailDate.textContent = row?.date ? new Date(row.date).toLocaleString("id-ID") : "-";

  const key = detailKey(id);
  const cached = detailCache.get(key);
  if (cached) {
    // sudah pernah dimuat: langsung tampil, tanpa loading
    detailLoading = false;
    selectedDetail = cached;
    bodyMode = cached?.body?.html ? "html" : "text";
    renderList();
    renderDetail();
    scrollToSelected();
    return;
  }

  detailLoading = true;
  detailBodyWrap.innerHTML = `<pre class="msg-text-pre">Memuat konten...</pre>`;
  renderList();
  renderCountdown();
  scrollToSelected();

  userBusy++;
  try {
    const q = `/message/${encodeURIComponent(id)}?mailbox=${encodeURIComponent(currentEmail)}`;
    const d = (await fetchDetailFast(currentEmail, id)) || (await callCatchmail(q, "GET"));
    saveDetail(key, d);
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
    userBusy--;
    if (selectedId === id && selectedDetail) detailLoading = false;
  }
}

function setDetailId(id) {
  if (!detailId) return;
  detailId.innerHTML = id
    ? `ID: <code data-copy-id="${escapeAttr(id)}" title="Ketuk untuk menyalin ID">${escapeHtml(id)}</code>`
    : "";
  const c = detailId.querySelector("[data-copy-id]");
  if (c) c.addEventListener("click", () => copyText(id, "ID pesan"));
}

async function copyText(text, label = "Teks") {
  try {
    await navigator.clipboard.writeText(text);
    setNotice(`${label} tersalin: ${text}`, "ok");
  } catch {
    setNotice(`Gagal menyalin otomatis. ${label}: ${text}`, "err");
  }
}

// Daftar pesan + ID di halaman dokumentasi (memakai data yang sudah dimuat, tanpa request tambahan)
function renderDocsLive() {
  if (!docsLiveList) return;
  if (docsLiveEmail) docsLiveEmail.textContent = currentEmail || "-";
  if (!messages.length) {
    docsLiveList.innerHTML = `<p class="docs-note">Belum ada pesan di kotak masuk aktif.</p>`;
    return;
  }
  docsLiveList.innerHTML = messages
    .map((m) => {
      const curl = `curl "${BASE_URL}/api/v1/message/${m.id}?mailbox=${encodeURIComponent(currentEmail)}"`;
      return `
        <div class="endpoint-item">
          <div><strong>${escapeHtml(m.subject || "(Tanpa Subjek)")}</strong></div>
          <div class="docs-live-meta">dari ${escapeHtml(m.from || "-")} • ${escapeHtml(m.date ? new Date(m.date).toLocaleString("id-ID") : "-")}</div>
          <div class="msg-row-id">ID: <code data-copy-id="${escapeAttr(m.id)}" title="Ketuk untuk menyalin ID">${escapeHtml(m.id)}</code></div>
          <pre class="docs-code docs-live-code">${escapeHtml(curl)}</pre>
        </div>`;
    })
    .join("");
  docsLiveList.querySelectorAll("[data-copy-id]").forEach((el) => {
    el.addEventListener("click", () => copyText(el.getAttribute("data-copy-id"), "ID pesan"));
  });
}

function scrollToSelected() {
  requestAnimationFrame(() => {
    if (inboxBox.getBoundingClientRect().top < 0 || window.innerWidth < 900) inboxBox.scrollIntoView({ block: "start" });
  });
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
  setDetailId(d.id || selectedId);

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
                : a.download_url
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

// Hapus: tampilan langsung hilang, penghapusan di CatchMail diproses di latar belakang (antre)
const LS_DEL = "xsmail_pending_del_v1";
let pendingDeletes = lsGet(LS_DEL, []);
let deleteWorkerRunning = false;
const isPendingDelete = (email, id) => pendingDeletes.some((d) => d.email === email && (d.id === id || d.ids?.includes(id)));

async function processDeletes() {
  if (deleteWorkerRunning) return;
  deleteWorkerRunning = true;
  try {
    while (pendingDeletes.length) {
      const item = pendingDeletes[0];
      try {
        const q = item.ids
          ? `/mailbox?address=${encodeURIComponent(item.email)}`   // hapus semua: 1 request saja
          : `/message/${encodeURIComponent(item.id)}?mailbox=${encodeURIComponent(item.email)}`;
        await callCatchmail(q, "DELETE");
        pendingDeletes.shift();
      } catch (err) {
        if (/Batas laju/.test(err.message)) {   // tunggu, jangan dibuang
          await sleep(Math.max(3000, cooldownLeftMs()));
          continue;
        }
        item.tries = (item.tries || 0) + 1;
        if (/tidak ditemukan|not found|404/i.test(err.message) || item.tries >= 5) {
          pendingDeletes.shift();
        } else {
          lsSet(LS_DEL, pendingDeletes);
          await sleep(3000);
          continue;
        }
      }
      lsSet(LS_DEL, pendingDeletes);
    }
  } finally {
    deleteWorkerRunning = false;
  }
}

function deleteMessage() {
  if (!selectedId || !currentEmail) return;
  const id = selectedId;
  const email = currentEmail;
  pendingDeletes.push({ email, id, tries: 0 });
  lsSet(LS_DEL, pendingDeletes);
  dropDetail(detailKey(id));
  messages = messages.filter((m) => m.id !== id);
  saveList(email, messages);
  inboxMeta.textContent = `${messages.length} pesan • ${new Date().toLocaleTimeString("id-ID")}`;
  closeDetail();
  setNotice("Pesan dihapus.", "ok");
  processDeletes();
}

function removeMessages(ids, all = false) {
  const email = currentEmail;
  if (all) pendingDeletes.push({ email, ids, tries: 0 });
  else ids.forEach((id) => pendingDeletes.push({ email, id, tries: 0 }));
  lsSet(LS_DEL, pendingDeletes);
  ids.forEach((id) => { dropDetail(`${email}|${id}`); checkedIds.delete(id); });
  messages = messages.filter((m) => !ids.includes(m.id));
  saveList(email, messages);
  inboxMeta.textContent = `${messages.length} pesan • ${new Date().toLocaleTimeString("id-ID")}`;
  renderList();
  setNotice(`${ids.length} pesan dihapus.`, "ok");
  processDeletes();
}

selectAllBox.addEventListener("change", () => {
  checkedIds.clear();
  if (selectAllBox.checked) messages.forEach((m) => checkedIds.add(m.id));
  renderList();
});

deleteSelectedBtn.addEventListener("click", async () => {
  const email = currentEmail;
  const ids = [...checkedIds];
  if (!ids.length) return;
  const ok = await confirmComic(`HAPUS ${ids.length} PESAN?`, "Pesan yang dipilih bakal lenyap selamanya!");
  if (ok && email === currentEmail) removeMessages(ids);
});

clearAllBtn.addEventListener("click", async () => {
  const email = currentEmail;
  if (!messages.length) return;
  const ok = await confirmComic("HAPUS SEMUA?", "Semua pesan di kotak masuk ini bakal lenyap selamanya!");
  if (ok && email === currentEmail && messages.length) removeMessages(messages.map((m) => m.id), true);
});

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
  loadMailbox(true, true);
});

randomBtn.addEventListener("click", () => {
  const generated = randomUsername();
  applyEmail(`${generated}@${currentDomain()}`, true);
  setNotice(`Username acak: ${generated}`, "ok");
});

// Refresh manual: tombol TIDAK dikunci, boleh diklik berkali-kali.
// Kalau kliknya terlalu cepat, tampilkan peringatan (permintaan tetap diantre, maksimal 1 antrean).
const FAST_CLICK_MS = 3000;     // jarak antar klik yang dianggap terlalu cepat
let lastRefreshClick = 0;
let fastClicks = 0;
let refreshWarnTimer = null;

function showRefreshWarn(msg) {
  refreshWarn.textContent = msg;
  refreshWarn.classList.remove("hidden");
  clearTimeout(refreshWarnTimer);
  refreshWarnTimer = setTimeout(() => refreshWarn.classList.add("hidden"), 5000);
}

refreshBtn.addEventListener("click", () => {
  const now = Date.now();
  fastClicks = now - lastRefreshClick < FAST_CLICK_MS ? fastClicks + 1 : 0;
  lastRefreshClick = now;

  if (fastClicks >= 1) {
    const cd = Math.ceil(cooldownLeftMs() / 1000);
    const wait = cd > 0 ? ` Saat ini harus menunggu ${cd} detik.` : "";
    showRefreshWarn(
      fastClicks >= 4
        ? `⚠️ Terlalu cepat! Kamu sudah klik ${fastClicks + 1}x beruntun. Server membatasi jumlah permintaan, jadi klik berulang hanya diantre dan bisa kena batas laju (HTTP 429).${wait}`
        : `⚠️ Klik kamu terlalu cepat! Server membatasi jumlah permintaan, permintaan akan diantre dan mungkin tertunda.${wait}`
    );
  }
  loadMailbox(false, true);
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

async function start() {
  const cached = lsGet(LS_DOMAINS, null);
  if (cached?.domains?.length) {
    useDomains(cached);
    loadDomains();            // perbarui di latar belakang
  } else {
    await loadDomains();
  }
  const urlEmail = parseAddressFromPath();
  const savedEmail = localStorage.getItem(STORAGE_ADDR);
  if (urlEmail) {
    applyEmail(urlEmail, false);
  } else if (savedEmail && savedEmail.includes("@")) {
    applyEmail(savedEmail, false);
  } else {
    applyEmail(`${randomUsername()}@${currentDomain()}`, false);
  }
}

// Ticker 1 detik: hitung mundur real-time + jadwal cek otomatis
timer = setInterval(() => {
  const now = Date.now();
  const cd = cooldownLeftMs();

  if (cd > 0 || detailLoading) {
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

  updateRefreshLabel();

  if (currentEmail && document.visibilityState === "visible" && !mailboxLoading && !detailLoading && !prefetchRunning && userBusy === 0 && now >= nextPollAt) {
    loadMailbox(false);
  }
}, 1000);

if (pendingDeletes.length) processDeletes();

// Tampilkan base URL sesuai domain yang sedang dipakai di halaman dokumentasi
const baseUrlText = document.getElementById("baseUrlText");
if (baseUrlText) baseUrlText.textContent = window.location.origin;

// Ganti placeholder {{BASE}} di dokumentasi dengan domain yang sedang dipakai
let docsNodes = null;
function fillDocs() {
  if (!docsNodes) {
    const walker = document.createTreeWalker(docsView, NodeFilter.SHOW_TEXT);
    docsNodes = [];
    while (walker.nextNode()) {
      const n = walker.currentNode;
      if (n.nodeValue.includes("{{")) docsNodes.push([n, n.nodeValue]);
    }
  }
  docsNodes.forEach(([n, tpl]) => {
    n.nodeValue = tpl
      .split("{{BASE}}").join(window.location.origin)
      .split("{{DOMAINS}}").join(DOMAINS.join(", ") || "-")
      .split("{{DOMAIN}}").join(DOMAINS[0] || "domainkamu.com");
  });
}
fillDocs();

// Tab cURL / JavaScript / Python di dokumentasi
document.querySelectorAll(".code-tabs").forEach((box) => {
  const btns = box.querySelectorAll(".tab-pill");
  btns.forEach((btn) => {
    btn.addEventListener("click", () => {
      const t = btn.getAttribute("data-tab");
      btns.forEach((b) => b.classList.toggle("active", b === btn));
      box.querySelectorAll("[data-panel]").forEach((pnl) => {
        pnl.classList.toggle("hidden", pnl.getAttribute("data-panel") !== t);
      });
    });
  });
});

renderDocsLive();

// ---- Pop-up konfirmasi gaya komik
const confirmModal = document.getElementById("confirmModal");
const confirmOkBtn = document.getElementById("confirmOkBtn");
const confirmCancelBtn = document.getElementById("confirmCancelBtn");

function confirmComic(title = "HAPUS PESAN?", text = "Pesan ini bakal lenyap selamanya dan nggak bisa dibalikin lagi!") {
  return new Promise((resolve) => {
    confirmModal.querySelector(".modal-title").textContent = title;
    confirmModal.querySelector(".modal-text").textContent = text;
    // Pastikan modal berada langsung di body agar tidak terpengaruh posisi parent/scroll
    if (confirmModal.parentElement !== document.body) {
      document.body.appendChild(confirmModal);
    }
    confirmModal.classList.remove("hidden");
    confirmModal.classList.add("show");
    confirmModal.scrollTop = 0;
    confirmCancelBtn.focus();

    let settled = false;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      confirmModal.classList.remove("show");
      confirmModal.classList.add("hidden");
      confirmOkBtn.removeEventListener("click", onOk);
      confirmCancelBtn.removeEventListener("click", onCancel);
      confirmModal.removeEventListener("click", onOverlay);
      document.removeEventListener("keydown", onKey);
      resolve(result);
    };
    const onOk = (e) => { e.stopPropagation(); finish(true); };
    const onCancel = (e) => { e.stopPropagation(); finish(false); };
    const onOverlay = (e) => { if (e.target === confirmModal) finish(false); };
    const onKey = (e) => { if (e.key === "Escape") finish(false); };

    confirmOkBtn.addEventListener("click", onOk);
    confirmCancelBtn.addEventListener("click", onCancel);
    confirmModal.addEventListener("click", onOverlay);
    document.addEventListener("keydown", onKey);
  });
}

start();

// Pasang MX/TXT otomatis untuk domain milik pengunjung
document.getElementById("dnsForm")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  const form = e.target, out = document.getElementById("dnsResult");
  out.textContent = "Memasang DNS...";
  try {
    const res = await fetch(`${PROXY_API}/domain-setup`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(Object.fromEntries(new FormData(form))) });
    const data = await res.json();
    out.textContent = res.ok ? data.message : data.detail;
    if (res.ok) form.token.value = "";
  } catch {
    out.textContent = "Gagal menghubungi server";
  }
});
