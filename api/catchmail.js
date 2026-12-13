const TARGET_BASE = "https://api.catchmail.io/api/v1";

export default async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, DELETE, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Accept");

  if (req.method === "OPTIONS") return res.status(204).end();

  try {
    const incoming = new URL(req.url, `https://${req.headers.host || "localhost"}`);

    // Ambil sub-path dari URL asli: /api/catchmail/mailbox -> /mailbox
    let subPath = incoming.pathname.replace(/^\/api\/catchmail/, "");
    if (!subPath || subPath === "/") subPath = "/mailbox";

    // Buang parameter internal Vercel (path) dari query string
    incoming.searchParams.delete("path");
    const qs = incoming.searchParams.toString();
    const targetUrl = `${TARGET_BASE}${subPath}${qs ? `?${qs}` : ""}`;

    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 20000);

    const upstream = await fetch(targetUrl, {
      method: req.method === "DELETE" ? "DELETE" : "GET",
      headers: {
        Accept: "application/json, */*",
        "User-Agent": "Mozilla/5.0 (compatible; PowMail/1.0)"
      },
      signal: ctrl.signal
    });
    clearTimeout(timer);

    const buf = Buffer.from(await upstream.arrayBuffer());
    res.status(upstream.status);
    res.setHeader("Content-Type", upstream.headers.get("content-type") || "application/json; charset=utf-8");
    const cd = upstream.headers.get("content-disposition");
    if (cd) res.setHeader("Content-Disposition", cd);
    const ra = upstream.headers.get("retry-after");
    if (ra) res.setHeader("Retry-After", ra);
    res.setHeader("Access-Control-Expose-Headers", "Retry-After");
    res.setHeader("Cache-Control", "no-store");
    return res.send(buf);
  } catch (err) {
    return res.status(502).json({
      error: {
        code: "proxy_error",
        message: `Proxy error: ${err?.name === "AbortError" ? "Timeout" : err?.message || "Failed to reach API"}`
      }
    });
  }
}
