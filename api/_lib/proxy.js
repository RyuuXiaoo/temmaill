// Proxy tunggal ke CatchMail. Dipakai oleh:
//   /api/v1/*        -> sama persis dengan API CatchMail (disarankan, download_url ikut valid)
//   /api/catchmail/* -> alias lama (tetap jalan agar kode lama tidak rusak)
const TARGET_BASE = "https://api.catchmail.io/api/v1";
const ALLOWED = /^\/(mailbox|message\/[^/]+|attachment\/[^/]+\/[^/]+)$/;

function sendError(res, status, message) {
  // format error sama seperti CatchMail: {"detail": "..."}
  return res.status(status).json({ detail: message });
}

function resolveSubPath(req, incoming) {
  let sub = incoming.pathname.replace(/^\/api\/(catchmail|v1)/, "");
  if (!sub || sub === "/") {
    const q = req.query && req.query.path;
    if (q) sub = "/" + (Array.isArray(q) ? q.join("/") : q);
  }
  if (!sub || sub === "/") sub = "/mailbox";
  return sub.replace(/\/+$/, "") || "/mailbox";
}

// Pastikan field "id" (dan "mailbox") selalu ada di respons JSON
function normalizeJson(subPath, query, text) {
  let data;
  try { data = JSON.parse(text); } catch { return text; }
  if (!data || typeof data !== "object") return text;

  const mailbox = query.get("address") || query.get("mailbox") || undefined;

  if (Array.isArray(data.messages)) {
    data.messages = data.messages.map((m) => {
      if (!m || typeof m !== "object") return m;
      const out = { ...m };
      if (out.id !== undefined && out.id !== null) out.id = String(out.id);
      if (!out.mailbox && mailbox) out.mailbox = mailbox;
      return out;
    });
  } else {
    const m = subPath.match(/^\/message\/([^/]+)$/);
    if (m && !Array.isArray(data) && (data.id === undefined || data.id === null)) {
      data = { id: decodeURIComponent(m[1]), ...data };
    } else if (m && data.id !== undefined && data.id !== null) {
      data.id = String(data.id);
    }
  }
  return JSON.stringify(data);
}

export function createHandler() {
  return async function handler(req, res) {
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Methods", "GET, DELETE, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type, Accept");
    res.setHeader("Access-Control-Expose-Headers", "Retry-After, Content-Disposition");

    if (req.method === "OPTIONS") return res.status(204).end();
    if (req.method !== "GET" && req.method !== "DELETE") {
      return sendError(res, 405, "Method tidak diizinkan");
    }

    try {
      const incoming = new URL(req.url, `https://${req.headers.host || "localhost"}`);
      const subPath = resolveSubPath(req, incoming);
      if (!ALLOWED.test(subPath)) return sendError(res, 404, "Endpoint tidak ditemukan");

      incoming.searchParams.delete("path"); // parameter internal Vercel
      const qs = incoming.searchParams.toString();
      const targetUrl = `${TARGET_BASE}${subPath}${qs ? `?${qs}` : ""}`;

      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 20000);
      const upstream = await fetch(targetUrl, {
        method: req.method,
        headers: {
          Accept: "application/json, */*",
          "User-Agent": "Mozilla/5.0 (compatible; XSPediaMail/1.0)"
        },
        signal: ctrl.signal
      });
      clearTimeout(timer);

      res.setHeader("Cache-Control", "no-store");
      const ra = upstream.headers.get("retry-after");
      if (ra) res.setHeader("Retry-After", ra);
      const cd = upstream.headers.get("content-disposition");
      if (cd) res.setHeader("Content-Disposition", cd);

      if (upstream.status === 204) return res.status(204).end();

      const ct = upstream.headers.get("content-type") || "application/json; charset=utf-8";
      res.status(upstream.status);
      res.setHeader("Content-Type", ct);

      if (ct.includes("application/json")) {
        const text = await upstream.text();
        const body = upstream.ok ? normalizeJson(subPath, incoming.searchParams, text) : text;
        return res.send(body);
      }
      // lampiran / biner: teruskan apa adanya
      return res.send(Buffer.from(await upstream.arrayBuffer()));
    } catch (err) {
      const msg = err?.name === "AbortError" ? "Timeout menghubungi CatchMail" : err?.message || "Gagal menghubungi CatchMail";
      return sendError(res, 502, `Proxy error: ${msg}`);
    }
  };
}
