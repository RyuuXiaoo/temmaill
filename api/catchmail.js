const TARGET_BASE = "https://api.catchmail.io/api/v1";

export default async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, DELETE, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Accept");

  if (req.method === "OPTIONS") {
    return res.status(204).end();
  }

  try {
    const incomingUrl = new URL(req.url, `http://${req.headers.host || "localhost"}`);
    const subPath = incomingUrl.pathname.replace(/^\/api\/catchmail/, "") || "/mailbox";
    const targetUrl = `${TARGET_BASE}${subPath}${incomingUrl.search}`;

    const upstreamRes = await fetch(targetUrl, {
      method: req.method,
      headers: { Accept: "application/json" }
    });

    const text = await upstreamRes.text();
    const contentType = upstreamRes.headers.get("content-type") || "application/json; charset=utf-8";

    res.status(upstreamRes.status);
    res.setHeader("Content-Type", contentType);
    return res.send(text);
  } catch (err) {
    return res.status(502).json({
      error: {
        code: "proxy_error",
        message: `Proxy error: ${err?.message || "Failed to reach Catchmail API"}`
      }
    });
  }
}
