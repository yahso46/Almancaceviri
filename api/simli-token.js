// Vercel serverless function: Simli canlı avatar için kısa ömürlü oturum anahtarı üretir.
// Gerçek SIMLI_API_KEY tarayıcıya hiç gönderilmez (yalnızca Vercel > Environment Variables'ta durur).
// Yüz kimliği: istekten (faceId, geçerli UUID) ya da SIMLI_FACE_ID değişkeninden; yoksa dokümandaki örnek yüz.

const DEFAULT_FACE = "bf13113a-355a-4d97-8b90-4edccd1da7b2";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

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

  const key = process.env.SIMLI_API_KEY;
  if (!key) return res.status(503).json({ error: "no_key" });

  const body = req.body && typeof req.body === "object" ? req.body : {};
  const asked = typeof body.faceId === "string" ? body.faceId.trim() : "";
  const envFace = (process.env.SIMLI_FACE_ID || "").trim();
  const faceId = UUID.test(asked) ? asked : (UUID.test(envFace) ? envFace : DEFAULT_FACE);

  try {
    const r = await fetch("https://api.simli.ai/compose/token", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-simli-api-key": key },
      // Oturum en çok 15 dk, sessiz kalırsa 2 dk sonra kapanır (dakika başı ücret boşa gitmesin).
      body: JSON.stringify({ faceId, handleSilence: true, maxSessionLength: 900, maxIdleTime: 120 }),
      signal: AbortSignal.timeout(8000),
    });
    if (!r.ok) {
      let snippet = "";
      try { snippet = (await r.text()).slice(0, 300); } catch (e) { /* yoksay */ }
      console.error("simli token http " + r.status + " " + snippet);
      return res.status(502).json({ error: "token_failed", status: r.status });
    }
    const j = await r.json();
    if (!j || typeof j.session_token !== "string" || !j.session_token) return res.status(502).json({ error: "token_failed", status: 0 });
    res.setHeader("Cache-Control", "no-store");
    return res.status(200).json({ token: j.session_token });
  } catch (e) {
    console.error("simli token error", e && e.message);
    return res.status(502).json({ error: "token_failed" });
  }
};
