const TARGET_BASE = "https://api.catchmail.io/api/v1";

// Cache singkat di memori (per instance) agar polling banyak tab/user
// tidak membanjiri Catchmail dan memicu HTTP 429.
const CACHE = new Map();
const CACHE_TTL_MS = 5000;

export default async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, DELETE, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Accept");
  res.setHeader("Access-Control-Expose-Headers", "Retry-After");

  if (req.method === "OPTIONS") {
    return res.status(204).end();
  }

  try {
    const incomingUrl = new URL(req.url, `http://${req.headers.host || "localhost"}`);
    const subPath = incomingUrl.pathname.replace(/^\/api\/catchmail/, "") || "/mailbox";
    const targetUrl = `${TARGET_BASE}${subPath}${incomingUrl.search}`;
    const cacheable = req.method === "GET" && subPath.startsWith("/mailbox");

    if (cacheable) {
      const hit = CACHE.get(targetUrl);
      if (hit && Date.now() - hit.t < CACHE_TTL_MS) {
        res.status(hit.status);
        res.setHeader("Content-Type", hit.contentType);
        res.setHeader("X-Cache", "HIT");
        return res.send(hit.text);
      }
    }

    const upstreamRes = await fetch(targetUrl, {
      method: req.method,
      headers: { Accept: "application/json" }
    });

    const text = await upstreamRes.text();
    const contentType = upstreamRes.headers.get("content-type") || "application/json; charset=utf-8";

    if (upstreamRes.status === 429) {
      const ra = upstreamRes.headers.get("retry-after");
      if (ra) res.setHeader("Retry-After", ra);
      // Jika ada cache lama, lebih baik tampilkan itu daripada error
      const stale = cacheable ? CACHE.get(targetUrl) : null;
      if (stale) {
        res.status(stale.status);
        res.setHeader("Content-Type", stale.contentType);
        res.setHeader("X-Cache", "STALE");
        return res.send(stale.text);
      }
    }

    if (cacheable && upstreamRes.ok) {
      CACHE.set(targetUrl, { t: Date.now(), status: upstreamRes.status, contentType, text });
      if (CACHE.size > 500) CACHE.delete(CACHE.keys().next().value);
    }

    res.status(upstreamRes.status);
    res.setHeader("Content-Type", contentType);
    return res.send(text);
  } catch (err) {
    return res.status(502).json({
      error: {
        code: "proxy_error",
        message: `Proxy error: ${err?.message || "Failed to reach API"}`
      }
    });
  }
}
