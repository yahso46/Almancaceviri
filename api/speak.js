// Vercel serverless function: Almanca metni Deepgram Aura-2 sesiyle mp3'e çevirir (Sohbet bölümündeki Lena için).
// Anahtar yalnızca sunucuda durur: Vercel > Settings > Environment Variables > DEEPGRAM_API_KEY
// İsteğe bağlı: DEEPGRAM_VOICE (varsayılan aura-2-elara-de). Kadın: elara, aurelia, lara, kara, viktoria. Erkek: julius, fabian.

const API_URL = "https://api.deepgram.com/v1/speak";
const DEFAULT_VOICE = "aura-2-elara-de";

module.exports = async function handler(req, res) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ error: "method_not_allowed" });
  }
  if (!require("../lib/auth").guard(req, res)) return;

  const key = process.env.DEEPGRAM_API_KEY;
  if (!key) return res.status(503).json({ error: "no_key" });

  let b = req.body;
  if (typeof b === "string") { try { b = JSON.parse(b); } catch (e) { b = {}; } }
  const text = b && typeof b.text === "string" ? b.text.replace(/\s+/g, " ").trim().slice(0, 500) : "";
  if (!text) return res.status(400).json({ error: "bad_request" });

  const wanted = process.env.DEEPGRAM_VOICE || "";
  const voice = /^aura-2-[a-z]+-de$/.test(wanted) ? wanted : DEFAULT_VOICE;

  try {
    const r = await fetch(API_URL + "?model=" + encodeURIComponent(voice) + "&encoding=mp3", {
      method: "POST",
      headers: { Authorization: "Token " + key, "Content-Type": "application/json" },
      body: JSON.stringify({ text }),
      signal: AbortSignal.timeout(15000),
    });
    if (!r.ok) {
      let snippet = "";
      try { snippet = (await r.text()).slice(0, 300); } catch (e) { /* yoksay */ }
      console.error("deepgram tts http " + r.status, snippet);
      return res.status(502).json({ error: "tts_failed", status: r.status });
    }
    const buf = Buffer.from(await r.arrayBuffer());
    res.setHeader("Content-Type", "audio/mpeg");
    res.setHeader("Cache-Control", "no-store");
    return res.status(200).send(buf);
  } catch (e) {
    console.error("deepgram tts error", e && e.message);
    return res.status(502).json({ error: "tts_failed" });
  }
};
