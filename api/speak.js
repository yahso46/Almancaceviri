// Vercel serverless function: metni Deepgram Flux TTS sesiyle mp3'e çevirir (Sohbet bölümündeki Lena için).
// Anahtar yalnızca sunucuda durur: Vercel > Settings > Environment Variables > DEEPGRAM_API_KEY
// İsteğe bağlı ayarlar:
//   DEEPGRAM_VOICE     Almanca ses (varsayılan flux-janine-de). Kadın: janine, nadine, sonja, verena, magdalena (Avusturya), leonie (İsviçre). Erkek: benjamin, moritz, tobias, sven, rolf, christian, yannick.
//   DEEPGRAM_VOICE_TR  Türkçe ses (varsayılan flux-zeynep-tr). Kadın: zeynep, dilek, ecem, gizem. Erkek: emre, mehmet, serkan.
//   DEEPGRAM_EXPRESSIVITY  -2 (sakin) ile 2 (canlı) arası tam sayı (beta). Boşsa 0.
//   Sağlayıcı seçimi uygulamadan gelir (provider: "venice" ise Venice xAI TTS, TUTOR_API_KEY ile).
// Flux çalışmazsa Almanca için eski Aura-2 sesine (aura-2-elara-de) geçilir.

const FLUX_URL = "https://api.deepgram.com/v2/speak";
const AURA_URL = "https://api.deepgram.com/v1/speak";
const DEFAULTS = { de: "flux-janine-de", tr: "flux-zeynep-tr" };
const AURA_FALLBACK = "aura-2-elara-de";

const VOICES = {
  de: ["benjamin", "christian", "janine", "magdalena", "moritz", "nadine", "rolf", "sonja", "sven", "tobias", "verena", "leonie", "yannick"],
  tr: ["dilek", "ecem", "emre", "gizem", "mehmet", "serkan", "zeynep"],
};

// Venice AI (xAI TTS v1): tüm sesler Almanca ve Türkçe dahil 20 dili konuşur. Anahtar: TUTOR_API_KEY (aynı Venice anahtarı).
const VENICE_URL = "https://api.venice.ai/api/v1/audio/speech";
const VENICE_MODEL = "tts-xai-v1";
const VENICE_VOICES = ["ara", "eve", "rex", "sal", "leo"];

async function veniceSynth(key, voice, text, lang) {
  const r = await fetch(VENICE_URL, {
    method: "POST",
    headers: { Authorization: "Bearer " + key, "Content-Type": "application/json" },
    body: JSON.stringify({ model: VENICE_MODEL, input: text, voice, response_format: "mp3", language: lang }),
    signal: AbortSignal.timeout(12000),
  });
  if (!r.ok) {
    let snippet = "";
    try { snippet = (await r.text()).slice(0, 300); } catch (e) { /* yoksay */ }
    console.error("venice tts http " + r.status + " " + voice + " " + snippet);
    return { status: r.status };
  }
  return { buf: Buffer.from(await r.arrayBuffer()) };
}

function pick(lang, asked) {
  if (typeof asked === "string") {
    const m = /^flux-([a-z]+)-(de|tr)$/.exec(asked);
    if (m && m[2] === lang && VOICES[lang].includes(m[1])) return asked;   // uygulamadan seçilen ses
  }
  const wanted = (lang === "tr" ? process.env.DEEPGRAM_VOICE_TR : process.env.DEEPGRAM_VOICE) || "";
  const flux = new RegExp("^flux-[a-z]+-" + lang + "$");
  if (flux.test(wanted)) return wanted;
  if (lang === "de" && /^aura-2-[a-z]+-de$/.test(wanted)) return wanted;
  return DEFAULTS[lang];
}

async function synth(key, voice, text, expr) {
  const isFlux = voice.startsWith("flux-");
  let url = (isFlux ? FLUX_URL : AURA_URL) + "?model=" + encodeURIComponent(voice) + "&encoding=mp3";
  const ex = Number.isInteger(expr) ? expr : parseInt(process.env.DEEPGRAM_EXPRESSIVITY, 10);
  if (isFlux && Number.isInteger(ex) && ex >= -2 && ex <= 2 && ex !== 0) url += "&expressivity=" + ex;
  const r = await fetch(url, {
    method: "POST",
    headers: { Authorization: "Token " + key, "Content-Type": "application/json" },
    body: JSON.stringify({ text }),
    signal: AbortSignal.timeout(isFlux ? 12000 : 10000),
  });
  if (!r.ok) {
    let snippet = "";
    try { snippet = (await r.text()).slice(0, 300); } catch (e) { /* yoksay */ }
    console.error("deepgram tts http " + r.status + " " + voice + " " + snippet);
    return { status: r.status };
  }
  return { buf: Buffer.from(await r.arrayBuffer()) };
}

module.exports = async function handler(req, res) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ error: "method_not_allowed" });
  }
  if (!require("../lib/auth").guard(req, res)) return;

  let b = req.body;
  if (typeof b === "string") { try { b = JSON.parse(b); } catch (e) { b = {}; } }
  b = b || {};
  const venice = b.provider === "venice";
  const key = venice ? process.env.TUTOR_API_KEY : process.env.DEEPGRAM_API_KEY;
  if (!key) return res.status(503).json({ error: "no_key" });
  const text = b && typeof b.text === "string" ? b.text.replace(/\s+/g, " ").trim().slice(0, 500) : "";
  if (!text) return res.status(400).json({ error: "bad_request" });
  const lang = b.lang === "tr" ? "tr" : "de";
  const expr = Number.isInteger(b.expressivity) ? Math.max(-2, Math.min(2, b.expressivity)) : undefined;

  if (venice) {
    try {
      const v = VENICE_VOICES.includes(b.voice) ? b.voice : "ara";
      const out = await veniceSynth(key, v, text, lang);
      if (!out.buf) return res.status(502).json({ error: "tts_failed", status: out.status });
      res.setHeader("Content-Type", "audio/mpeg");
      res.setHeader("Cache-Control", "no-store");
      return res.status(200).send(out.buf);
    } catch (e) {
      console.error("venice tts error", e && e.message);
      return res.status(502).json({ error: "tts_failed" });
    }
  }

  try {
    let out = await synth(key, pick(lang, b.voice), text, expr);
    if (!out.buf && lang === "de") out = await synth(key, AURA_FALLBACK, text, undefined);   // Flux olmazsa eski Aura-2
    if (!out.buf) return res.status(502).json({ error: "tts_failed", status: out.status });
    res.setHeader("Content-Type", "audio/mpeg");
    res.setHeader("Cache-Control", "no-store");
    return res.status(200).send(out.buf);
  } catch (e) {
    console.error("deepgram tts error", e && e.message);
    return res.status(502).json({ error: "tts_failed" });
  }
};
