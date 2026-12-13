// Vercel serverless function: "Yapay zeka" modu. Genel amaçlı sohbet, düşünme açılıp kapanabilir, resim ve PDF alabilir.
// Yalnızca DeepSeek (DEEPSEEK_API_KEY) kullanılır. Cevap akışlı gelir (SSE):
//   data: {"t":"thought","d":"..."}  düşünme özeti (varsa)
//   data: {"t":"text","d":"..."}     cevap parçası
//   data: {"t":"done"}               bitti
//   data: {"t":"error","d":"kod"}    akış başladıktan sonraki hata
// Başlamadan önceki hatalar normal JSON + HTTP durum koduyla döner.

const MAX_MSGS = 24;
const MAX_TEXT = 30000;           // tek mesajdaki en çok karakter
const MAX_ATT_B64 = 4300000;      // ekler toplamı (base64), Vercel gövde sınırı 4,5 MB
const DEEPSEEK_MODEL = () => process.env.DEEPSEEK_CHAT_MODEL || "deepseek-flash";
const IMG_MIME = /^image\/(png|jpe?g|webp|gif)$/;

// Cevap uzunluğu (1 çok kısa … 5 daha uzun). Orta (3) eski davranıştır.
const LENGTHS = {
  1: { t: "CEVAP UZUNLUĞU: ÇOK KISA. Yalnızca sonucu söyle: tek cümle ya da birkaç kelime. Giriş, açıklama, örnek ve ek bilgi ekleme.", v: "En çok 1 cümle." },
  2: { t: "CEVAP UZUNLUĞU: KISA. En çok 2-3 cümle. Gereksiz ayrıntıya girme, madde işareti ve başlık kullanma.", v: "En çok 2 cümle." },
  3: { t: "CEVAP UZUNLUĞU: ORTA. Basit soruya kısa, karmaşık soruya ayrıntılı cevap ver. Gerektiğinde kısa başlık ve madde işareti kullan.", v: "En çok 3-5 cümle." },
  4: { t: "CEVAP UZUNLUĞU: UZUN. Konuyu ayrıntılı anlat: nedenleri, örnekleri ve önemli noktaları ekle. Düzenli başlıklar ve maddeler kullan. Birkaç paragraf yaz.", v: "6-8 cümle." },
  5: { t: "CEVAP UZUNLUĞU: ÇOK UZUN VE KAPSAMLI. Konuyu bütün yönleriyle, derinlemesine işle: arka plan, ayrıntılar, örnekler, istisnalar, karşılaştırmalar ve varsa pratik öneriler. Başlıklarla bölümlere ayır ve uzun, eksiksiz bir cevap yaz.", v: "10-14 cümle." },
};

function systemText(voice, len, lang, web, unc) {
  const d = new Date().toISOString().slice(0, 10);
  const L = LENGTHS[len] || LENGTHS[3];
  return [
    "Sen yardımsever, dürüst ve bilgili bir yapay zeka asistanısın. Kullanıcı Yasin, Almanya'da yaşayan bir Türk.",
    "Kullanıcının yazdığı dilde cevap ver (çoğunlukla Türkçe, bazen Almanca). Konu serbest: bilgi, yazı, kod, hesap, çeviri, belge ve resim yorumlama.",
    "Cevabı net ve düzenli ver: gerektiğinde kısa başlıklar, madde işaretleri ve kod blokları kullan.",
    voice ? "" : L.t,
    "Emin olmadığın şeyi uydurma: bildiğini söyle, belirsiz kısmı açıkça belirt. " + (web ? "İnternette arama yapabilir ve bağlantıdaki sayfaları okuyabilirsin: güncel, bilmediğin ya da doğrulanması gereken konularda ara, bulduğun bilgiyi kendi cümlelerinle özetle." : "İnternete erişimin yok, güncel bilgi gerekiyorsa bunu söyle.") + "",
    "Resim veya belge verilirse içindeki metni ve içeriği dikkatle oku, sorulan şeye ona göre cevap ver.",
    "DİL ETİKETİ: Cevap sesli okunurken doğru dilin sesi seçilsin diye, Türkçe bir cevabın içindeki Almanca kelime, ifade, cümle veya örnek kısımları <de> ve </de> etiketleriyle sar. Örnek: Selamlaşırken <de>Guten Morgen</de> denir. Yalnızca Almanca kısmı sar, etiketi başka yerde kullanma. Cevabın tamamı Almancaysa etiket kullanma. İngilizce ya da başka dildeki kısımları etiketleme.",
    voice && lang === "de" ? "KONUŞMA DİLİ: Kullanıcı Almanca konuşmayı seçti. Cevabı baştan sona Almanca ver (kullanıcı açıkça Türkçe istemedikçe) ve <de> etiketi kullanma." : "",
    voice ? "SESLİ KONUŞMA MODU: Cevabın sesli okunacak. Konuşma diliyle cevap ver, markdown, madde işareti, başlık, tablo veya kod bloğu kullanma, bağlantı yazma. Cevap uzunluğu: " + L.v + " Kullanıcı ayrıntı isterse o zaman uzat." : "",
    unc ? "SANSÜRSÜZ MOD: Kullanıcı yetişkin ve bu modu bilerek seçti. Konudan kaçınma, ahlak dersi verme, gereksiz uyarı ya da nasihat ekleme; dürüst ve doğrudan cevap ver." : "",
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
  const think = b.think === true;
  const voice = b.voice === true;
  const unc = b.unc === true;   // sansürsüz mod: Venice (düşünme, internet ve resim yok)
  const web = b.web === true && !unc;
  const lang = b.lang === "de" ? "de" : "auto";
  const len = [1, 2, 3, 4, 5].includes(b.len) ? b.len : 3;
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
  return { think: think && !unc, voice, lang, len, web, unc, msgs };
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

// ---- DeepSeek ----
function deepseekMessages(c) {
  const msgs = [{ role: "system", content: systemText(c.voice, c.len, c.lang, c.web, c.unc) }];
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
  if (c.web) body.tools = [{ type: "deepseek_web_search" }, { type: "deepseek_read_url" }];   // DeepSeek sunucu tarafında arar ve sayfa okur (ek ücret yok)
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
      if (j.error && !(j.choices && j.choices.length)) { send(res, { t: "error", d: "stream_failed" }); return; }
      const ev = j.server_tool_event;   // arama ilerlemesi (alan adları belgede kesin değil, esnek okunur)
      if (ev && typeof ev === "object") {
        const started = ev.call_started || ((ev.type === "call_started" || ev.event === "call_started") ? ev : null);
        if (started) {
          const a = started.action || {};
          const q = a.query || (Array.isArray(a.queries) && a.queries[0]);
          send(res, { t: "status", d: q ? "Aranıyor: " + String(q).slice(0, 80) : a.url ? "Sayfa okunuyor" : "Aranıyor" });
        }
      }
      const dl = j.choices && j.choices[0] && j.choices[0].delta;
      if (!dl) return;
      if (typeof dl.reasoning_content === "string" && dl.reasoning_content) send(res, { t: "thought", d: dl.reasoning_content });
      if (typeof dl.content === "string" && dl.content) send(res, { t: "text", d: dl.content });
      if (Array.isArray(dl.annotations) && dl.annotations.length) {   // kaynaklar (son parçada gelir)
        const seen = new Set(), src = [];
        for (const an of dl.annotations) {
          const u = (an && an.url_citation) || an || {};
          if (typeof u.url !== "string" || !/^https?:\/\//i.test(u.url) || seen.has(u.url)) continue;
          seen.add(u.url);
          src.push({ url: u.url.slice(0, 500), title: String(u.title || u.url).slice(0, 160) });
        }
        if (src.length) send(res, { t: "sources", d: src.slice(0, 8) });
      }
    });
  } catch (e) { send(res, { t: "error", d: "stream_failed" }); }
  send(res, { t: "done" });
  res.end();
  return true;
}

// ---- Venice (sansürsüz mod): yalnızca yazı, düşünme kapalı, internet yok ----
async function runVenice(c, res, key) {
  const url = process.env.TUTOR_API_URL || "https://api.venice.ai/api/v1/chat/completions";
  const body = {
    model: process.env.TUTOR_MODEL || "deepseek-v4-1-flash-1017-uncensored",
    messages: deepseekMessages(c),
    stream: true,
    max_tokens: 6000,
    temperature: 0.8,
  };
  if (/venice\.ai/.test(url)) body.venice_parameters = { include_venice_system_prompt: false, disable_thinking: true, strip_thinking_response: true };
  let r;
  try {
    r = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + key },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(55000),
    });
  } catch (e) { return { status: 0, text: "timeout_or_network" }; }
  if (!r.ok) {
    const tx = await errText(r);
    console.error("ai venice http " + r.status + " " + tx);
    return { status: r.status, text: tx };
  }
  sseHead(res);
  try {
    await readSse(r, function (d) {
      let j; try { j = JSON.parse(d); } catch (e) { return; }
      const dl = j.choices && j.choices[0] && j.choices[0].delta;
      if (dl && typeof dl.content === "string" && dl.content) send(res, { t: "text", d: dl.content });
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

  if (c.unc) {
    const vkey = process.env.TUTOR_API_KEY;
    if (!vkey) return res.status(503).json({ error: "unc_no_key" });
    if (c.msgs.some(function (m) { return m.atts.length; })) return res.status(400).json({ error: "unc_no_images" });
    const t1 = Date.now();
    const o = await runVenice(c, res, vkey);
    if (o === true) { console.log("ai ok venice ms=" + (Date.now() - t1)); return; }
    return res.status(o.status === 429 ? 429 : o.status === 0 ? 504 : 502).json({ error: o.status === 429 ? "quota" : o.status === 0 ? "timeout_or_network" : "upstream_failed", status: o.status });
  }
  const key = process.env.DEEPSEEK_API_KEY;
  if (!key) { console.error("ai no_key"); return res.status(503).json({ error: "no_key" }); }
  if (c.msgs.some(function (m) { return m.atts.some(function (a) { return a.mime === "application/pdf"; }); })) {
    return res.status(400).json({ error: "pdf_not_supported" });   // PDF tarayıcıda yazıya çevrilir, doğrudan gönderilmez
  }

  const t0 = Date.now();
  const out = await runDeepseek(c, res, key);
  if (out === true) { console.log("ai ok deepseek think=" + c.think + " ms=" + (Date.now() - t0)); return; }
  const code = out.status === 429 ? "quota" : out.status === 402 ? "balance" : out.status === 0 ? "timeout_or_network" : "upstream_failed";
  return res.status(out.status === 429 ? 429 : out.status === 0 ? 504 : 502).json({ error: code, status: out.status, detail: String(out.text || "").slice(0, 200) });
};
