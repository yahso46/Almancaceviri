// Vercel serverless function: "Yapay zeka" modu. Genel amaçlı sohbet, düşünme açılıp kapanabilir, resim ve PDF alabilir.
// Gemini (GEMINI_API_KEY) ve DeepSeek (DEEPSEEK_API_KEY) arasında seçilir. Cevap akışlı gelir (SSE):
//   data: {"t":"thought","d":"..."}  düşünme özeti (varsa)
//   data: {"t":"text","d":"..."}     cevap parçası
//   data: {"t":"done"}               bitti
//   data: {"t":"error","d":"kod"}    akış başladıktan sonraki hata
// Başlamadan önceki hatalar normal JSON + HTTP durum koduyla döner.

const MAX_MSGS = 24;
const MAX_TEXT = 30000;           // tek mesajdaki en çok karakter
const MAX_ATT_B64 = 4300000;      // ekler toplamı (base64), Vercel gövde sınırı 4,5 MB
const GEMINI_MODELS = () => [process.env.GEMINI_CHAT_MODEL || "gemini-3.8-flash", "gemini-3.6-flash"];
const DEEPSEEK_MODEL = () => process.env.DEEPSEEK_CHAT_MODEL || "deepseek-flash";
const IMG_MIME = /^image\/(png|jpe?g|webp|gif)$/;

function systemText(voice) {
  const d = new Date().toISOString().slice(0, 10);
  return [
    "Sen yardımsever, dürüst ve bilgili bir yapay zeka asistanısın. Kullanıcı Yasin, Almanya'da yaşayan bir Türk.",
    "Kullanıcının yazdığı dilde cevap ver (çoğunlukla Türkçe, bazen Almanca). Konu serbest: bilgi, yazı, kod, hesap, çeviri, belge ve resim yorumlama.",
    "Cevabı net ve düzenli ver: gerektiğinde kısa başlıklar, madde işaretleri ve kod blokları kullan. Basit soruya kısa cevap ver, karmaşık soruya ayrıntılı cevap ver.",
    "Emin olmadığın şeyi uydurma: bildiğini söyle, belirsiz kısmı açıkça belirt. İnternete erişimin yok, güncel bilgi gerekiyorsa bunu söyle.",
    "Resim veya belge verilirse içindeki metni ve içeriği dikkatle oku, sorulan şeye ona göre cevap ver.",
    "DİL ETİKETİ: Cevap sesli okunurken doğru dilin sesi seçilsin diye, Türkçe bir cevabın içindeki Almanca kelime, ifade, cümle veya örnek kısımları <de> ve </de> etiketleriyle sar. Örnek: Selamlaşırken <de>Guten Morgen</de> denir. Yalnızca Almanca kısmı sar, etiketi başka yerde kullanma. Cevabın tamamı Almancaysa etiket kullanma. İngilizce ya da başka dildeki kısımları etiketleme.",
    voice ? "SESLİ KONUŞMA MODU: Cevabın sesli okunacak. Kısa ve konuşma diliyle cevap ver (en çok 3-5 cümle), markdown, madde işareti, başlık, tablo veya kod bloğu kullanma, bağlantı yazma. Kullanıcı ayrıntı isterse o zaman uzat." : "",
    "Bugünün tarihi: " + d + ".",
  ].filter(Boolean).join("\n");
}

function sseHead(res) {
  res.statusCode = 200;
  res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
  res.setHeader("Cache-Control", "no-store, no-transform");
  res.setHeader("X-Accel-Buffering", "no");
  if (res.flushHeaders) res.flushHeaders();
}
function send(res, o) { try { res.write("data: " + JSON.stringify(o) + "\n\n"); } catch (e) { /* bağlantı kopmuş */ } }

// Gövdeyi temizler ve sınırlar. Dönen değer null ise istek geçersizdir.
function cleanBody(b) {
  if (!b || typeof b !== "object" || !Array.isArray(b.messages)) return null;
  const model = b.model === "deepseek" ? "deepseek" : "gemini";
  const think = b.think === true;
  const voice = b.voice === true;
  let attBytes = 0;
  const msgs = [];
  for (const m of b.messages.slice(-MAX_MSGS)) {
    if (!m || (m.role !== "user" && m.role !== "model")) continue;
    const text = typeof m.text === "string" ? m.text.slice(0, MAX_TEXT) : "";
    const atts = [];
    if (m.role === "user" && Array.isArray(m.atts)) {
      for (const a of m.atts.slice(0, 8)) {
        if (!a || typeof a.data !== "string" || typeof a.mime !== "string") continue;
        const isImg = IMG_MIME.test(a.mime), isPdf = a.mime === "application/pdf";
        if (!isImg && !isPdf) continue;
        attBytes += a.data.length;
        if (attBytes > MAX_ATT_B64) return { error: "too_big" };
        atts.push({ mime: a.mime, data: a.data });
      }
    }
    if (!text.trim() && !atts.length) continue;
    msgs.push({ role: m.role, text, atts });
  }
  if (!msgs.length || msgs[msgs.length - 1].role !== "user") return null;
  return { model, think, voice, msgs };
}

// Satır satır SSE okuyucu: her "data:" satırı için cb(jsonString) çağırır.
async function readSse(r, cb) {
  const dec = new TextDecoder();
  let buf = "";
  for await (const chunk of r.body) {
    buf += dec.decode(chunk, { stream: true });
    let i;
    while ((i = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, i).replace(/\r$/, "");
      buf = buf.slice(i + 1);
      if (line.startsWith("data:")) { const d = line.slice(5).trim(); if (d && d !== "[DONE]") cb(d); }
    }
  }
  const rest = buf.trim();
  if (rest.startsWith("data:")) { const d = rest.slice(5).trim(); if (d && d !== "[DONE]") cb(d); }
}

async function errText(r) { try { return (await r.text()).slice(0, 300); } catch (e) { return ""; } }

// ---- Gemini ----
function geminiBody(c, thinkMode) {
  const body = {
    systemInstruction: { parts: [{ text: systemText(c.voice) }] },
    contents: c.msgs.map(function (m) {
      const parts = [];
      for (const a of m.atts) parts.push({ inlineData: { mimeType: a.mime, data: a.data } });
      parts.push({ text: m.text || (m.atts.length ? "Bu eki incele." : " ") });
      return { role: m.role, parts };
    }),
    generationConfig: { maxOutputTokens: 8192 },
  };
  if (thinkMode === "on") body.generationConfig.thinkingConfig = { includeThoughts: true, thinkingLevel: "high" };
  else if (thinkMode === "off") body.generationConfig.thinkingConfig = { thinkingLevel: "minimal" };
  return body;
}

// Başarılıysa akışı başlatıp bitirir ve true döner. Başlamadan hata olursa {status, text} döner.
async function runGemini(c, res, key) {
  const models = GEMINI_MODELS();
  let last = { status: 0, text: "" };
  for (let mi = 0; mi < models.length; mi++) {
    // Önce istenen düşünme ayarıyla dene; model bu ayarı kabul etmezse (400) ayarsız tekrar dene.
    for (const tm of [c.think ? "on" : "off", "none"]) {
      let r;
      try {
        r = await fetch("https://generativelanguage.googleapis.com/v1beta/models/" + models[mi] + ":streamGenerateContent?alt=sse", {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-goog-api-key": key },
          body: JSON.stringify(geminiBody(c, tm)),
          signal: AbortSignal.timeout(55000),
        });
      } catch (e) { last = { status: 0, text: "timeout_or_network" }; continue; }
      if (r.ok) {
        sseHead(res);
        let any = false;
        try {
          await readSse(r, function (d) {
            let j; try { j = JSON.parse(d); } catch (e) { return; }
            const cand = j.candidates && j.candidates[0];
            const parts = cand && cand.content && cand.content.parts;
            if (parts) for (const p of parts) {
              if (typeof p.text === "string" && p.text) { any = true; send(res, { t: p.thought ? "thought" : "text", d: p.text }); }
            }
            if (!parts && j.promptFeedback && j.promptFeedback.blockReason) send(res, { t: "error", d: "blocked:" + j.promptFeedback.blockReason });
            else if (cand && cand.finishReason && cand.finishReason !== "STOP" && cand.finishReason !== "MAX_TOKENS" && !any) send(res, { t: "error", d: "finish:" + cand.finishReason });
          });
        } catch (e) { send(res, { t: "error", d: "stream_failed" }); }
        send(res, { t: "done" });
        res.end();
        return true;
      }
      const tx = await errText(r);
      console.error("ai gemini http " + r.status + " " + models[mi] + " think=" + tm + " " + tx);
      last = { status: r.status, text: tx };
      if (r.status === 400 && tm !== "none") continue;   // düşünme ayarı kabul edilmedi: ayarsız dene
      break;
    }
    if (last.status !== 404 && last.status !== 400) break;   // model bulunamadı ise sıradaki modeli dene
  }
  return last;
}

// ---- DeepSeek ----
function deepseekMessages(c) {
  const msgs = [{ role: "system", content: systemText(c.voice) }];
  for (const m of c.msgs) {
    if (m.role === "model") { msgs.push({ role: "assistant", content: m.text || " " }); continue; }
    if (!m.atts.length) { msgs.push({ role: "user", content: m.text || " " }); continue; }
    const blocks = m.atts.map(function (a) { return { type: "image_url", image_url: { url: "data:" + a.mime + ";base64," + a.data } }; });
    blocks.push({ type: "text", text: m.text || "Bu resmi incele." });
    msgs.push({ role: "user", content: blocks });
  }
  return msgs;
}

async function runDeepseek(c, res, key) {
  const body = {
    model: DEEPSEEK_MODEL(),
    messages: deepseekMessages(c),
    stream: true,
    max_tokens: 8000,
    thinking: { type: c.think ? "enabled" : "disabled" },
  };
  if (c.think) body.reasoning_effort = "high";
  let r;
  try {
    r = await fetch(process.env.DEEPSEEK_API_URL || "https://api.deepseek.com/chat/completions", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + key },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(55000),
    });
  } catch (e) { return { status: 0, text: "timeout_or_network" }; }
  if (!r.ok) {
    const tx = await errText(r);
    console.error("ai deepseek http " + r.status + " " + tx);
    return { status: r.status, text: tx };
  }
  sseHead(res);
  try {
    await readSse(r, function (d) {
      let j; try { j = JSON.parse(d); } catch (e) { return; }
      const dl = j.choices && j.choices[0] && j.choices[0].delta;
      if (!dl) return;
      if (typeof dl.reasoning_content === "string" && dl.reasoning_content) send(res, { t: "thought", d: dl.reasoning_content });
      if (typeof dl.content === "string" && dl.content) send(res, { t: "text", d: dl.content });
    });
  } catch (e) { send(res, { t: "error", d: "stream_failed" }); }
  send(res, { t: "done" });
  res.end();
  return true;
}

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

  let b = req.body;
  if (typeof b === "string") { try { b = JSON.parse(b); } catch (e) { b = null; } }
  const c = cleanBody(b);
  if (!c) return res.status(400).json({ error: "bad_request" });
  if (c.error) return res.status(413).json({ error: c.error });

  const key = c.model === "deepseek" ? process.env.DEEPSEEK_API_KEY : process.env.GEMINI_API_KEY;
  if (!key) { console.error("ai no_key model=" + c.model); return res.status(503).json({ error: "no_key", model: c.model }); }
  if (c.model === "deepseek" && c.msgs.some(function (m) { return m.atts.some(function (a) { return a.mime === "application/pdf"; }); })) {
    return res.status(400).json({ error: "pdf_not_supported" });
  }

  const t0 = Date.now();
  const out = c.model === "deepseek" ? await runDeepseek(c, res, key) : await runGemini(c, res, key);
  if (out === true) { console.log("ai ok " + c.model + " think=" + c.think + " ms=" + (Date.now() - t0)); return; }
  const st = out.status === 429 ? 429 : out.status === 0 ? 504 : 502;
  return res.status(st).json({ error: out.status === 429 ? "quota" : out.status === 0 ? "timeout_or_network" : "upstream_failed", status: out.status, detail: String(out.text || "").slice(0, 200) });
};
