/* Yapay zeka sekmesi: genel sohbet, düşünme anahtarı, resim / PDF / metin dosyası eki, WaveNet ile sesli okuma.
   Sunucu: /api/ai (akışlı SSE). Ses: /api/speak (provider "google" = WaveNet). Ekler tarayıcıda hazırlanır. */
(function () {
  "use strict";
  var $ = function (id) { return document.getElementById(id); };
  var logEl = $("aiLog");
  if (!logEl) return;
  var inEl = $("aiIn"), sendEl = $("aiSend"), attEl = $("aiAttach"), fileEl = $("aiFile"), chipsEl = $("aiChips");
  var modelEl = $("aiModel"), thinkEl = $("aiThink"), newEl = $("aiNew"), errEl = $("aiErr"), hintEl = $("aiHint");

  var LS_LOG = "almanca.ai", LS_PREF = "almanca.aiPref";
  var LOG_MAX = 30;                  // saklanan en çok mesaj
  var ATT_BUDGET = 3900000;          // bir istekteki ekler toplamı (base64 karakter); sunucu sınırı 4,3 MB
  var TEXT_FILE_MAX = 24000;         // metin dosyası / PDF metni en çok karakter
  var msgs = [];                     // {role, text, shown, thought, atts:[{name,mime,data}], names:[], err}
  var pending = [];                  // sıradaki mesajın ekleri
  var busy = false, ctrl = null, audio = null, audioGen = 0, speakingEl = null;

  /* ---------- kayıt ---------- */
  function load() {
    try {
      var p = JSON.parse(localStorage.getItem(LS_PREF) || "{}");
      if (p.model === "deepseek" || p.model === "gemini") modelEl.value = p.model;
      thinkEl.checked = p.think === true;
    } catch (e) { /* yoksay */ }
    try {
      var a = JSON.parse(localStorage.getItem(LS_LOG) || "[]");
      if (Array.isArray(a)) msgs = a.filter(function (m) { return m && (m.role === "user" || m.role === "model") && typeof m.text === "string"; }).map(function (m) {
        return { role: m.role, text: m.text, shown: m.shown || m.text, thought: m.thought || "", atts: [], names: m.names || [] };
      }).slice(-LOG_MAX);
    } catch (e) { msgs = []; }
  }
  function savePref() { try { localStorage.setItem(LS_PREF, JSON.stringify({ model: modelEl.value, think: thinkEl.checked })); } catch (e) { /* yoksay */ } }
  function saveLog() {
    try {
      var keep = msgs.slice(-LOG_MAX).map(function (m) { return { role: m.role, text: m.text.slice(0, 20000), shown: (m.shown || "").slice(0, 4000), thought: "", names: m.names || [] }; });
      localStorage.setItem(LS_LOG, JSON.stringify(keep));
    } catch (e) { /* yoksay */ }
  }

  /* ---------- basit ve güvenli markdown ---------- */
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
        '<div class="aimd"></div>' +
        '<div class="aiact"><button type="button" class="spk" data-act="spk" aria-label="Sesli oku" title="Sesli oku">' + ICON_SPK + '</button><button type="button" class="spk" data-act="copy" aria-label="Kopyala" title="Kopyala">' + ICON_COPY + "</button></div>";
      fillAssistant(d, m);
    }
    return d;
  }
  function fillAssistant(d, m) {
    var md0 = d.querySelector(".aimd");
    md0.innerHTML = m.text ? md(m.text) : (m.err ? "" : '<span class="aiwait">Yazıyor…</span>');
    if (m.err) md0.innerHTML += '<p class="aierr">' + esc(m.err) + "</p>";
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
    hintEl.textContent = hasPdf && modelEl.value === "deepseek" ? "DeepSeek PDF'nin yazısını okur (taranmış PDF için Gemini seç)." : "";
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

  // Seçili modele göre ekleri hazırlar: { atts, prefix } ya da hata atar.
  function prepareAtts(model) {
    var atts = [], prefix = [], chain = Promise.resolve();
    pending.forEach(function (p) {
      chain = chain.then(function () {
        if (p.kind === "image") { atts.push({ name: p.name, mime: p.mime, data: p.data }); return; }
        if (p.kind === "text") { prefix.push("[Dosya: " + p.name + "]\n" + p.text); return; }
        // PDF
        if (model === "gemini") {
          if (p.file.size > 2900000) throw new Error("PDF Gemini için en çok yaklaşık 2,9 MB olabilir: " + p.name + ". Küçült ya da DeepSeek'i seç (yazısını okur).");
          return readB64(p.file).then(function (b64) { atts.push({ name: p.name, mime: "application/pdf", data: b64 }); });
        }
        return pdfText(p.file).then(function (t) {
          if (t.replace(/--- Sayfa \d+ ---/g, "").trim().length < 20) throw new Error("PDF'de okunabilir yazı yok (taranmış olabilir): " + p.name + ". Gemini'yi seç.");
          prefix.push("[PDF: " + p.name + "]\n" + t.slice(0, TEXT_FILE_MAX) + (t.length > TEXT_FILE_MAX ? "\n[…PDF uzun olduğu için kesildi]" : ""));
        }).catch(function (e) {
          if (e && /PDF/.test(String(e.message))) throw e;
          throw new Error("PDF okunamadı: " + p.name + ". Gemini'yi seç.");
        });
      });
    });
    return chain.then(function () { return { atts: atts, prefix: prefix }; });
  }

  /* ---------- gönderme ---------- */
  function payload(model) {
    var budget = ATT_BUDGET, rev = [];
    for (var i = msgs.length - 1; i >= 0; i--) {   // en yeni mesajlardan başla, bütçe bitince eski ekleri bırak
      var m = msgs[i], atts = [], dropped = false;
      (m.atts || []).forEach(function (a) { if (a.data.length <= budget) { budget -= a.data.length; atts.push({ mime: a.mime, data: a.data }); } else dropped = true; });
      var text = m.text + (dropped ? "\n[Not: eski ekler boyut sınırı yüzünden gönderilmedi]" : "");
      if (m.role === "model" && (!m.text || m.err && !m.text)) continue;   // boş/hatalı cevapları geçmişe katma
      rev.push({ role: m.role, text: text, atts: atts });
    }
    return { model: model, think: thinkEl.checked, messages: rev.reverse() };
  }
  var ERR = {
    quota: "Kota doldu (ücretsiz limit). Biraz sonra dene ya da diğer modeli seç.",
    no_key: "Bu model için sunucuda anahtar tanımlı değil.",
    too_big: "Ekler çok büyük. Daha küçük ya da daha az dosya ekle.",
    timeout_or_network: "Cevap zamanında gelmedi. Tekrar dene.",
    pdf_not_supported: "Bu model PDF'yi doğrudan okuyamıyor.",
    upstream_failed: "Servis hata verdi. Tekrar dene ya da diğer modeli seç."
  };

  function start() {
    if (busy) { if (ctrl) ctrl.abort(); return; }
    var typed = inEl.value.trim();
    if (!typed && !pending.length) return;
    setErr(""); stopSpeak();
    var model = modelEl.value;
    sendEl.disabled = true;
    prepareAtts(model).then(function (r) {
      var shown = typed, names = pending.map(function (p) { return p.name; });
      var full = (r.prefix.length ? r.prefix.join("\n\n") + "\n\n" : "") + (typed || (r.atts.length || r.prefix.length ? "Bu ekleri incele ve özetle." : ""));
      msgs.push({ role: "user", text: full, shown: shown, atts: r.atts, names: names });
      var am = { role: "model", text: "", thought: "", atts: [], names: [] };
      msgs.push(am);
      inEl.value = ""; autosize(); pending = []; renderChips(); updateHint();
      busy = true; setBusyUi(true);
      render();
      stream(payload(model), am);   // payload boş model mesajını zaten atlar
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
  modelEl.addEventListener("change", function () { savePref(); updateHint(); });
  thinkEl.addEventListener("change", savePref);
  newEl.addEventListener("click", function () {
    if (busy && ctrl) ctrl.abort();
    stopSpeak(); msgs = []; pending = []; renderChips(); updateHint(); setErr(""); saveLog(); render();
  });

  /* ---------- sesli okuma (WaveNet) ---------- */
  function stripForSpeech(t) {
    return String(t).replace(/```[\s\S]*?```/g, " ").replace(/`([^`]*)`/g, "$1").replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
      .replace(/https?:\/\/\S+/g, " ").replace(/[*_#>~|]/g, "").replace(/^\s*[-•]\s+/gm, "").replace(/\s+/g, " ").trim();
  }
  function guessLang(t) {
    var tr = (t.match(/[ğüşöçıİĞÜŞÖÇ]/g) || []).length + 2 * (t.match(/\b(ve|bir|bu|için|ile|ama|çok|daha|olarak|gibi)\b/gi) || []).length;
    var de = (t.match(/[äöüßÄÖÜ]/g) || []).length + 2 * (t.match(/\b(und|der|die|das|nicht|ist|ein|eine|mit|für|auch)\b/gi) || []).length;
    return de > tr ? "de" : "tr";
  }
  function chunks(t) {
    var out = [], cur = "";
    t.split(/(?<=[.!?…])\s+/).forEach(function (s) {
      if (s.length > 420) { s.match(/.{1,400}(\s|$)/g).forEach(function (x) { if (cur) { out.push(cur); cur = ""; } out.push(x.trim()); }); return; }
      if ((cur + " " + s).length > 420) { out.push(cur); cur = s; } else cur = cur ? cur + " " + s : s;
    });
    if (cur) out.push(cur);
    return out.filter(Boolean).slice(0, 8);   // en çok 8 parça (yaklaşık 3000 karakter)
  }
  function stopSpeak() {
    audioGen++;
    if (audio) { try { audio.pause(); } catch (e) { /* yoksay */ } audio.onended = null; audio.onerror = null; }
    if (speakingEl) { speakingEl.classList.remove("on"); speakingEl = null; }
  }
  var SILENT = "data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEARKwAAIhYAQACABAAZGF0YQAAAAA=";
  function speak(btn, text) {
    if (speakingEl === btn) { stopSpeak(); return; }
    stopSpeak();
    var clean = stripForSpeech(text);
    if (!clean) return;
    var lang = guessLang(clean), parts = chunks(clean), gen = ++audioGen;
    speakingEl = btn; btn.classList.add("on");
    audio = audio || new Audio();
    try { audio.src = SILENT; audio.play().catch(function () { /* yoksay */ }); } catch (e) { /* iOS: tıklama anında sesi aç */ }
    var voice = lang === "tr" ? "tr-TR-Wavenet-A" : "de-DE-Wavenet-F";
    var fetchPart = function (s) {
      return fetch("/api/speak", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text: s, lang: lang, provider: "google", voice: voice }) })
        .then(function (r) { if (!r.ok) throw new Error("http_" + r.status); return r.blob(); });
    };
    var i = 0, next = fetchPart(parts[0]);
    var play = function () {
      if (gen !== audioGen) return;
      next.then(function (blob) {
        if (gen !== audioGen) return;
        var url = URL.createObjectURL(blob);
        next = i + 1 < parts.length ? fetchPart(parts[i + 1]) : null;   // bir sonrakini önceden hazırla
        audio.onended = function () { try { URL.revokeObjectURL(url); } catch (e) { /* yoksay */ } i++; if (next) play(); else stopSpeak(); };
        audio.onerror = function () { try { URL.revokeObjectURL(url); } catch (e) { /* yoksay */ } stopSpeak(); setErr("Ses çalınamadı."); };
        audio.src = url;
        audio.play().catch(function () { stopSpeak(); setErr("Ses çalınamadı."); });
      }).catch(function (e) { if (gen === audioGen) { stopSpeak(); setErr("Ses servisi hata verdi (" + ((e && e.message) || "hata") + ")."); } });
    };
    play();
  }

  logEl.addEventListener("click", function (ev) {
    var b = ev.target.closest("button[data-act]");
    if (!b) return;
    var box = b.closest(".aimsg"), m = box && msgs[parseInt(box.dataset.i, 10)];
    if (!m) return;
    if (b.dataset.act === "spk") speak(b, m.text);
    else if (b.dataset.act === "copy") {
      var done = function () { b.classList.add("on"); setTimeout(function () { b.classList.remove("on"); }, 900); };
      try { navigator.clipboard.writeText(m.text).then(done, function () { setErr("Kopyalanamadı."); }); } catch (e) { setErr("Kopyalanamadı."); }
    }
  });

  document.addEventListener("tabchange", function (ev) {
    if (ev.detail !== "ai") stopSpeak();
  });

  load(); render(); updateHint(); autosize();
})();
