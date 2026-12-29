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
  code: m.code || m.otp || undefined,
  from: (m.from_name || m.sender_name || m.from?.name) && addr(m.from) ? `${m.from_name || m.sender_name || m.from?.name} <${addr(m.from)}>` : addr(m.from ?? m.sender ?? m.from_address),
  subject: m.subject || "",
  date: m.received_at || m.date || m.created_at,
  size: m.size ?? 0
});

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, DELETE, OPTIONS");
  res.setHeader("Access-Control-Expose-Headers", "Retry-After");
  if (req.method === "OPTIONS") return res.status(204).end();
  if (!["GET", "DELETE"].includes(req.method)) return fail(res, 405, "Method tidak diizinkan");
  if (!process.env.FDM_API_KEY) return fail(res, 500, "FDM_API_KEY belum diisi di Environment Variables Vercel");

  try {
    const url = new URL(req.url, "http://localhost");
    let path = url.pathname.replace(/^\/api\/(mail|catchmail|v1)/, "").replace(/\/+$/, "");
    if (!path && url.searchParams.get("path")) path = "/" + url.searchParams.get("path");
    if (path === "/domains" && req.method === "GET") {
      return res.status(200).json({ domains: await listDomains(), hidden: HIDDEN });
    }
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
