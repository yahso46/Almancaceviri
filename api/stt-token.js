// Vercel serverless function: tarayıcının Deepgram canlı konuşma tanımasına bağlanması için kısa ömürlü geçici anahtar üretir.
// Gerçek DEEPGRAM_API_KEY tarayıcıya hiç gönderilmez; geçici anahtar yalnızca birkaç dakika geçerlidir.
// Deepgram anahtarının geçici anahtar üretme izni olmalı (Member ya da üstü); yoksa 403 döner ve uygulama tarayıcı tanımasına geçer.

module.exports = async function handler(req, res) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ error: "method_not_allowed" });
  }
  if (!require("../lib/auth").guard(req, res)) return;

  const origin = req.headers.origin;
  if (origin) {
    let ok = false;
    try { ok = new URL(origin).host === req.headers.host; } catch (e) { ok = false; }
    if (!ok) return res.status(403).json({ error: "forbidden" });
  }

  const key = process.env.DEEPGRAM_API_KEY;
  if (!key) return res.status(503).json({ error: "no_key" });

  try {
    const r = await fetch("https://api.deepgram.com/v1/auth/grant", {
      method: "POST",
      headers: { Authorization: "Token " + key, "Content-Type": "application/json" },
      body: JSON.stringify({ ttl_seconds: 120 }),
      signal: AbortSignal.timeout(8000),
    });
    if (!r.ok) {
      let snippet = "";
      try { snippet = (await r.text()).slice(0, 300); } catch (e) { /* yoksay */ }
      console.error("deepgram grant http " + r.status + " " + snippet);
      return res.status(502).json({ error: "grant_failed", status: r.status });
    }
    const j = await r.json();
    if (!j || typeof j.access_token !== "string" || !j.access_token) return res.status(502).json({ error: "grant_failed", status: 0 });
    res.setHeader("Cache-Control", "no-store");
    const ttl = Number.isFinite(j.expires_in) ? Math.max(5, Math.min(Math.floor(j.expires_in), 120)) : 30;
    return res.status(200).json({ token: j.access_token, ttl });
  } catch (e) {
    console.error("deepgram grant error", e && e.message);
    return res.status(502).json({ error: "grant_failed" });
  }
};
