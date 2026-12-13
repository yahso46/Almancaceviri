/* Yapay zeka sekmesi: genel sohbet, düşünme anahtarı, resim / PDF / metin dosyası eki, WaveNet ile sesli okuma.
   Sunucu: /api/ai (akışlı SSE). Ses: /api/speak (provider "google" = WaveNet). Ekler tarayıcıda hazırlanır. */
(function () {
  "use strict";
  var $ = function (id) { return document.getElementById(id); };
  var logEl = $("aiLog");
  if (!logEl) return;
  var inEl = $("aiIn"), sendEl = $("aiSend"), attEl = $("aiAttach"), fileEl = $("aiFile"), chipsEl = $("aiChips");
  var engEl = $("aiEng"), thinkEl = $("aiThink"), webEl = $("aiWeb"), newEl = $("aiNew"), errEl = $("aiErr"), hintEl = $("aiHint");
  var voiceEl = $("aiVoice"), langEl = $("aiLang"), statusEl = $("aiStatus"), sttEl = $("aiStt"), lenEl = $("aiLen"), ttsEl = $("aiTts");

  var LS_LOG = "almanca.ai", LS_PREF = "almanca.aiPref";
  var LOG_MAX = 30;                  // saklanan en çok mesaj
  var ATT_BUDGET = 3900000;          // bir istekteki ekler toplamı (base64 karakter); sunucu sınırı 4,3 MB
  var TEXT_FILE_MAX = 24000;         // metin dosyası / PDF metni en çok karakter
  var msgs = [];                     // {role, text, shown, thought, atts:[{name,mime,data}], names:[], err}
  var pending = [];                  // sıradaki mesajın ekleri
  var busy = false, ctrl = null, audio = null, audioGen = 0, speakingEl = null;
  var voice = false, lis = null, dgBroken = false;   // konuşma modu
  var autoLevel = 0, lastLang = "tr";                 // otomatik dil: 0 = multi + ipucu, 1 = multi, 2 = sadece Türkçe (yedek)
  var LANG_NAME = { tr: "Türkçe", de: "Almanca", en: "İngilizce" };

  /* ---------- kayıt ---------- */
  function load() {
    try {
      var p = JSON.parse(localStorage.getItem(LS_PREF) || "{}");
      thinkEl.checked = p.think === true;
      if (p.eng === "venice") engEl.value = "venice";
      webEl.checked = p.web === true;
      if (p.lang === "de" || p.lang === "tr" || p.lang === "auto") langEl.value = p.lang;
      if (/^[1-5]$/.test(String(p.len))) lenEl.value = String(p.len);
      if (p.tts === "gemini" || p.tts === "google") ttsEl.value = p.tts;
      if (p.stt === "browser" || p.stt === "deepgram") sttEl.value = p.stt;
    } catch (e) { /* yoksay */ }
    try {
      var a = JSON.parse(localStorage.getItem(LS_LOG) || "[]");
      if (Array.isArray(a)) msgs = a.filter(function (m) { return m && (m.role === "user" || m.role === "model") && typeof m.text === "string"; }).map(function (m) {
        return { role: m.role, text: m.text, shown: m.shown || m.text, thought: m.thought || "", atts: [], names: m.names || [], src: Array.isArray(m.src) ? m.src : [] };
      }).slice(-LOG_MAX);
    } catch (e) { msgs = []; }
  }
  function savePref() { try { localStorage.setItem(LS_PREF, JSON.stringify({ eng: engEl.value, think: thinkEl.checked, web: webEl.checked, lang: langEl.value, stt: sttEl.value, len: lenEl.value, tts: ttsEl.value })); } catch (e) { /* yoksay */ } }
  function saveLog() {
    try {
      var keep = msgs.slice(-LOG_MAX).map(function (m) { return { role: m.role, text: m.text.slice(0, 20000), shown: (m.shown || "").slice(0, 4000), thought: "", names: m.names || [], src: (m.src || []).slice(0, 8) }; });
      localStorage.setItem(LS_LOG, JSON.stringify(keep));
    } catch (e) { /* yoksay */ }
  }

  /* ---------- basit ve güvenli markdown ---------- */
  // Model Almanca kısımları <de>…</de> ile işaretler; ekranda ve kopyalamada etiketler gösterilmez.
  function stripTags(t) { return String(t).replace(/<\/?de>/gi, "").replace(/<\/?d?e?$/i, ""); }
  function esc(s) { return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"); }
  function inline(t) {
    t = esc(t);
    t = t.replace(/`([^`\n]+)`/g, "<code>$1</code>");
    t = t.replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>");
    t = t.replace(/(^|[^*])\*([^*\n]+)\*/g, "$1<em>$2</em>");
    t = t.replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');
    return t;
  }
  function md(src) {
    var parts = String(src).split(/```/);
    var out = [];
    for (var i = 0; i < parts.length; i++) {
      if (i % 2 === 1) {   // kod bloğu: ilk satır dil adıdır
        var code = parts[i].replace(/^[^\n]*\n/, "");
        out.push("<pre><code>" + esc(code.replace(/\n$/, "")) + "</code></pre>");
        continue;
      }
      var lines = parts[i].split("\n"), list = null, para = [];
      var flush = function () { if (para.length) { out.push("<p>" + para.join("<br>") + "</p>"); para = []; } };
      var endList = function () { if (list) { out.push("</" + list + ">"); list = null; } };
      for (var k = 0; k < lines.length; k++) {
        var ln = lines[k], m;
        if (!ln.trim()) { flush(); endList(); continue; }
        if ((m = /^(#{1,4})\s+(.*)$/.exec(ln))) { flush(); endList(); out.push("<h4>" + inline(m[2]) + "</h4>"); continue; }
        if ((m = /^\s*[-*•]\s+(.*)$/.exec(ln))) { flush(); if (list !== "ul") { endList(); out.push("<ul>"); list = "ul"; } out.push("<li>" + inline(m[1]) + "</li>"); continue; }
        if ((m = /^\s*\d+[.)]\s+(.*)$/.exec(ln))) { flush(); if (list !== "ol") { endList(); out.push("<ol>"); list = "ol"; } out.push("<li>" + inline(m[1]) + "</li>"); continue; }
        if ((m = /^>\s?(.*)$/.exec(ln))) { flush(); endList(); out.push("<blockquote>" + inline(m[1]) + "</blockquote>"); continue; }
        endList(); para.push(inline(ln));
      }
      flush(); endList();
    }
    return out.join("");
  }

  /* ---------- ekranı çiz ---------- */
  var ICON_SPK = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 10v4h4l5 4V6L7 10H3Zm13.5 2a4.5 4.5 0 0 0-2.5-4v8a4.5 4.5 0 0 0 2.5-4Zm-2.5-8.7v2.06a7 7 0 0 1 0 13.28v2.06a9 9 0 0 0 0-17.4Z"/></svg>';
  var ICON_COPY = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M16 1H4a2 2 0 0 0-2 2v14h2V3h12V1Zm3 4H8a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2Zm0 16H8V7h11v14Z"/></svg>';

  function bubble(m, idx) {
    var d = document.createElement("div");
    d.className = "aimsg " + (m.role === "user" ? "u" : "a");
    d.dataset.i = String(idx);
    if (m.role === "user") {
      var h = "";
      if (m.names && m.names.length) h += '<div class="aifiles">' + m.names.map(function (n) { return "<span>" + esc(n) + "</span>"; }).join("") + "</div>";
      if (m.shown) h += '<div class="aitxt">' + esc(m.shown).replace(/\n/g, "<br>") + "</div>";
      d.innerHTML = h;
    } else {
      d.innerHTML = '<details class="aithink"' + (m.thought ? "" : " hidden") + '><summary>Düşünme</summary><div class="aithought"></div></details>' +
        '<div class="aimd"></div><div class="aisrc" hidden></div>' +
        '<div class="aiact"><button type="button" class="spk" data-act="spk" aria-label="Sesli oku" title="Sesli oku">' + ICON_SPK + '</button><button type="button" class="spk" data-act="copy" aria-label="Kopyala" title="Kopyala">' + ICON_COPY + "</button></div>";
      fillAssistant(d, m);
    }
    return d;
  }
  function fillAssistant(d, m) {
    var md0 = d.querySelector(".aimd");
    md0.innerHTML = m.text ? md(stripTags(m.text)) : (m.err ? "" : '<span class="aiwait">' + esc(m.status || "Yazıyor…") + '</span>');
    if (m.err) md0.innerHTML += '<p class="aierr">' + esc(m.err) + "</p>";
    var sr = d.querySelector(".aisrc");
    if (sr) {
      sr.hidden = !(m.src && m.src.length);
      sr.textContent = "";
      (m.src || []).forEach(function (x) { if (!/^https?:\/\//i.test(x.url)) return; var a = document.createElement("a"); a.href = x.url; a.target = "_blank"; a.rel = "noopener noreferrer"; a.textContent = x.title || x.url; sr.appendChild(a); });
    }
    var det = d.querySelector(".aithink");
    if (det) { det.hidden = !m.thought; if (m.thought) det.querySelector(".aithought").textContent = m.thought; }
    var act = d.querySelector(".aiact");
    if (act) act.hidden = !m.text || (busy && msgs[msgs.length - 1] === m);
  }
  function render() {
    logEl.innerHTML = "";
    if (!msgs.length) { logEl.innerHTML = '<p class="empty">Bir şey sor, resim ya da PDF ekle. Derin düşünmeyi açarsan zor sorularda daha dikkatli cevap verir.</p>'; return; }
    msgs.forEach(function (m, i) { logEl.appendChild(bubble(m, i)); });
    scrollEnd();
  }
  function scrollEnd() { try { window.scrollTo({ top: document.body.scrollHeight }); } catch (e) { /* yoksay */ } }
  function setErr(t) { errEl.textContent = t || ""; }

  function renderChips() {
    chipsEl.innerHTML = "";
    pending.forEach(function (p, i) {
      var c = document.createElement("span");
      c.className = "aichip";
      c.innerHTML = esc(p.name) + ' <button type="button" aria-label="Eki kaldır" data-i="' + i + '">×</button>';
      chipsEl.appendChild(c);
    });
    chipsEl.hidden = !pending.length;
  }
  chipsEl.addEventListener("click", function (ev) {
    var b = ev.target.closest("button[data-i]");
    if (!b) return;
    pending.splice(parseInt(b.dataset.i, 10), 1);
    renderChips(); updateHint();
  });

  function updateHint() {
    var hasPdf = pending.some(function (p) { return p.kind === "pdf"; });
    hintEl.textContent = hasPdf ? "PDF'nin yazısı okunur. Taranmış PDF'de yazı çıkmaz, sayfayı resim olarak ekle." : "";
  }

  /* ---------- ekler ---------- */
  function readB64(file) {
    return new Promise(function (ok, fail) {
      var fr = new FileReader();
      fr.onload = function () { ok(String(fr.result).split(",")[1] || ""); };
      fr.onerror = function () { fail(new Error("read")); };
      fr.readAsDataURL(file);
    });
  }
  function readText(file) {
    return new Promise(function (ok, fail) {
      var fr = new FileReader();
      fr.onload = function () { ok(String(fr.result)); };
      fr.onerror = function () { fail(new Error("read")); };
      fr.readAsText(file);
    });
  }
  function shrinkImage(file) {
    return new Promise(function (ok, fail) {
      var u = URL.createObjectURL(file), im = new Image();
      im.onload = function () {
        URL.revokeObjectURL(u);
        var s = Math.min(1, 1600 / Math.max(im.naturalWidth, im.naturalHeight));
        var w = Math.max(1, Math.round(im.naturalWidth * s)), h = Math.max(1, Math.round(im.naturalHeight * s));
        var cv = document.createElement("canvas");
        cv.width = w; cv.height = h;
        var cx = cv.getContext("2d");
        cx.fillStyle = "#fff"; cx.fillRect(0, 0, w, h);   // şeffaf PNG siyaha dönmesin
        cx.drawImage(im, 0, 0, w, h);
        ok(cv.toDataURL("image/jpeg", 0.85).split(",")[1]);
      };
      im.onerror = function () { URL.revokeObjectURL(u); fail(new Error("img")); };
      im.src = u;
    });
  }
  var PDFJS = "https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build/";
  function pdfText(file) {
    return import(PDFJS + "pdf.min.mjs").then(function (lib) {
      lib.GlobalWorkerOptions.workerSrc = PDFJS + "pdf.worker.min.mjs";
      return file.arrayBuffer().then(function (buf) { return lib.getDocument({ data: buf }).promise; });
    }).then(function (doc) {
      var n = Math.min(doc.numPages, 80), out = [], chain = Promise.resolve();
      for (var p = 1; p <= n; p++) {
        (function (pn) {
          chain = chain.then(function () { return doc.getPage(pn); }).then(function (pg) { return pg.getTextContent(); }).then(function (tc) {
            out.push("--- Sayfa " + pn + " ---\n" + tc.items.map(function (it) { return it.str; }).join(" "));
          });
        })(p);
      }
      return chain.then(function () { return out.join("\n"); });
    });
  }

  function addFiles(list) {
    setErr("");
    Array.prototype.slice.call(list || []).forEach(function (f) {
      if (pending.length >= 6) { setErr("En fazla 6 ek eklenebilir."); return; }
      var name = f.name || "dosya";
      var isImg = /^image\//.test(f.type), isPdf = f.type === "application/pdf" || /\.pdf$/i.test(name);
      var isTxt = /^text\//.test(f.type) || /\.(txt|md|csv|json|log)$/i.test(name);
      if (isImg) {
        shrinkImage(f).then(function (b64) { pending.push({ kind: "image", name: name, mime: "image/jpeg", data: b64 }); renderChips(); updateHint(); })
          .catch(function () { setErr("Resim okunamadı: " + name + " (HEIC ise JPEG/PNG olarak ekle)."); });
      } else if (isPdf) {
        if (f.size > 25 * 1024 * 1024) { setErr("PDF çok büyük (en çok 25 MB): " + name); return; }
        pending.push({ kind: "pdf", name: name, file: f }); renderChips(); updateHint();
      } else if (isTxt) {
        readText(f).then(function (t) {
          pending.push({ kind: "text", name: name, text: t.slice(0, TEXT_FILE_MAX) + (t.length > TEXT_FILE_MAX ? "\n[…dosya uzun olduğu için kesildi]" : "") });
          renderChips();
        }).catch(function () { setErr("Dosya okunamadı: " + name); });
      } else {
        setErr("Bu dosya türü desteklenmiyor: " + name + " (resim, PDF, txt, md, csv, json).");
      }
    });
  }
  attEl.addEventListener("click", function () { fileEl.click(); });
  fileEl.addEventListener("change", function () { addFiles(fileEl.files); fileEl.value = ""; });
  inEl.addEventListener("paste", function (ev) {
    var items = (ev.clipboardData && ev.clipboardData.files) || [];
    if (items.length) { ev.preventDefault(); addFiles(items); }
  });

  // Ekleri hazırlar: resimler olduğu gibi, PDF ve metin dosyaları yazıya çevrilip mesajın başına eklenir. { atts, prefix } ya da hata atar.
  function prepareAtts() {
    var atts = [], prefix = [], chain = Promise.resolve();
    pending.forEach(function (p) {
      chain = chain.then(function () {
        if (p.kind === "image") { atts.push({ name: p.name, mime: p.mime, data: p.data }); return; }
        if (p.kind === "text") { prefix.push("[Dosya: " + p.name + "]\n" + p.text); return; }
        // PDF: yazısı çıkarılır
        return pdfText(p.file).then(function (t) {
          if (t.replace(/--- Sayfa \d+ ---/g, "").trim().length < 20) throw new Error("PDF'de okunabilir yazı yok (taranmış olabilir): " + p.name + ". Sayfayı resim olarak ekle.");
          prefix.push("[PDF: " + p.name + "]\n" + t.slice(0, TEXT_FILE_MAX) + (t.length > TEXT_FILE_MAX ? "\n[…PDF uzun olduğu için kesildi]" : ""));
        }).catch(function (e) {
          if (e && /PDF/.test(String(e.message))) throw e;
          throw new Error("PDF okunamadı: " + p.name + ". Sayfayı resim olarak ekle.");
        });
      });
    });
    return chain.then(function () { return { atts: atts, prefix: prefix }; });
  }

  /* ---------- gönderme ---------- */
  function payload() {
    var budget = ATT_BUDGET, rev = [];
    for (var i = msgs.length - 1; i >= 0; i--) {   // en yeni mesajlardan başla, bütçe bitince eski ekleri bırak
      var m = msgs[i], atts = [], dropped = false;
      (m.atts || []).forEach(function (a) { if (a.data.length <= budget) { budget -= a.data.length; atts.push({ mime: a.mime, data: a.data }); } else dropped = true; });
      var text = m.text + (dropped ? "\n[Not: eski ekler boyut sınırı yüzünden gönderilmedi]" : "");
      if (m.role === "model" && (!m.text || m.err && !m.text)) continue;   // boş/hatalı cevapları geçmişe katma
      rev.push({ role: m.role, text: text, atts: atts });
    }
    return { unc: engEl.value === "venice", think: thinkEl.checked, web: webEl.checked, voice: voice, lang: langEl.value, len: +lenEl.value || 3, messages: rev.reverse() };
  }
  var ERR = {
    quota: "DeepSeek hız sınırına takıldı. Biraz sonra tekrar dene.",
    balance: "DeepSeek bakiyesi bitmiş görünüyor. Hesabına bakiye yükle.",
    no_key: "Sunucuda DeepSeek anahtarı tanımlı değil.",
    too_big: "Ekler çok büyük. Daha küçük ya da daha az dosya ekle.",
    timeout_or_network: "Cevap zamanında gelmedi. Tekrar dene.",
    pdf_not_supported: "Bu model PDF'yi doğrudan okuyamıyor.",
    upstream_failed: "Yapay zeka hata verdi. Tekrar dene.",
    unc_no_images: "Sansürsüz modda resim okunmuyor. Resimsiz sor ya da Sansürlü (DeepSeek) seç.",
    unc_no_key: "Sunucuda sansürsüz servis anahtarı (TUTOR_API_KEY) tanımlı değil."
  };

  function start() {
    if (busy) { if (ctrl) ctrl.abort(); return; }
    var typed = inEl.value.trim();
    if (!typed && !pending.length) return;
    setErr(""); stopSpeak();
    sendEl.disabled = true;
    prepareAtts().then(function (r) {
      var shown = typed, names = pending.map(function (p) { return p.name; });
      var full = (r.prefix.length ? r.prefix.join("\n\n") + "\n\n" : "") + (typed || (r.atts.length || r.prefix.length ? "Bu ekleri incele ve özetle." : ""));
      msgs.push({ role: "user", text: full, shown: shown, atts: r.atts, names: names });
      var am = { role: "model", text: "", thought: "", atts: [], names: [], src: [] };
      msgs.push(am);
      inEl.value = ""; autosize(); pending = []; renderChips(); updateHint();
      busy = true; setBusyUi(true);
      render();
      stream(payload(), am);   // payload boş model mesajını zaten atlar
    }).catch(function (e) {
      sendEl.disabled = false;
      setErr((e && e.message) || "Ekler hazırlanamadı.");
    });
  }

  function setBusyUi(b) {
    sendEl.disabled = false;
    sendEl.textContent = b ? "Durdur" : "Gönder";
    sendEl.classList.toggle("stop", b);
  }

  function stream(pl, am) {
    ctrl = new AbortController();
    var node = function () { return logEl.querySelector('.aimsg.a[data-i="' + (msgs.length - 1) + '"]'); };
    var raf = 0;
    var paint = function () { raf = 0; var n = node(); if (n) { fillAssistant(n, am); scrollEnd(); } };
    var sched = function () { if (!raf) raf = requestAnimationFrame(paint); };
    function finish(errText) {
      if (errText) am.err = errText;
      busy = false; ctrl = null; setBusyUi(false);
      if (raf) { cancelAnimationFrame(raf); raf = 0; }
      var n = node(); if (n) fillAssistant(n, am);
      if (!am.text && !am.err) am.err = "Boş cevap geldi. Tekrar dene.";
      if (!am.text) { msgs.splice(msgs.length - 1, 1); var n2 = node(); if (n2) n2.remove(); if (am.err) setErr(am.err); }
      saveLog(); render();
      if (voice) afterAnswer(am);
    }
    fetch("/api/ai", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(pl), signal: ctrl.signal }).then(function (r) {
      if (!r.ok) {
        return r.json().catch(function () { return {}; }).then(function (j) {
          var code = (j && j.error) || "http_" + r.status;
          finish(ERR[code] || ("Hata: " + code + (j && j.status ? " " + j.status : "")));
        });
      }
      var rd = r.body.getReader(), dec = new TextDecoder(), buf = "";
      var onEvt = function (d) {
        var j; try { j = JSON.parse(d); } catch (e) { return; }
        if (j.t === "text") { am.text += j.d; sched(); }
        else if (j.t === "thought") { am.thought += j.d; sched(); }
        else if (j.t === "status") { am.status = String(j.d).slice(0, 100); sched(); }
        else if (j.t === "sources") { am.src = j.d; sched(); }
        else if (j.t === "error") { am.err = /^blocked|^finish/.test(j.d) ? "Model bu isteğe cevap vermedi (" + j.d + ")." : "Akış yarıda kesildi."; }
      };
      var pump = function () {
        return rd.read().then(function (x) {
          if (x.done) { finish(); return; }
          buf += dec.decode(x.value, { stream: true });
          var i;
          while ((i = buf.indexOf("\n\n")) >= 0) {
            var blk = buf.slice(0, i); buf = buf.slice(i + 2);
            if (blk.indexOf("data:") === 0) onEvt(blk.slice(5).trim());
          }
          return pump();
        });
      };
      return pump();
    }).catch(function (e) {
      if (e && e.name === "AbortError") { finish(am.text ? "" : "Durduruldu."); return; }
      finish("Bağlantı hatası. İnterneti kontrol edip tekrar dene.");
    });
  }

  sendEl.addEventListener("click", start);
  inEl.addEventListener("keydown", function (ev) { if (ev.key === "Enter" && (ev.ctrlKey || ev.metaKey)) { ev.preventDefault(); start(); } });
  function autosize() { inEl.style.height = "auto"; inEl.style.height = Math.min(inEl.scrollHeight, 180) + "px"; }
  inEl.addEventListener("input", autosize);
  function engView() {   // Sansürsüz modda düşünme, internet araması ve resim yok
    var u = engEl.value === "venice";
    thinkEl.disabled = u; webEl.disabled = u;
    thinkEl.parentNode.style.opacity = webEl.parentNode.style.opacity = u ? "0.45" : "";
  }
  engEl.addEventListener("change", function () { savePref(); engView(); });
  engView();
  thinkEl.addEventListener("change", savePref);
  webEl.addEventListener("change", savePref);
  lenEl.addEventListener("change", savePref);
  ttsEl.addEventListener("change", savePref);
  newEl.addEventListener("click", function () {
    if (busy && ctrl) ctrl.abort();
    if (voice) voiceOff(""); stopSpeak(); msgs = []; pending = []; renderChips(); updateHint(); setErr(""); saveLog(); render();
  });

  /* ---------- sesli okuma (WaveNet) ---------- */
  function stripForSpeech(t) {
    return String(t).replace(/```[\s\S]*?```/g, " ").replace(/`([^`]*)`/g, "$1").replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
      .replace(/https?:\/\/\S+/g, " ").replace(/[*_#>~|]/g, "").replace(/^\s*[-•]\s+/gm, "").replace(/\s+/g, " ").trim();
  }
  // Cümlenin dilini tahmin eder; belirsizse (eşitlikte) def döner.
  function guessLang(t, def) {
    var tr = (t.match(/[ğüşöçıİĞÜŞÖÇ]/g) || []).length + 2 * (t.match(/\b(ve|bir|bu|için|ile|ama|çok|daha|olarak|gibi|de|da|mi|mı|ne|var|yok|ben|sen|evet|hayır)\b/gi) || []).length;
    var de = (t.match(/[äöüßÄÖÜ]/g) || []).length + 2 * (t.match(/\b(und|der|die|das|nicht|ist|ein|eine|mit|für|auch|ich|du|wir|sie|es|wie|was|zu|den|dem|von|auf|im|hat|haben|wird|oder|aber|wenn|sind|bin|ja|nein|sehr|gut|heute|kann)\b/gi) || []).length;
    return de > tr ? "de" : tr > de ? "tr" : def;
  }
  // Belirsiz cümlelerde varsayılan dil: dil menüsünde Almanca seçiliyse Almanca; otomatikte konuşma modunda son algılanan dil; yoksa Türkçe.
  function defLang() { return langEl.value === "de" ? "de" : langEl.value === "auto" && voice ? lastLang : "tr"; }
  // Metni dil parçalarına ayırır: <de> etiketli kısımlar Almanca, kalanı cümle cümle tahmin edilir (varsayılan Türkçe).
  function segments(raw) {
    var out = [], def = defLang();
    function add(lang, text) {
      text = text.trim();
      if (!text) return;
      var last = out[out.length - 1];
      if (last && last.lang === lang) last.text += " " + text; else out.push({ lang: lang, text: text });
    }
    function plain(t) {
      t = t.replace(/<\/?de>/gi, "");
      t.split(/(?<=[.!?…])\s+/).forEach(function (s) { var c = s.trim(); if (c) add(guessLang(c, def), c); });
    }
    var re = /<de>([\s\S]*?)<\/de>/gi, last = 0, m;
    while ((m = re.exec(raw))) {
      if (m.index > last) plain(raw.slice(last, m.index));
      add("de", m[1]);
      last = re.lastIndex;
    }
    if (last < raw.length) plain(raw.slice(last));
    return out;
  }
  function chunks(t) {
    var out = [], cur = "";
    t.split(/(?<=[.!?…])\s+/).forEach(function (s) {
      if (s.length > 420) { s.match(/.{1,400}(\s|$)/g).forEach(function (x) { if (cur) { out.push(cur); cur = ""; } out.push(x.trim()); }); return; }
      if ((cur + " " + s).length > 420) { out.push(cur); cur = s; } else cur = cur ? cur + " " + s : s;
    });
    if (cur) out.push(cur);
    return out.filter(Boolean).slice(0, 8);   // bir dil parçasından en çok 8 ses parçası
  }
  function speechParts(raw) {   // [{lang, text}] sırayla okunacak ses parçaları (toplam en çok 12)
    var list = [];
    segments(raw).forEach(function (sg) {
      var c = stripForSpeech(sg.text);
      if (c) chunks(c).forEach(function (x) { list.push({ lang: sg.lang, text: x }); });
    });
    return list.slice(0, 12);
  }
  function stopSpeak() {
    audioGen++;
    if (audio) { try { audio.pause(); } catch (e) { /* yoksay */ } audio.onended = null; audio.onerror = null; }
    if (speakingEl) { speakingEl.classList.remove("on"); speakingEl = null; }
  }
  function unlockAudio() {   // iOS: sesi tıklama anında aç
    audio = audio || new Audio();
    try { audio.src = SILENT; audio.play().catch(function () { /* yoksay */ }); } catch (e) { /* yoksay */ }
  }
  var SILENT = "data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEARKwAAIhYAQACABAAZGF0YQAAAAA=";
  function speak(btn, text, onEnd, onFail) {
    if (btn && speakingEl === btn) { stopSpeak(); return; }
    stopSpeak();
    var parts = speechParts(text), gen = ++audioGen;
    if (!parts.length) { if (onEnd) onEnd(); return; }
    if (btn) { speakingEl = btn; btn.classList.add("on"); }
    unlockAudio();
    var gemOk = true;   // Gemini sesi hata verirse (ör. günlük limit) bu okuma boyunca WaveNet'e geçilir
    var req = function (body) {
      return fetch("/api/speak", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
        .then(function (r) { if (!r.ok) throw new Error("http_" + r.status); return r.blob(); });
    };
    var fetchPart = function (p) {   // her parça kendi diline uygun sesle okunur
      var wave = function () { return req({ text: p.text, lang: p.lang, provider: "google", voice: p.lang === "tr" ? "tr-TR-Wavenet-A" : "de-DE-Wavenet-F" }); };
      if (ttsEl.value === "gemini" && gemOk) {
        return req({ text: p.text, lang: p.lang, provider: "gemini", voice: "Aoede", prompt: "clear, warm and natural, like a friendly helpful assistant" })
          .catch(function (e) { gemOk = false; setErr("Gemini sesi hata verdi (" + ((e && e.message) || "hata") + "), WaveNet kullanılıyor."); return wave(); });
      }
      return wave();
    };
    var i = 0, next = fetchPart(parts[0]);
    var play = function () {
      if (gen !== audioGen) return;
      next.then(function (blob) {
        if (gen !== audioGen) return;
        var url = URL.createObjectURL(blob);
        next = i + 1 < parts.length ? fetchPart(parts[i + 1]) : null;   // bir sonrakini önceden hazırla
        audio.onended = function () { try { URL.revokeObjectURL(url); } catch (e) { /* yoksay */ } i++; if (next) play(); else { stopSpeak(); if (onEnd) onEnd(); } };
        audio.onerror = function () { try { URL.revokeObjectURL(url); } catch (e) { /* yoksay */ } stopSpeak(); setErr("Ses çalınamadı."); if (onFail) onFail(); };
        audio.src = url;
        audio.play().catch(function () { stopSpeak(); setErr("Ses çalınamadı."); if (onFail) onFail(); });
      }).catch(function (e) { if (gen === audioGen) { stopSpeak(); setErr("Ses servisi hata verdi (" + ((e && e.message) || "hata") + ")."); if (onFail) onFail(); } });
    };
    play();
  }


  /* ---------- konuşma modu: dinle → gönder → cevabı sesli oku → tekrar dinle ---------- */
  function setStatus(t) { statusEl.textContent = t || ""; }

  // Deepgram canlı dinleme (ana betikteki ortak araçlarla). h: { onText, onDone(text), onError(msg), onFallback }
  function dgListen(lang, h) {
    var S = window.__app && window.__app.stt;
    var dead = false, ws = null, rec = null, stream = null, nodes = [], finals = "", interim = "", shown = "", silT = null, idleT = null, opened = false, queue = [];
    var counts = {}, auto = lang === "auto", multi = auto && autoLevel < 2, detShown = "";
    function cleanup() {
      dead = true; clearTimeout(silT); clearTimeout(idleT);
      try { if (rec && rec.state !== "inactive") rec.stop(); } catch (e) { /* yoksay */ }
      nodes.forEach(function (n) { try { n.disconnect(); } catch (e) { /* yoksay */ } }); nodes = [];
      try { if (ws) { ws.onmessage = ws.onclose = ws.onerror = ws.onopen = null; ws.close(); } } catch (e) { /* yoksay */ }
      if (stream) { try { stream.getTracks().forEach(function (t) { t.stop(); }); } catch (e) { /* yoksay */ } stream = null; }
    }
    function done() { if (dead) return; var t = (finals + " " + interim).trim(); cleanup(); h.onDone(t); }
    function fail(e) {
      if (dead) return;
      cleanup();
      var n = e && e.name;
      if (n === "NotAllowedError" || n === "SecurityError") { h.onError("Mikrofon izni verilmedi. Adres çubuğundan izin ver."); return; }
      if (n === "NotFoundError") { h.onError("Mikrofon bulunamadı."); return; }
      h.onFallback((e && e.message) || "hata");
    }
    if (!S || !navigator.mediaDevices || !window.WebSocket) { setTimeout(function () { h.onFallback("desteklenmiyor"); }, 0); return { stop: function () { dead = true; } }; }
    var strP = navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } })
      .then(function (st) { if (dead) { st.getTracks().forEach(function (t) { t.stop(); }); return null; } stream = st; return st; });
    Promise.all([S.getToken(), strP]).then(function (a) {
      if (dead || !a[1]) return;
      var mime = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4"].filter(function (m) { return window.MediaRecorder && MediaRecorder.isTypeSupported(m); })[0];
      var usePcm = !mime || !/webm|ogg/.test(mime);   // iOS Safari: ham ses gönder
      // Otomatik dil: Nova-3 çok dilli mod (language=multi), kelime başına dil bilgisi verir. Türkçe ve Almanca ipucu olarak verilir.
      var langQ = !auto ? "language=" + lang : autoLevel === 0 ? "language=multi&language_hint=tr&language_hint=de" : autoLevel === 1 ? "language=multi" : "language=tr";
      ws = new WebSocket("wss://api.deepgram.com/v1/listen?model=nova-3&" + langQ + (usePcm ? "&encoding=linear16&sample_rate=16000" : "") +
        "&smart_format=true&punctuate=true&interim_results=true&endpointing=" + (multi ? 100 : 700), ["bearer", a[0]]);
      if (usePcm) {
        var ac = S.getAC();
        if (!ac) throw new Error("ses bağlamı yok");
        var src = ac.createMediaStreamSource(stream);
        nodes.push(src);
        rec = S.pcmRecorder(ac, src);
      } else rec = new MediaRecorder(stream, { mimeType: mime, audioBitsPerSecond: 64000 });
      rec.ondataavailable = function (ev) {
        if (!ev.data || !ev.data.size || dead) return;
        if (ws.readyState === 1) ws.send(ev.data); else if (ws.readyState === 0) queue.push(ev.data);
      };
      rec.start(250);
      ws.onopen = function () {
        opened = true;
        queue.forEach(function (b) { ws.send(b); }); queue = [];
        idleT = setTimeout(function () { if (!shown) done(); }, 15000);   // 15 sn ses gelmezse bırak
      };
      ws.onmessage = function (ev) {
        if (dead) return;
        var m; try { m = JSON.parse(ev.data); } catch (e) { return; }
        if (!m || m.type !== "Results" || !m.channel || !m.channel.alternatives || !m.channel.alternatives[0]) return;
        var t = String(m.channel.alternatives[0].transcript || "").trim();
        if (multi && m.is_final && m.channel.alternatives[0].words) {   // kelime başına dil sayılır, çoğunluk algılanan dildir
          m.channel.alternatives[0].words.forEach(function (w) { if (w && w.language) counts[w.language] = (counts[w.language] || 0) + 1; });
          var best = "", bn = 0;
          Object.keys(counts).forEach(function (k) { if (counts[k] > bn) { best = k; bn = counts[k]; } });
          if (best && best !== detShown) { detShown = best; lastLang = best === "de" ? "de" : best === "tr" ? "tr" : lastLang; if (h.onLang) h.onLang(best); }
        }
        if (m.is_final) { if (t) finals = (finals + " " + t).trim(); interim = ""; } else interim = t;
        var all = (finals + " " + interim).trim();
        if (all && all !== shown) {
          shown = all; h.onText(all);
          clearTimeout(idleT); clearTimeout(silT);
          silT = setTimeout(done, 1400);   // konuşma durup 1,4 sn geçince gönder
        }
      };
      ws.onerror = function () { if (!opened) fail(new Error("bağlantı")); };
      ws.onclose = function (ev) { if (dead) return; if (!opened) fail(new Error("bağlantı " + ((ev && ev.code) || ""))); else done(); };
    }).catch(fail);
    return { stop: function () { if (!dead) cleanup(); } };
  }

  // Tarayıcı konuşma tanıması (yedek)
  function srListen(lang, h) {
    var SRc = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SRc) { setTimeout(function () { h.onError("Bu tarayıcı konuşma tanımayı desteklemiyor."); }, 0); return { stop: function () {} }; }
    var r = new SRc(), txt = "", ended = false;
    var sl = lang === "auto" ? lastLang : lang;   // tarayıcı dinlemesi dili kendi algılayamaz: son algılanan ya da Türkçe
    r.lang = sl === "de" ? "de-DE" : "tr-TR"; r.interimResults = true; r.continuous = false;
    r.onresult = function (ev) { txt = ""; for (var i = 0; i < ev.results.length; i++) txt += ev.results[i][0].transcript + " "; txt = txt.trim(); h.onText(txt); };
    r.onend = function () { if (!ended) { ended = true; h.onDone(txt); } };
    r.onerror = function (e) { if (e && (e.error === "not-allowed" || e.error === "service-not-allowed")) { ended = true; h.onError("Mikrofon izni verilmedi."); } };
    try { r.start(); } catch (e) { ended = true; h.onError("Dinleme başlatılamadı."); }
    return { stop: function () { ended = true; try { r.abort(); } catch (e) { /* yoksay */ } } };
  }

  function voiceLoop(keepErr) {
    if (!voice || busy) return;
    var lang = langEl.value;
    var useBrowser = sttEl.value === "browser" || dgBroken;
    setStatus(useBrowser ? (lang === "auto" ? "🎙 Dinliyorum (tarayıcı, Türkçe)… Almanca için 'Sadece Almanca' seç" : "🎙 Dinliyorum (tarayıcı)… konuş") :
      lang === "auto" ? "🎙 Dinliyorum… Türkçe ya da Almanca konuş" : "🎙 Dinliyorum… konuş");
    if (!keepErr) setErr("");
    var h = {
      onText: function (t) { inEl.value = t; autosize(); },
      onLang: function (code) { setStatus("🎙 Dinliyorum · algılanan dil: " + (LANG_NAME[code] || code)); },
      onDone: function (t) {
        lis = null;
        if (!voice) return;
        if (!t.trim()) { voiceOff("Ses duyulmadı, konuşma modu kapandı."); return; }
        inEl.value = t; autosize(); setStatus("Düşünüyor…");
        start();
      },
      onError: function (msg) { lis = null; voiceOff(msg); },
      onFallback: function (why) {
        lis = null;
        if (!voice) return;
        if (lang === "auto" && autoLevel < 2) {   // çok dilli mod açılmadı: bir alt seviyeyi dene (ipuçsuz multi, sonra sadece Türkçe)
          autoLevel++;
          if (autoLevel === 2) setErr("Otomatik dil algılama açılamadı (" + why + "), şimdilik sadece Türkçe dinleniyor.");
          voiceLoop(true);
          return;
        }
        dgBroken = true;
        setErr("Deepgram dinleme açılamadı (" + why + "), tarayıcı dinlemesine geçildi.");
        lis = srListen(lang, h);
      }
    };
    lis = useBrowser ? srListen(lang, h) : dgListen(lang, h);
  }
  function afterAnswer(am) {
    if (!voice) return;
    if (!am.text) { voiceOff(am.err || "Cevap gelmedi, konuşma modu kapandı."); return; }
    setStatus("🔊 Konuşuyor… (kapatmak için konuşma modu düğmesine dokun)");
    speak(null, am.text, function () { if (voice) voiceLoop(); }, function () { voiceOff("Ses çalınamadı, konuşma modu kapandı."); });
  }
  function voiceOn() {
    if (!navigator.mediaDevices) { setErr("Bu tarayıcı mikrofon kullanamıyor."); return; }
    voice = true; voiceEl.classList.add("on"); voiceEl.setAttribute("aria-pressed", "true");
    var S = window.__app && window.__app.stt;
    if (S) S.getAC();   // iOS: ses bağlamı tıklama anında açılsın
    unlockAudio();
    voiceLoop();
  }
  function voiceOff(msg) {
    voice = false; voiceEl.classList.remove("on"); voiceEl.setAttribute("aria-pressed", "false");
    if (lis) { try { lis.stop(); } catch (e) { /* yoksay */ } lis = null; }
    stopSpeak();
    if (busy && ctrl) ctrl.abort();
    setStatus(msg || "");
  }
  voiceEl.addEventListener("click", function () { if (voice) voiceOff(""); else voiceOn(); });
  sttEl.addEventListener("change", function () { savePref(); if (voice && lis) { try { lis.stop(); } catch (e) { /* yoksay */ } lis = null; voiceLoop(); } });
  langEl.addEventListener("change", function () { savePref(); if (voice && lis) { try { lis.stop(); } catch (e) { /* yoksay */ } lis = null; voiceLoop(); } });

  logEl.addEventListener("click", function (ev) {
    var b = ev.target.closest("button[data-act]");
    if (!b) return;
    var box = b.closest(".aimsg"), m = box && msgs[parseInt(box.dataset.i, 10)];
    if (!m) return;
    if (b.dataset.act === "spk") speak(b, m.text);
    else if (b.dataset.act === "copy") {
      var done = function () { b.classList.add("on"); setTimeout(function () { b.classList.remove("on"); }, 900); };
      try { navigator.clipboard.writeText(stripTags(m.text)).then(done, function () { setErr("Kopyalanamadı."); }); } catch (e) { setErr("Kopyalanamadı."); }
    }
  });

  document.addEventListener("tabchange", function (ev) {
    if (ev.detail !== "ai") { stopSpeak(); if (voice) voiceOff(""); }
  });

  load(); render(); updateHint(); autosize();
})();
