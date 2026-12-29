// Adapter server: Free Domain Mail -> format yang dipakai web. API key hanya ada di server.
const BASE = "https://freedomainmail.com/api/v1";
const parseList = (v) => v.split(",").map((d) => d.trim().toLowerCase()).filter(Boolean);
// Daftar domain diambil otomatis dari akun freedomainmail. Ini hanya cadangan kalau API gagal.
const FALLBACK = parseList(process.env.DOMAINS || "xs-pedia.cyou,xs-pedia.cv,satoru.my.id");
// Domain yang sengaja tidak ditampilkan
const HIDDEN = parseList(process.env.HIDDEN_DOMAINS ?? "xs-pedia.web.id");
const cache = new Map(); // hemat jatah 60 request/menit (dipakai bersama semua pengunjung)

const fail = (res, status, detail) => res.status(status).json({ detail });
// Domain tidak difilter lagi: API key sudah membatasi ke domain milik akun sendiri
const allowed = (a) => /^[a-z0-9._+-]+@[a-z0-9.-]+$/.test(a) && !HIDDEN.includes(a.split("@")[1]);

async function listDomains() {
  let found = [];
  try {
    const data = await upstream("/domains", "GET", 60000);
    found = (data.domains || []).map((d) => String(d?.domain || d).toLowerCase());
  } catch {}
  return (found.length ? found : FALLBACK).filter((d) => !HIDDEN.includes(d));
}

async function upstream(path, method = "GET", ttl = 0) {
  const hit = cache.get(path);
  if (method === "GET" && hit && hit.exp > Date.now()) return hit.data;
  const r = await fetch(BASE + path, {
    method,
    headers: { Accept: "application/json", Authorization: `Bearer ${process.env.FDM_API_KEY}` },
    signal: AbortSignal.timeout(15000)
  });
  const data = r.status === 204 ? {} : await r.json().catch(() => ({}));
  if (!r.ok) {
    const e = new Error(data?.error?.message || `HTTP ${r.status}`);
    e.status = r.status === 401 ? 500 : r.status;
    if (r.status === 401) e.message = "API key ditolak, cek FDM_API_KEY";
    e.retry = r.headers.get("retry-after");
    throw e;
  }
  if (ttl) {
    if (cache.size > 200) cache.clear();
    cache.set(path, { data, exp: Date.now() + ttl });
  }
  return data;
}

const addr = (v) => (typeof v === "string" ? v : v?.address || v?.email || "");
const toList = (m) => [m.to ?? m.recipient ?? m.address].flat().map(addr).filter(Boolean).map((s) => s.toLowerCase());
const summary = (m, mailbox) => ({
  id: String(m.id),
  mailbox,
  code: m.otp_code || m.code || m.otp || undefined,
  from: (m.from_name || m.sender_name || m.from?.name) && addr(m.from) ? `${m.from_name || m.sender_name || m.from?.name} <${addr(m.from)}>` : addr(m.from ?? m.sender ?? m.from_address),
  subject: m.subject || "",
  date: m.received_at || m.date || m.created_at,
  size: m.size ?? 0
});

const COOLDOWN = 15000; // jeda buat email, khusus API
const lastCreate = new Map(); // per IP, per instance server
const pick = (n) => Math.floor(Math.random() * n);
const randomName = () => Array.from({ length: 10 }, (_, i) => "abcdefghijklmnopqrstuvwxyz0123456789"[pick(i ? 36 : 26)]).join("");
const linksOf = (m) => [...new Set([m.primary_link, ...`${m.text || ""} ${[m.html].flat().join("")}`.matchAll(/https?:\/\/[^\s"'<>)]+/g)].map((x) => (Array.isArray(x) ? x[0] : x)?.replace(/&amp;/g, "&")).filter(Boolean))];

async function cf(token, path, body) {
  const r = await fetch("https://api.cloudflare.com/client/v4" + path, {
    method: body ? "POST" : "GET",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: body && JSON.stringify(body),
    signal: AbortSignal.timeout(10000)
  });
  const d = await r.json();
  if (!d.success) throw Object.assign(new Error("Cloudflare: " + (d.errors?.[0]?.message || r.status)), { status: 400 });
  return d.result;
}

async function setupDns(res, { domain = "", token = "", txt = "" } = {}) {
  domain = String(domain).trim().toLowerCase();
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(domain) || !token) return fail(res, 400, "Isi domain dan token Cloudflare");
  const parts = domain.split(".");
  let zone;
  for (let i = 0; !zone && i < parts.length - 1; i++) zone = (await cf(token, `/zones?name=${parts.slice(i).join(".")}`))[0];
  if (!zone) return fail(res, 404, "Domain tidak ada di akun Cloudflare ini");
  const records = `/zones/${zone.id}/dns_records`;
  const mx = await cf(token, `${records}?type=MX&name=${domain}`);
  const ours = "mx.freedomainmail.com";
  // MX lama tidak dihapus otomatis supaya email yang sudah jalan tidak rusak
  if (mx.some((r) => r.content !== ours)) return fail(res, 409, "Domain sudah punya MX lain. Hapus dulu (atau matikan Email Routing), atau pakai subdomain");
  const added = [];
  if (!mx.length) { await cf(token, records, { type: "MX", name: domain, content: ours, priority: 10, ttl: 1 }); added.push("MX"); }
  if (txt) {
    const name = `_maildock-verify.${domain}`;
    const old = await cf(token, `${records}?type=TXT&name=${name}`);
    if (!old.length) { await cf(token, records, { type: "TXT", name, content: String(txt).trim(), ttl: 1 }); added.push("TXT"); }
  }
  return res.status(200).json({ domain, added, message: "DNS beres. Domain aktif setelah didaftarkan admin dan terverifikasi." });
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Accept");
  res.setHeader("Access-Control-Expose-Headers", "Retry-After");
  if (req.method === "OPTIONS") return res.status(204).end();
  if (!["GET", "POST", "DELETE"].includes(req.method)) return fail(res, 405, "Method tidak diizinkan");
  if (!process.env.FDM_API_KEY) return fail(res, 500, "FDM_API_KEY belum diisi di Environment Variables Vercel");

  try {
    const url = new URL(req.url, "http://localhost");
    let path = url.pathname.replace(/^\/api\/(mail|catchmail|v1)/, "").replace(/\/+$/, "");
    if (!path && url.searchParams.get("path")) path = "/" + url.searchParams.get("path");
    if (path === "/domains" && req.method === "GET") {
      return res.status(200).json({ domains: await listDomains(), hidden: HIDDEN });
    }
    if (path === "/domain-setup" && req.method === "POST") return await setupDns(res, req.body);
    if (path === "/create" && req.method !== "DELETE") {
      const ip = String(req.headers["x-forwarded-for"] || "?").split(",")[0];
      const wait = Math.ceil(((lastCreate.get(ip) || 0) + COOLDOWN - Date.now()) / 1000);
      if (wait > 0) {
        res.setHeader("Retry-After", String(wait));
        return fail(res, 429, `Tunggu ${wait} detik sebelum membuat email lagi`);
      }
      const input = { ...Object.fromEntries(url.searchParams), ...(req.body || {}) };
      const domains = await listDomains();
      const wanted = String(input.domain || "random").toLowerCase();
      const domain = wanted === "random" ? domains[pick(domains.length)] : wanted;
      if (!domains.includes(domain)) return fail(res, 400, `Domain tidak tersedia. Pilihan: ${domains.join(", ")}`);
      let name = String(input.name || "random").toLowerCase();
      if (name === "random") name = randomName();
      if (!/^[a-z0-9._-]{1,40}$/.test(name)) return fail(res, 400, "Nama hanya huruf, angka, titik, _ atau - (maks 40)");
      if (lastCreate.size > 1000) lastCreate.clear();
      lastCreate.set(ip, Date.now());
      return res.status(200).json({ email: `${name}@${domain}`, name, domain });
    }
    if (req.method === "POST") return fail(res, 405, "Method tidak diizinkan");
    const mailbox = (url.searchParams.get("address") || url.searchParams.get("mailbox") || "").toLowerCase();
    if (!allowed(mailbox)) return fail(res, 400, "Alamat tidak valid atau domain tidak didukung");
    const q = `address=${encodeURIComponent(mailbox)}`;

    if (!path || path === "/mailbox") {
      if (req.method === "DELETE") {
        const out = await upstream(`/messages?${q}`, "DELETE");
        cache.clear();
        return res.status(200).json(out);
      }
      const data = await upstream(`/messages?${q}&limit=50`, "GET", 4000);
      const messages = (data.messages || []).map((m) => summary(m, mailbox));
      return res.status(200).json({ messages, total: messages.length });
    }

    if (path === "/latest" && req.method === "GET") {
      const field = url.searchParams.get("field") || "all";
      if (!["all", "link", "code"].includes(field)) return fail(res, 400, "field harus all, link, atau code");
      const list = await upstream(`/messages?${q}&limit=1`, "GET", 4000);
      const first = list.messages?.[0];
      if (!first) return fail(res, 404, "Belum ada pesan masuk");
      const data = await upstream(`/messages/${first.id}`, "GET", 60000);
      const m = data.message || data;
      const links = linksOf(m);
      const primary = m.primary_link || links.find((l) => /verif|confirm|activat|token|login|reset/i.test(l)) || links[0] || null;
      if (field === "link") return res.status(200).json({ link: primary, links });
      if (field === "code") return res.status(200).json({ code: summary(m, mailbox).code || null });
      return res.status(200).json({ ...summary(m, mailbox), text: m.text || "", html: [m.html].flat().join(""), links });
    }

    const found = path.match(/^\/message\/([\w-]+)$/);
    if (!found) return fail(res, 404, "Endpoint tidak ditemukan");
    const id = found[1];
    const data = await upstream(`/messages/${id}`, "GET", 60000);
    const m = data.message || data;
    // cegah membaca/menghapus pesan milik alamat lain hanya dengan menebak id
    if (!toList(m).some((t) => t.includes(mailbox))) return fail(res, 404, "Pesan tidak ditemukan");

    if (req.method === "DELETE") {
      await upstream(`/messages/${id}`, "DELETE");
      cache.clear();
      return res.status(204).end();
    }
    return res.status(200).json({
      ...summary(m, mailbox),
      to: toList(m),
      body: { text: m.text || "", html: Array.isArray(m.html) ? m.html.join("") : m.html || "" },
      attachments: (m.attachments || []).map((a) => ({
        filename: a.filename || a.name,
        size: a.size ?? 0,
        download_url: a.download_url || a.url || null
      }))
    });
  } catch (err) {
    if (err.retry) res.setHeader("Retry-After", err.retry);
    return fail(res, err.status || 502, err.message || "Gagal menghubungi server email");
  }
}
