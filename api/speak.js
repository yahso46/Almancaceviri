// Vercel serverless function: metni Deepgram Flux TTS sesiyle mp3'e çevirir (Sohbet bölümündeki Lena için).
// Anahtar yalnızca sunucuda durur: Vercel > Settings > Environment Variables > DEEPGRAM_API_KEY
// İsteğe bağlı ayarlar:
//   DEEPGRAM_VOICE     Almanca ses (varsayılan flux-janine-de). Kadın: janine, nadine, sonja, verena, magdalena (Avusturya), leonie (İsviçre). Erkek: benjamin, moritz, tobias, sven, rolf, christian, yannick.
//   DEEPGRAM_VOICE_TR  Türkçe ses (varsayılan flux-zeynep-tr). Kadın: zeynep, dilek, ecem, gizem. Erkek: emre, mehmet, serkan.
//   DEEPGRAM_EXPRESSIVITY  -2 (sakin) ile 2 (canlı) arası tam sayı (beta). Boşsa 0.
//   Sağlayıcı seçimi uygulamadan gelir (provider: "google" ise Google WaveNet, GOOGLE_TTS_API_KEY ile).
// Flux çalışmazsa Almanca için eski Aura-2 sesine (aura-2-elara-de) geçilir.

const FLUX_URL = "https://api.deepgram.com/v2/speak";
const AURA_URL = "https://api.deepgram.com/v1/speak";
const DEFAULTS = { de: "flux-janine-de", tr: "flux-zeynep-tr" };
const AURA_FALLBACK = "aura-2-elara-de";

const VOICES = {
  de: ["benjamin", "christian", "janine", "magdalena", "moritz", "nadine", "rolf", "sonja", "sven", "tobias", "verena", "leonie", "yannick"],
  tr: ["dilek", "ecem", "emre", "gizem", "mehmet", "serkan", "zeynep"],
};

// Google Cloud Text-to-Speech (WaveNet ve Chirp 3 HD). Anahtar: GOOGLE_TTS_API_KEY (Cloud Text-to-Speech API açık olmalı).
const GOOGLE_URL = "https://texttospeech.googleapis.com/v1/text:synthesize";
const G_VOICES = {
  de: ["A", "B", "C", "D", "E", "F", "G", "H"].map(function (x) { return "de-DE-Wavenet-" + x; }),
  tr: ["A", "B", "C", "D", "E"].map(function (x) { return "tr-TR-Wavenet-" + x; }),
};
// Chirp 3 HD (Gemini tabanlı doğal sesler): yalnızca kadın sesleri, dil koduyla eşleşmeli.
const HD_RE = /^(de-DE|tr-TR)-Chirp3-HD-(Aoede|Kore|Leda|Zephyr|Despina|Sulafat|Achernar|Callirrhoe|Autonoe|Erinome|Gacrux|Laomedeia|Pulcherrima|Vindemiatrix)$/;
const G_DEFAULT = { de: "de-DE-Wavenet-F", tr: "tr-TR-Wavenet-A" };

async function googleSynth(key, voice, text, lang, enc) {
  const r = await fetch(GOOGLE_URL + "?key=" + encodeURIComponent(key), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      input: { text },
      voice: { languageCode: lang === "tr" ? "tr-TR" : "de-DE", name: voice },
      audioConfig: { audioEncoding: enc || "MP3" },
    }),
    signal: AbortSignal.timeout(12000),
  });
  if (!r.ok) {
    let snippet = "";
    try { snippet = (await r.text()).slice(0, 300); } catch (e) { /* yoksay */ }
    console.error("google tts http " + r.status + " " + voice + " " + snippet);
    return { status: r.status };
  }
  const j = await r.json();
  if (!j || !j.audioContent) return { status: 0 };
  return { buf: Buffer.from(j.audioContent, "base64"), mime: enc === "LINEAR16" ? "audio/wav" : "audio/mpeg" };
}

// Gemini TTS: Cloud Text-to-Speech API üzerinden, model gemini-2.5-flash-tts (de-DE ve tr-TR genel sürümde). Yalnızca kadın sesleri.
const GEMINI_VOICES = ["Aoede", "Kore", "Leda", "Zephyr", "Despina", "Sulafat", "Achernar", "Callirrhoe", "Autonoe", "Erinome", "Gacrux", "Laomedeia", "Pulcherrima", "Vindemiatrix"];
async function geminiSynth(key, voice, text, lang, prompt, enc) {
  const r = await fetch(GOOGLE_URL + "?key=" + encodeURIComponent(key), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      input: prompt ? { text, prompt } : { text },
      voice: { languageCode: lang === "tr" ? "tr-TR" : "de-DE", name: voice, modelName: "gemini-2.5-flash-tts" },
      audioConfig: { audioEncoding: enc },
    }),
    signal: AbortSignal.timeout(15000),
  });
  if (!r.ok) {
    let snippet = "";
    try { snippet = (await r.text()).slice(0, 300); } catch (e) { /* yoksay */ }
    console.error("gemini tts http " + r.status + " " + voice + " " + snippet);
    return { status: r.status };
  }
  const j = await r.json();
  if (!j || !j.audioContent) return { status: 0 };
  return { buf: Buffer.from(j.audioContent, "base64"), mime: enc === "LINEAR16" ? "audio/wav" : "audio/mpeg" };
}

// Gemini TTS, Gemini Developer API üzerinden (aistudio.google.com/apikey anahtarı, ücretsiz kota var): önce 3.8 (interactions), olmazsa 3.1 (generateContent).
function wavFromPcm(pcm, rate) {
  const h = Buffer.alloc(44);
  h.write("RIFF", 0); h.writeUInt32LE(36 + pcm.length, 4); h.write("WAVE", 8); h.write("fmt ", 12);
  h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22); h.writeUInt32LE(rate, 24);
  h.writeUInt32LE(rate * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write("data", 36); h.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([h, pcm]);
}
function findAudio(o, depth) {   // yanıtın içinde base64 ses verisini ara (yanıt biçimi sürümden sürüme değişebiliyor)
  if (!o || typeof o !== "object" || depth > 8) return null;
  if (typeof o.data === "string" && o.data.length > 200 && (o.type === "audio" || /audio/.test(o.mime_type || o.mimeType || ""))) return { data: o.data, mime: o.mime_type || o.mimeType || "" };
  if (o.inlineData && typeof o.inlineData.data === "string") return { data: o.inlineData.data, mime: o.inlineData.mimeType || "" };
  const ks = Object.keys(o);
  for (let i = 0; i < ks.length; i++) { const r = findAudio(o[ks[i]], depth + 1); if (r) return r; }
  return null;
}
function audioToWav(a) {
  const buf = Buffer.from(a.data, "base64");
  if (buf.length > 12 && buf.slice(0, 4).toString() === "RIFF") return buf;   // zaten WAV
  const m = /rate=(\d+)/.exec(a.mime || "");
  return wavFromPcm(buf, m ? parseInt(m[1], 10) : 24000);
}
async function devSynth(key, voice, text, style) {
  const base = "https://generativelanguage.googleapis.com/v1beta/";
  const model = process.env.GEMINI_TTS_MODEL || "gemini-3.8-flash-tts";
  const hdr = { "Content-Type": "application/json", "x-goog-api-key": key };
  let status = 0;
  try {
    const content = { type: "text", text };
    if (style) content.annotations = [{ type: "speech_metadata", style }];
    const r = await fetch(base + "interactions", {
      method: "POST", headers: hdr,
      body: JSON.stringify({ model, input: [{ type: "user_input", content: [content] }], response_format: { type: "audio" }, generation_config: { speech_config: [{ voice }] } }),
      signal: AbortSignal.timeout(20000),
    });
    if (r.ok) {
      const a = findAudio(await r.json(), 0);
      if (a) return { buf: audioToWav(a), mime: "audio/wav" };
      console.error("gemini dev: yanıtta ses yok");
    } else {
      status = r.status;
      let sn = ""; try { sn = (await r.text()).slice(0, 300); } catch (e) { /* yoksay */ }
      console.error("gemini dev interactions http " + r.status + " " + model + " " + sn);
    }
  } catch (e) { console.error("gemini dev interactions error", e && e.message); }
  // yedek: eski generateContent yolu, 3.1 önizleme modeli
  try {
    const say = style ? "Say " + style.replace(/[:\s]+$/, "") + ": " + text : text;
    const r = await fetch(base + "models/gemini-3.1-flash-tts-preview:generateContent", {
      method: "POST", headers: hdr,
      body: JSON.stringify({ contents: [{ parts: [{ text: say }] }], generationConfig: { responseModalities: ["AUDIO"], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: voice } } } } }),
      signal: AbortSignal.timeout(20000),
    });
    if (r.ok) {
      const a = findAudio(await r.json(), 0);
      if (a) return { buf: audioToWav(a), mime: "audio/wav" };
    } else {
      status = status || r.status;
      let sn = ""; try { sn = (await r.text()).slice(0, 300); } catch (e) { /* yoksay */ }
      console.error("gemini dev generateContent http " + r.status + " " + sn);
    }
  } catch (e) { console.error("gemini dev generateContent error", e && e.message); }
  return { status };
}

// Gemini TTS, Vertex (Agent Platform) üzerinden: generateContent, ham PCM döner, çalınabilsin diye WAV'a sarılır.
async function vertexSynth(key, voice, text, prompt) {
  const say = prompt ? prompt.replace(/[:\s]+$/, "") + ": " + text : text;
  const r = await fetch("https://aiplatform.googleapis.com/v1/publishers/google/models/gemini-2.5-flash-tts:generateContent", {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-goog-api-key": key },
    body: JSON.stringify({
      contents: [{ role: "user", parts: [{ text: say }] }],
      generationConfig: { responseModalities: ["AUDIO"], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: voice } } } },
    }),
    signal: AbortSignal.timeout(20000),
  });
  if (!r.ok) {
    let snippet = "";
    try { snippet = (await r.text()).slice(0, 300); } catch (e) { /* yoksay */ }
    console.error("gemini vertex http " + r.status + " " + voice + " " + snippet);
    return { status: r.status };
  }
  const j = await r.json();
  const part = j && j.candidates && j.candidates[0] && j.candidates[0].content && j.candidates[0].content.parts && j.candidates[0].content.parts.find(function (x) { return x.inlineData && x.inlineData.data; });
  if (!part) { console.error("gemini vertex: ses yok " + JSON.stringify(j).slice(0, 200)); return { status: 0 }; }
  const pcm = Buffer.from(part.inlineData.data, "base64");
  const m = /rate=(\d+)/.exec(part.inlineData.mimeType || "");
  const rate = m ? parseInt(m[1], 10) : 24000;
  const h = Buffer.alloc(44);
  h.write("RIFF", 0); h.writeUInt32LE(36 + pcm.length, 4); h.write("WAVE", 8); h.write("fmt ", 12);
  h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22); h.writeUInt32LE(rate, 24);
  h.writeUInt32LE(rate * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write("data", 36); h.writeUInt32LE(pcm.length, 40);
  return { buf: Buffer.concat([h, pcm]), mime: "audio/wav" };
}

// Aura-2 Almanca kadın sesleri (Flux'tan daha ucuz; "ses canlılığı" ayarı yalnızca Flux'ta çalışır).
const AURA2_DE = ["viktoria", "elara", "aurelia", "lara", "kara"];

function pick(lang, asked) {
  if (typeof asked === "string") {
    const a = /^aura-2-([a-z]+)-de$/.exec(asked);
    if (a && lang === "de" && AURA2_DE.includes(a[1])) return asked;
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

// Almanca harf harf okuma (buchstabieren): "Y-A-S-I-N" ya da "Y A S I N" yazısı İngilizce harf adlarıyla okunmasın diye
// harfler Almanca okunuşlarıyla yazılır ("Üpsilon, Ah, Ess, Ih, Enn").
const DE_LETTER = { A: "Ah", B: "Beh", C: "Zeh", D: "Deh", E: "Eh", F: "Eff", G: "Geh", H: "Hah", I: "Ih", J: "Jott", K: "Kah", L: "Ell", M: "Emm", N: "Enn", O: "Oh", P: "Peh", Q: "Kuh", R: "Err", S: "Ess", T: "Teh", U: "Uh", V: "Fau", W: "Weh", X: "Iks", Y: "Üpsilon", Z: "Zett", Ä: "Äh", Ö: "Öh", Ü: "Üh", ẞ: "Ess-Zett", ß: "Ess-Zett" };
function spellDe(t) {
  const say = (m) => m.split(/[\s\-–.,]+/).filter(Boolean).map((c) => DE_LETTER[c.toUpperCase()] || c).join(", ");
  return t
    .replace(/(?<![\p{L}\p{N}])[A-ZÄÖÜẞ](?:[\s\-–.,]+[A-ZÄÖÜẞ])+(?![\p{L}\p{N}])/gu, say)   // Büyük harfler: "Y-A-S-I-N", "Y A S I N", "B. A."
    .replace(/(?<![\p{L}\p{N}])\p{L}(?:-\p{L}){2,}(?![\p{L}\p{N}])/gu, say);               // Küçük harfler tireli: "y-a-s-i-n"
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
  const t0 = Date.now();
  const google = b.provider === "google";
  const xai = b.provider === "xai";
  const gemini = b.provider === "gemini";
  const vtxKey = process.env.GEMINI_API_KEY;   // Vertex / Agent Platform anahtarı ("AQ." ile başlar); varsa Gemini sesi buradan gelir
  const key = gemini && vtxKey ? vtxKey : (google || gemini) ? process.env.GOOGLE_TTS_API_KEY : xai ? process.env.XAI_API_KEY : process.env.DEEPGRAM_API_KEY;
  if (!key) { console.error("tts no_key provider=" + b.provider); return res.status(503).json({ error: "no_key", provider: String(b.provider || "deepgram").slice(0, 12) }); }
  let text = b && typeof b.text === "string" ? b.text.replace(/\s+/g, " ").trim().slice(0, 500) : "";
  if (!text) return res.status(400).json({ error: "bad_request" });
  const lang = b.lang === "tr" ? "tr" : "de";
  if (lang === "de") text = spellDe(text);
  const expr = Number.isInteger(b.expressivity) ? Math.max(-2, Math.min(2, b.expressivity)) : undefined;

  if (gemini) {   // Gemini TTS (Google Cloud Text-to-Speech API, aynı anahtar): duygu "prompt" ile tarif edilir
    try {
      const voice = GEMINI_VOICES.includes(b.voice) ? b.voice : "Aoede";
      const prompt = typeof b.prompt === "string" ? b.prompt.replace(/\s+/g, " ").trim().slice(0, 400) : "";
      let out;
      if (vtxKey && process.env.GEMINI_VERTEX === "1") out = await vertexSynth(vtxKey, voice, text, prompt);   // yalnızca Vertex express anahtarı için (GEMINI_VERTEX=1)
      else if (vtxKey) out = await devSynth(vtxKey, voice, text, prompt);                                       // AI Studio anahtarı (AIza... ya da yeni AQ....): Gemini Developer API
      else {
        out = await geminiSynth(key, voice, text, lang, prompt, "MP3");
        if (!out.buf && out.status === 400) out = await geminiSynth(key, voice, text, lang, prompt, "LINEAR16");   // MP3 olmazsa WAV
      }
      if (!out.buf) return res.status(502).json({ error: "tts_failed", status: out.status });
      console.log("tts ok gemini ms=" + (Date.now() - t0) + " chars=" + text.length);
      res.setHeader("Content-Type", out.mime);
      res.setHeader("Cache-Control", "no-store");
      return res.status(200).send(out.buf);
    } catch (e) {
      console.error("gemini tts error", e && e.message);
      return res.status(502).json({ error: "tts_failed" });
    }
  }

  if (xai) {   // Grok TTS (xAI): kadın sesleri ara (sıcak) ve eve (enerjik), de ve tr desteklenir
    try {
      const voice = ["ara", "eve"].includes(b.voice) ? b.voice : "ara";
      const r = await fetch("https://api.x.ai/v1/tts", {
        method: "POST",
        headers: { Authorization: "Bearer " + key, "Content-Type": "application/json" },
        body: JSON.stringify({ text, voice_id: voice, language: lang }),
        signal: AbortSignal.timeout(12000),
      });
      if (!r.ok) {
        let snippet = "";
        try { snippet = (await r.text()).slice(0, 300); } catch (e) { /* yoksay */ }
        console.error("xai tts http " + r.status + " " + snippet);
        return res.status(502).json({ error: "tts_failed", status: r.status });
      }
      const buf = Buffer.from(await r.arrayBuffer());
      if (!buf.length) return res.status(502).json({ error: "tts_failed", status: 0 });
      console.log("tts ok xai ms=" + (Date.now() - t0) + " chars=" + text.length);
      res.setHeader("Content-Type", r.headers.get("content-type") || "audio/mpeg");
      res.setHeader("Cache-Control", "no-store");
      return res.status(200).send(buf);
    } catch (e) {
      console.error("xai tts error", e && e.message);
      return res.status(502).json({ error: "tts_failed" });
    }
  }

  if (google) {
    try {
      const hd = HD_RE.exec(typeof b.voice === "string" ? b.voice : "");
      const hdOk = hd && hd[1] === (lang === "tr" ? "tr-TR" : "de-DE");
      const v = hdOk ? b.voice : (G_VOICES[lang].includes(b.voice) ? b.voice : G_DEFAULT[lang]);
      let out = await googleSynth(key, v, text, lang);
      if (!out.buf && hdOk && out.status === 400) out = await googleSynth(key, v, text, lang, "LINEAR16");   // Chirp 3 HD MP3 vermezse WAV (her tarayıcı çalar)
      if (!out.buf) return res.status(502).json({ error: "tts_failed", status: out.status });
      console.log("tts ok google ms=" + (Date.now() - t0) + " chars=" + text.length + (hdOk ? " hd" : ""));
      res.setHeader("Content-Type", out.mime || "audio/mpeg");
      res.setHeader("Cache-Control", "no-store");
      return res.status(200).send(out.buf);
    } catch (e) {
      console.error("google tts error", e && e.message);
      return res.status(502).json({ error: "tts_failed" });
    }
  }

  try {
    let out = await synth(key, pick(lang, b.voice), text, expr);
    if (!out.buf && lang === "de") out = await synth(key, AURA_FALLBACK, text, undefined);   // Flux olmazsa eski Aura-2
    if (!out.buf) return res.status(502).json({ error: "tts_failed", status: out.status });
    console.log("tts ok deepgram ms=" + (Date.now() - t0) + " chars=" + text.length);
    res.setHeader("Content-Type", "audio/mpeg");
    res.setHeader("Cache-Control", "no-store");
    return res.status(200).send(out.buf);
  } catch (e) {
    console.error("deepgram tts error", e && e.message);
    return res.status(502).json({ error: "tts_failed" });
  }
};

module.exports.spellDe = spellDe;
