/* Kalıp sekmesi: 200 kalıbı 3 aşamalı günlük planla öğretir.
   Her gün: yeni kalıplar (20× sesli tekrar), dünkülerin pekiştirmesi (15×), önceki günün kilitlemesi (10× cümle içinde).
   Her tekrar mikrofonla doğrulanır. Türkçesi yalnızca ilk tekrarda görünür.
   index.html içindeki window.__app köprüsünü ve patterns.js içindeki window.PATTERNS verisini kullanır. */
(function () {
  var A = window.__app, P = window.PATTERNS;
  if (!A || !P || !P.length) return;
  var SR = A.SR, TTS = A.TTS;
  var $ = function (id) { return document.getElementById(id); };
  // Örnek cümleler (scenes.js) ve Türkçeleri (scenes_tr.js): kilitleme aşamasında kullanılır.
  if (!window.SCENES) { try { var sj = document.createElement("script"); sj.src = "/scenes.js"; sj.async = true; document.head.appendChild(sj); } catch (e) { /* yoksay */ } }
  if (!window.SCTR) { try { var st2 = document.createElement("script"); st2.src = "/scenes_tr.js"; st2.async = true; document.head.appendChild(st2); } catch (e) { /* yoksay */ } }
  function TRS(n) { var t = window.SCTR && window.SCTR[n]; return typeof t === "string" ? t : ""; }
  function SC(n) {
    var e = window.SCENES && window.SCENES[n];
    return Array.isArray(e) && typeof e[0] === "string" && typeof e[1] === "string" && Array.isArray(e[2]) && e[2].length ? e : null;
  }

  /* ---------- Plan: ilk iki gün 15'er, sonra 10'ar yeni kalıp ---------- */
  var KN = { "new": "Yeni kalıp", reinf: "Pekiştirme", lock: "Kilitleme" };
  var KREP = { "new": 20, reinf: 15, lock: 10 };
  var KDESC = {
    "new": "Her kalıbı dinle, sonra sen söyle. Her biri 20 kez. Ses ilk 2 tekrarda çalar, Türkçesi sadece ilk seferde görünür.",
    reinf: "Dünkü kalıplar, her biri 15 kez. Ses ilk 2 tekrarda çalar, Türkçesi sadece ilk seferde görünür.",
    lock: "Cümle önce kadın, sonra erkek sesiyle okunur, Türkçesi görünür. Sonra mikrofona 10 kez sen okursun."
  };
  var BATCH = [];
  (function () {
    var from = 0, b = 0;
    while (from < P.length) { var to = Math.min(P.length, from + (b < 2 ? 15 : 10)); BATCH.push({ from: from + 1, to: to }); from = to; b++; }
  })();
  var NB = BATCH.length, TD = NB + 2;      // her grup 3 gün sürer: tanışma, pekiştirme, kilitleme
  function bIds(b) { var r = [], B = BATCH[b - 1]; if (B) for (var n = B.from; n <= B.to; n++) r.push(n); return r; }
  function bRange(b) { var B = BATCH[b - 1]; return B ? B.from + "–" + B.to : ""; }
  function shuffle(a) { a = a.slice(); for (var i = a.length - 1; i > 0; i--) { var j = Math.floor(Math.random() * (i + 1)), t = a[i]; a[i] = a[j]; a[j] = t; } return a; }
  function makePlan(d) {
    var plan = [];
    if (d >= 1 && d <= NB) plan.push({ k: "new", b: d, ids: bIds(d), reps: KREP["new"] });
    if (d - 1 >= 1 && d - 1 <= NB) plan.push({ k: "reinf", b: d - 1, ids: shuffle(bIds(d - 1)), reps: KREP.reinf });
    if (d - 2 >= 1 && d - 2 <= NB) plan.push({ k: "lock", b: d - 2, ids: shuffle(bIds(d - 2)), reps: KREP.lock });
    return plan;
  }
  function dayLines(d) {
    var L = [];
    if (d >= 1 && d <= NB) L.push("Yeni: kalıp " + bRange(d) + " (" + KREP["new"] + "× sesli tekrar)");
    if (d - 1 >= 1 && d - 1 <= NB) L.push("Pekiştirme: kalıp " + bRange(d - 1) + " (" + KREP.reinf + "× tekrar)");
    if (d - 2 >= 1 && d - 2 <= NB) L.push("Kilitleme: kalıp " + bRange(d - 2) + " (" + KREP.lock + "× cümle içinde)");
    return L;
  }
  // Tahmini süre: mikrofon doğrulamalı tekrar yaklaşık 5 sn, cümle okuması yaklaşık 8 sn.
  function estMin(d) {
    var s = 0;
    makePlan(d).forEach(function (ph) { s += ph.k === "lock" ? ph.ids.length * (ph.reps * 8 + 14) : ph.ids.length * ph.reps * 5; });
    return Math.max(5, Math.round(s / 60 / 5) * 5);
  }

  var els = {
    day: $("kDay"), info: $("kInfo"), chips: $("kChips"), prog: $("kProg"), main: $("kMain"), sub: $("kSub"),
    fb: $("kFb"), gen: $("kGen"), err: $("kErr"), mic: $("kMic"), inp: $("kIn"), send: $("kSend"), btns: $("kBtns"),
    hands: $("kHands"), speak: $("kSpeak"), profSum: $("kProfSum"), profList: $("kProfList")
  };


  /* ---------- Görünüm (Kalıp sekmesine özel stil; index.html'e dokunmaz) ---------- */
  (function ui() {
    var css = [
      "body.k-on p.sub{display:none}",
      "#kalip .panel{padding:16px}",
      "#kalip .panel>h2{display:none}",
      "#kalip .tuhead{display:flex;align-items:center;gap:10px;margin:0 0 12px}",
      "#kalip .tuphase{font-size:.85rem;padding:5px 12px}",
      ".kbar{height:6px;border-radius:99px;background:var(--line);overflow:hidden;margin:0 0 14px}",
      ".kbar i{display:block;height:100%;width:0;background:linear-gradient(90deg,#ffcc33,#ffe08a);border-radius:99px;transition:width .35s ease}",
      "#kalip .kchips{flex-wrap:nowrap;overflow-x:auto;gap:6px;margin:0 0 14px;padding-bottom:2px;scrollbar-width:none}",
      "#kalip .kchips::-webkit-scrollbar{display:none}",
      "#kalip .kchip{flex:none;white-space:nowrap;padding:7px 12px}",
      "#kalip .kcard{background:linear-gradient(180deg,#273041,#222a37);border:1px solid #323d4d;border-radius:18px;padding:22px 20px;min-height:190px;gap:10px;justify-content:flex-start}",
      "#kalip .kprog{font-size:.72rem;letter-spacing:.07em;text-transform:uppercase;color:var(--accent);font-weight:700}",
      "#kalip .kmain{font-size:2rem;font-weight:700;line-height:1.2;letter-spacing:-.01em;margin-top:4px}",
      "#kalip .ksub{font-size:1.12rem;color:#aab4c3;padding-bottom:4px}",
      "#kalip #kFb{display:flex;flex-direction:column;gap:7px}",
      "#kalip .kfb{padding:9px 13px;border-radius:12px;font-size:1rem;line-height:1.4}",
      "#kalip .kfb.mute{padding:2px 2px;font-size:.92rem;color:var(--muted)}",
      "#kalip .kfb.good{background:rgba(111,217,140,.13);color:#8ee6a6}",
      "#kalip .kfb.bad{background:rgba(255,107,94,.13);color:#ff8d82}",
      "#kalip .kfb.info{background:rgba(255,204,51,.12);color:#ffd95e}",
      "#kalip .kgen{gap:6px;margin-top:2px}",
      "#kalip .kgen li{border:0;background:rgba(111,217,140,.1);border-radius:12px;padding:9px 12px 9px 34px;position:relative;font-size:.98rem}",
      "#kalip .kgen li::before{content:'\\2713';position:absolute;left:12px;top:9px;color:#6fd98c;font-weight:700}",
      "#kalip .kgen li small{margin-top:2px;font-size:.88rem}",
      "#kalip .compose{display:flex;align-items:center;gap:10px;margin-top:14px;background:#232b36;border:1px solid var(--line);border-radius:16px;padding:10px}",
      "#kalip .compose .ibtn.big{width:60px;height:60px;border:0;background:var(--accent);color:var(--accent-ink)}",
      "#kalip .compose .ibtn.big.on{background:var(--danger);color:#fff}",
      "#kalip .compose .ibtn.big svg{width:28px;height:28px;fill:currentColor}",
      "#kalip .compose input[type=text]{background:transparent;border:0;padding:8px 4px;font-size:1.02rem;outline:none}",
      "#kalip #kSend{padding:12px 16px;border-radius:12px}",
      "#kalip.k-idle .compose{display:none}",
      "#kalip .tubtns{display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-top:14px}",
      "#kalip .tubtns button.sec{min-height:50px;border-radius:14px;font-size:1rem;padding:10px 12px;background:#232b36}",
      "#kalip .tubtns button.sec.main{grid-column:1/-1;min-height:56px;font-size:1.1rem;background:var(--accent);color:var(--accent-ink)}",
      "#kalip .tubtns:has(button.sec:only-child){grid-template-columns:1fr}",
      "#kalip details.kopts{margin-top:16px;border-top:1px solid var(--line);padding-top:12px}",
      "#kalip details.kopts summary{cursor:pointer;color:var(--muted);font-size:.88rem;font-weight:600;padding:6px 0}",
      "#kalip details.kopts .tuopts{margin-top:8px;gap:12px}"
    ].join("\n");
    var st = document.createElement("style"); st.id = "kalipUi"; st.textContent = css; document.head.appendChild(st);
    var kal = $("kalip"), bar = document.createElement("div");
    bar.className = "kbar"; bar.innerHTML = "<i></i>";
    els.chips.parentNode.insertBefore(bar, els.chips);
    var opts = kal.querySelector(".tuopts");
    if (opts) { var d = document.createElement("details"); d.className = "kopts"; d.innerHTML = "<summary>Ayarlar</summary>"; opts.parentNode.insertBefore(d, opts); d.appendChild(opts); }
    var pe = $("kPer"); if (pe && pe.parentNode) pe.parentNode.style.display = "none";   // günlük kalıp sayısı artık plana bağlı
    window.__kalipUi = {
      bar: function (pct) { var i = bar.firstChild; if (i) i.style.width = Math.max(0, Math.min(100, pct)) + "%"; },
      idle: function (v) { kal.classList.toggle("k-idle", !!v); },
      tab: function (on) { document.body.classList.toggle("k-on", !!on); }
    };
  })();

  /* ---------- Kayıt (kalip.v2: eski kalip.v1 kaydına dokunulmaz) ---------- */
  function clamp(v, a, b) { v = Number(v); if (!isFinite(v)) return a; return Math.max(a, Math.min(b, Math.round(v))); }
  function cleanCur(c) {
    if (!c || typeof c !== "object" || !Array.isArray(c.plan) || !c.plan.length || c.plan.length > 3) return null;
    var plan = [], i;
    for (i = 0; i < c.plan.length; i++) {
      var x = c.plan[i];
      if (!x || !KREP[x.k]) return null;
      var ids = Array.isArray(x.ids) ? x.ids.filter(function (n) { return Number.isInteger(n) && n >= 1 && n <= P.length; }).slice(0, 40) : [];
      if (!ids.length) return null;
      plan.push({ k: x.k, b: clamp(x.b, 1, NB), ids: ids, reps: KREP[x.k] });
    }
    var ph = clamp(c.ph, 0, plan.length - 1);
    return { d: clamp(c.d, 1, TD), plan: plan, ph: ph, pi: clamp(c.pi, 0, plan[ph].ids.length), rep: clamp(c.rep, 0, 50), dn: clamp(c.dn, 0, 5000) };
  }
  function load() {
    var s = { day: 1, cur: null, opts: { hands: true, speak: true } };
    try {
      var j = JSON.parse(localStorage.getItem("kalip.v2") || "null");
      if (j) {
        if (Number.isInteger(j.day)) s.day = clamp(j.day, 1, TD + 1);
        s.cur = cleanCur(j.cur);
        if (j.opts) {
          if (typeof j.opts.hands === "boolean") s.opts.hands = j.opts.hands;
          if (typeof j.opts.speak === "boolean") s.opts.speak = j.opts.speak;
        }
      }
    } catch (e) { /* kayıt okunamazsa sıfırdan başla */ }
    return s;
  }
  var S = load(), cur = S.cur;
  function save() { S.cur = cur; try { localStorage.setItem("kalip.v2", JSON.stringify(S)); } catch (e) { /* yoksay */ } }
  function phTotal(ph) { return ph.ids.length * ph.reps; }
  function doneBefore(k) { var s = 0; for (var i = 0; i < k && i < cur.plan.length; i++) s += phTotal(cur.plan[i]); return s; }
  function dayPct() {
    if (!cur) return 0;
    var t = 0; cur.plan.forEach(function (ph) { t += phTotal(ph); });
    return t ? Math.max(0, Math.min(100, Math.round(cur.dn / t * 100))) : 0;
  }
  function batchCount(upTo) { var n = 0; for (var b = 1; b <= Math.min(NB, upTo); b++) n += BATCH[b - 1].to - BATCH[b - 1].from + 1; return n; }
  function introduced() { return batchCount(S.day - 1); }
  function lockedCount() { return batchCount(S.day - 3); }

  /* ---------- Eşleştirme ---------- */
  // Doğrulama BİREBİR eşleşmedir: büyük/küçük harf, noktalama ve semboller yok sayılır, harfler (ä ö ü dahil) ve kelimeler aynı olmalı.
  // ß = ss kabul edilir (konuşma tanıma ikisini de yazabilir). "..." olan kalıplarda yalnızca "..." yerine gelen serbest sözler fazla olabilir.
  function exact(s) {
    return String(s).normalize("NFC").toLowerCase().replace(/ß/g, "ss").replace(/[^\p{L}\p{N}\s]/gu, " ").split(/\s+/).filter(Boolean);
  }
  function evaluate(target, user) {
    var U = exact(user);
    if (!U.length) return { ok: false, rec: 0 };
    var parts = String(target).split("..."), segs = [], i, j, pos = 0;
    for (i = 0; i < parts.length; i++) { var t = exact(parts[i]); if (t.length) segs.push(t); }
    if (!segs.length) return { ok: false, rec: 0 };
    var free = parts.length > 1;                            // "..." var mı
    var headFree = free && !exact(parts[0]).length;          // "..." ile başlıyor
    var tailFree = free && !exact(parts[parts.length - 1]).length;   // "..." ile bitiyor
    function at(seg, p) { for (var k = 0; k < seg.length; k++) if (U[p + k] !== seg[k]) return false; return p + seg.length <= U.length; }
    for (i = 0; i < segs.length; i++) {
      var seg = segs[i], found = -1;
      if (i === 0 && !headFree) { if (at(seg, 0)) found = 0; }
      else for (j = pos; j + seg.length <= U.length; j++) if (at(seg, j)) { found = j; break; }
      if (found < 0) return { ok: false, rec: 0 };
      pos = found + seg.length;
    }
    if (!free || !tailFree) { if (pos !== U.length) return { ok: false, rec: 0 }; }
    return { ok: true, rec: 1 };
  }
  // wenn / falls: koşul anlamında birbirinin yerine geçebilen kalıplarda (1-7) ikisi de doğru sayılır.
  var WF = { 1: 1, 2: 1, 3: 1, 4: 1, 5: 1, 6: 1, 7: 1 };
  function swapWF(s) {
    return String(s).replace(/\b(wenn|falls)\b/i, function (m) {
      var o = m.toLowerCase() === "wenn" ? "falls" : "wenn";
      return m.charAt(0) === m.charAt(0).toUpperCase() ? o.charAt(0).toUpperCase() + o.slice(1) : o;
    });
  }
  function accept(p, text) {
    if (evaluate(p.de, text).ok) return true;
    return !!WF[p.n] && evaluate(swapWF(p.de), text).ok;
  }
  // Kilitleme: tam örnek cümle birebir söylenmeli.
  function acceptSent(p, sc, text) {
    var a = exact(text).join(" ");
    if (a === exact(sc[1]).join(" ")) return true;
    return !!WF[p.n] && a === exact(swapWF(sc[1])).join(" ");
  }
  function pat(id) { return P[id - 1]; }

  /* ---------- Ses: okuma ---------- */
  // Kalıpların kayıtlı sesleri: AUDIO_BASE + 001.mp3 ... 200.mp3. Kayıt yoksa ya da çalmazsa telefonun sesi okur.
  var REPO = "https://raw.githubusercontent.com/yahso46/kalip-sesleri/99ba788fc5a865cf6380f73b7b2ec074fdf23f2f/";
  var AUDIO_BASE = typeof window.KALIP_AUDIO === "string" ? window.KALIP_AUDIO : REPO + "audio/";        // kadın sesi
  var AUDIO_BASE_M = typeof window.KALIP_AUDIO_M === "string" ? window.KALIP_AUDIO_M : REPO + "audio-m/";  // erkek sesi
  var CLIP = {};
  P.forEach(function (p) { CLIP[p.de] = p.n; });
  var sayId = 0, clipEl = null;
  function stopClip() { var c = clipEl; clipEl = null; if (c) { c.onended = null; c.onerror = null; try { c.pause(); } catch (e) { /* yoksay */ } } }
  function stopAudio() { sayId++; stopClip(); A.ttsCancel(); }
  function ttsText(de) { return de.replace(/\.\.\./g, " ").replace(/\s+,/g, ",").replace(/\s+/g, " ").trim(); }
  // Telefonun Almanca seslerinden kadın/erkek seç; ayırt edilemezse perdeyi değiştirir.
  function voiceFor(u, vo) {
    var vs = [];
    try { vs = (TTS.getVoices ? TTS.getVoices() : []).filter(function (v) { return /^de/i.test(v.lang || ""); }); } catch (e) { /* yoksay */ }
    var fem = /female|frau|woman|katja|anna|petra|marlene|vicki|hedda|amala|seraphina|elke|sabine/i;
    var mal = /\bmale\b|\bmann\b|hans|markus|stefan|conrad|killian|florian|jonas|bernd|michael|klaus/i;
    var f = vs.filter(function (v) { return fem.test(v.name || ""); })[0], m = vs.filter(function (v) { return mal.test(v.name || ""); })[0];
    if (!f || !m || f === m) { f = vs[0]; m = vs[1]; }
    var v = vo === "f" ? f : m;
    if (v) u.voice = v;
    if (!v || !f || !m || f === m) u.pitch = vo === "f" ? 1.2 : 0.8;
  }
  // voice: "m" erkek, "f" kadın. Verilmezse kalıp numarasına göre sırayla değişir (tek: erkek, çift: kadın).
  function say(de, done, voice) {
    var id = ++sayId, num = CLIP[de];
    var vo = voice || ((num || 0) % 2 ? "m" : "f");
    var base = vo === "m" ? AUDIO_BASE_M : AUDIO_BASE;
    var useClip = !!(base && num);
    if (!S.opts.speak || (!TTS && !useClip && !A.dgSay)) { if (done) setTimeout(function () { if (id === sayId) done(); }, 250); return; }
    stopClip(); A.ttsCancel();
    var fired = false, guard, text = ttsText(de);
    function go() { if (fired) return; fired = true; clearTimeout(guard); if (id === sayId && done) done(); }
    function viaBrowser() {
      if (id !== sayId || fired) return;
      if (!TTS) { go(); return; }
      clearTimeout(guard);
      guard = setTimeout(go, Math.max(3000, text.length * 130 + 2500));   // bazı telefonlarda onend gelmez
      var u = new SpeechSynthesisUtterance(text);
      u.lang = "de-DE"; u.rate = 0.9;
      if (!num && voice) voiceFor(u, voice);   // cümle okuması: kadın / erkek sesi
      u.onend = go;
      u.onerror = function (ev) {
        var er = ev && ev.error;
        if (id === sayId && (er === "language-unavailable" || er === "voice-unavailable")) A.err("Bu telefonda Almanca ses yok. Telefon ayarlarından metin okuma (TTS) diline Almanca ekle.");
        go();
      };
      try { TTS.speak(u); } catch (e) { go(); }
    }
    // Kayıtlı ses yoksa önce Deepgram/Google sesi, o da olmazsa telefonun sesi.
    function viaTts() {
      if (id !== sayId || fired) return;
      stopClip();
      if (!A.dgSay) { viaBrowser(); return; }
      clearTimeout(guard);
      guard = setTimeout(function () { if (!fired && id === sayId) viaBrowser(); }, 8000);   // 8 sn'de çalmadıysa telefon sesi
      A.dgSay(text, vo, function () { go(); }, function () { clearTimeout(guard); viaBrowser(); }, function () { return id !== sayId || fired; });
    }
    if (!useClip) { viaTts(); return; }
    var au;
    guard = setTimeout(viaTts, 5000);          // kayıt 5 sn içinde bitmediyse telefonun sesine geç
    try {
      au = new Audio(base + ("00" + num).slice(-3) + ".mp3");
      clipEl = au;
      au.onended = go;
      au.onerror = function () { if (clipEl === au) clipEl = null; viaTts(); };
      var pr = au.play();
      if (pr && pr.catch) pr.catch(function () { if (clipEl === au) clipEl = null; viaTts(); });
    } catch (e) { viaTts(); }
  }

  /* ---------- Ses: dinleme ---------- */
  var M = { r: null, on: false, timer: null, acc: "", heard: false, cb: null, ms: 1500, failed: false, bt: 0, chk: null };
  var CHK = null;     // o anki beklenen cevabı kontrol eden işlev: doğru söylenir söylenmez beklemeden doğrular
  var busy = false, tok = 0, running = false, paused = false, H = null, itm = {};

  function micUi() { els.mic.classList.toggle("on", M.on); }
  function micStop() {
    clearTimeout(M.timer); M.timer = null; M.bt++;
    var r = M.r; M.r = null; M.on = false; M.cb = null;
    micUi();
    if (r) { try { r.abort(); } catch (e) { /* yoksay */ } }
  }
  function micFinish() {
    if (!M.on) return;
    clearTimeout(M.timer);
    var cb = M.cb, text = els.inp.value.trim(), none = !M.heard;
    micStop();
    if (cb) cb(text, none);
  }
  function micRun() {
    var r, got = "";
    try { r = new SR(); } catch (e) { micStop(); els.err.textContent = "Mikrofon başlatılamadı."; return; }
    M.r = r;
    r.lang = "de-DE"; r.continuous = true; r.interimResults = true;
    r.onresult = function (ev) {
      if (r !== M.r) return;
      var t = "";
      for (var i = 0; i < ev.results.length; i++) t += ev.results[i][0].transcript + " ";
      got = A.collapseRepeats(t.split(/\s+/).filter(Boolean)).join(" ");
      els.inp.value = (M.acc + " " + got).trim();
      M.heard = true;
      clearTimeout(M.timer);
      if (M.chk) { var ok = false; try { ok = M.chk(els.inp.value); } catch (e) { /* yoksay */ } if (ok) { micFinish(); return; } }   // doğru söylendi: sessizlik beklemeden doğrula
      M.timer = setTimeout(micFinish, M.ms);     // yazı bu kadar süre değişmezse cevabı gönder
    };
    r.onerror = function (ev) {
      if (r !== M.r) return;
      if (ev.error === "no-speech" || ev.error === "aborted") return;
      M.failed = true;
      if (ev.error === "not-allowed" || ev.error === "service-not-allowed") els.err.textContent = "Mikrofon izni verilmedi. Adres çubuğundan izin ver.";
      else if (ev.error === "audio-capture") els.err.textContent = "Mikrofon bulunamadı.";
      else if (ev.error === "network") els.err.textContent = "Konuşma tanıma için internet gerekli.";
      else els.err.textContent = "Konuşma tanıma hatası (" + ev.error + ").";
    };
    r.onend = function () {
      if (r !== M.r) return;
      M.acc = (M.acc + " " + got).trim(); got = "";
      if (M.failed) { micStop(); return; }
      if (M.heard) { try { micRun(); return; } catch (e) { /* aşağıda bitir */ } }   // Chrome kendiliğinden kapattı: dinlemeye devam
      micFinish();
    };
    try { r.start(); } catch (e) { micStop(); els.err.textContent = "Mikrofon başlatılamadı."; }
  }
  // Mikrofon açılmadan önce kısa bip: bip bitince dinleme başlar, ekrana bakmak gerekmez.
  var AC = null;
  function beep(done) {
    var fin = false;
    function end() { if (fin) return; fin = true; if (done) done(); }
    if (!S.opts.speak) { end(); return; }
    try {
      var Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) { end(); return; }
      if (!AC) AC = new Ctx();
      if (AC.state === "suspended") AC.resume();
      var o = AC.createOscillator(), g = AC.createGain(), t0 = AC.currentTime;
      o.type = "sine"; o.frequency.value = 880;
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.exponentialRampToValueAtTime(0.35, t0 + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.15);
      o.connect(g); g.connect(AC.destination);
      o.start(t0); o.stop(t0 + 0.16);
      setTimeout(end, 190);
    } catch (e) { end(); }
  }
  function micStart(ms, cb) {
    micStop();
    if (A.tab() !== "kalip" || busy || !running) return;
    stopAudio();
    M.on = true; M.cb = cb; M.chk = CHK; M.ms = ms; M.acc = ""; M.heard = false; M.failed = false;
    els.inp.value = ""; els.err.textContent = "";
    micUi();
    var bt = ++M.bt;
    beep(function () { if (bt === M.bt && M.on) micRun(); });     // bip bitince mikrofon açılır
  }
  function curMs() { return cur && cur.plan && cur.plan[cur.ph] && cur.plan[cur.ph].k === "lock" ? 1000 : 1500; }

  /* ---------- Ekran yardımcıları ---------- */
  function later(fn, ms) {
    var t = tok;
    setTimeout(function () { if (t === tok && A.tab() === "kalip") fn(); }, ms);
  }
  function fb(arr) {
    els.fb.textContent = "";
    (Array.isArray(arr) ? arr : []).forEach(function (f) {
      var d = document.createElement("div"); d.className = "kfb " + (f.c || ""); d.textContent = f.t; els.fb.appendChild(d);
    });
  }
  function fb1(t, c) { fb([{ t: t, c: c }]); }
  function setGen(list) {   // eski görünümden kalma, şimdilik boş liste
    els.gen.textContent = "";
    list.forEach(function (x) {
      var li = document.createElement("li"); li.textContent = x.de;
      if (x.tr) { var sm = document.createElement("small"); sm.textContent = x.tr; li.appendChild(sm); }
      els.gen.appendChild(li);
    });
  }
  function view(o) {
    els.prog.textContent = o.prog || ""; els.main.textContent = o.main || ""; els.sub.textContent = o.sub || "";
    fb(o.fb || []); setGen(o.gen || []);
    var U = window.__kalipUi;
    if (U) {
      var pct = /^✓/.test(o.main || "") && cur && cur.ph >= cur.plan.length - 1 ? 100 : dayPct();
      U.bar(pct); U.idle(!running);
    }
  }
  function btns(list) {
    els.btns.textContent = "";
    list.forEach(function (b) {
      var e = document.createElement("button"); e.type = "button"; e.className = "sec" + (b.main ? " main" : ""); e.textContent = b.t;
      e.addEventListener("click", b.fn); els.btns.appendChild(e);
    });
  }
  function header() {
    els.day.textContent = S.day > TD ? "Bitti" : "Gün " + S.day + " / " + TD;
    els.info.textContent = "Tanışılan " + introduced() + " · Kilitli " + lockedCount() + " / " + P.length;
    els.hands.checked = !!S.opts.hands; els.speak.checked = !!S.opts.speak;
  }
  function chips() {
    els.chips.textContent = "";
    if (!cur) return;
    cur.plan.forEach(function (ph, k) {
      var b = document.createElement("button"); b.type = "button";
      b.className = "kchip" + (k === cur.ph ? " on" : "") + (k < cur.ph ? " dn" : "");
      b.textContent = (k + 1) + ". " + KN[ph.k];
      b.addEventListener("click", function () { goPhase(k); });
      els.chips.appendChild(b);
    });
    var on = els.chips.querySelector(".on");
    if (on) els.chips.scrollLeft = Math.max(0, on.offsetLeft - els.chips.offsetLeft - 24);
  }
  function stopAll() { tok++; busy = false; micStop(); stopAudio(); }

  /* ---------- Gün ve aşama akışı ---------- */
  function home() {
    stopAll(); running = false; H = null; cur = null; save(); header(); chips();
    if (S.day > TD) {
      view({ prog: "Tamamlandı", main: "200 kalıbın hepsi kilitlendi", sub: "Tebrikler. Baştan başlamak istersen ayarlardan ilerlemeyi silebilirsin." });
      btns([]);
    } else {
      view({
        prog: "Bugünün programı · yaklaşık " + estMin(S.day) + " dk", main: "Gün " + S.day,
        sub: "Her tekrarı mikrofon dinler. Türkçesi yalnızca ilk tekrarda görünür.",
        fb: dayLines(S.day).map(function (t) { return { t: t, c: "info" }; })
      });
      btns([{ t: "Günü başlat ▶", main: true, fn: startDay }]);
    }
    profile();
  }
  function startDay() {
    if (S.day > TD) { home(); return; }
    cur = { d: S.day, plan: makePlan(S.day), ph: 0, pi: 0, rep: 0, dn: 0 };
    goPhase(0);
  }
  function goPhase(k) {
    if (!cur) return;
    stopAll(); running = false; paused = false; H = null;
    cur.ph = k; cur.pi = 0; cur.rep = 0; cur.dn = doneBefore(k);
    save(); intro();
  }
  function curPh() { return cur.plan[cur.ph]; }
  function intro() {
    header(); chips();
    var ph = curPh(), n = ph.ids.length, resumed = cur.pi > 0 || cur.rep > 0;
    view({
      prog: "Aşama " + (cur.ph + 1) + "/" + cur.plan.length + " · kalıp " + bRange(ph.b) + " · " + n + " kalıp × " + ph.reps,
      main: KN[ph.k], sub: KDESC[ph.k],
      fb: resumed ? [{ t: "Kaldığın yer: kalıp " + (cur.pi + 1) + "/" + n + ", tekrar " + (cur.rep + 1) + "/" + ph.reps, c: "mute" }] : []
    });
    btns([{ t: resumed ? "Devam et ▶" : "Başla ▶", main: true, fn: begin }]);
  }
  function begin() { running = true; paused = false; runItem(); }

  function runItem() {
    if (!running) return;
    tok++; busy = false; micStop(); stopAudio(); H = null; CHK = null; itm = { tries: 0 };
    els.err.textContent = ""; els.inp.value = "";
    var ph = curPh();
    if (cur.pi >= ph.ids.length) return phaseDone();
    var id = ph.ids[cur.pi], p = pat(id);
    if (ph.k === "lock") sLock(id, p, ph); else sRep(id, p, ph);
  }
  // Bir tekrar sayıldı (doğru söylendi ya da 3 denemeden sonra geçildi).
  function counted(ph) {
    cur.rep++; cur.dn++;
    if (cur.rep >= ph.reps) { cur.pi++; cur.rep = 0; }
    save();
  }
  function skipItem(ph) { cur.dn += ph.reps - cur.rep; cur.pi++; cur.rep = 0; save(); runItem(); }

  function phaseDone() {
    running = false; stopAll(); H = null;
    var ph = curPh(), last = cur.ph >= cur.plan.length - 1;
    cur.pi = ph.ids.length; cur.rep = 0; cur.dn = doneBefore(cur.ph + 1);
    view({ prog: "Aşama " + (cur.ph + 1) + "/" + cur.plan.length, main: "✓ " + KN[ph.k] + " tamam", sub: last ? "Bugünün çalışması bitti." : "Sıradaki: " + KN[cur.plan[cur.ph + 1].k] });
    if (last) btns([{ t: "Günü bitir ✓", main: true, fn: finishDay }]);
    else btns([{ t: "Sonraki aşama ▶", main: true, fn: function () { goPhase(cur.ph + 1); begin(); } }]);
    save(); chips();
  }
  function finishDay() {
    var d = cur.d;
    S.day = Math.max(S.day, d + 1);
    stopAll(); running = false; cur = null; save();
    header(); chips();
    var more = S.day <= TD;
    view({
      prog: "Gün tamam", main: "✓ Gün " + d + " bitti",
      sub: more ? "Tablo günlük çalışma için tasarlandı: sonraki günü yarın başlatmak en iyisi." : "200 kalıbın hepsi bitti!"
    });
    btns([{ t: more ? "Gün " + S.day + "'i başlat ▶" : "Başa dön", main: true, fn: more ? startDay : home }]);
    profile();
  }

  /* ---------- Yeni kalıp ve pekiştirme: dinle, söyle, tekrar ---------- */
  function sRep(id, p, ph) {
    var r = cur.rep;
    view({
      prog: KN[ph.k] + " · kalıp " + (cur.pi + 1) + "/" + ph.ids.length + " · tekrar " + (r + 1) + "/" + ph.reps,
      main: p.de, sub: r === 0 ? p.tr : "", fb: []     // Türkçesi yalnızca ilk tekrarda
    });
    btns([
      { t: "Tekrar dinle", fn: function () { if (!busy) { micStop(); tok++; hear("Dinle…"); } } },
      { t: "Bu kalıbı geç", fn: function () { skipItem(ph); } }
    ]);
    function hear(label, silent) {
      var t = tok;
      function go() {
        if (t !== tok) return;
        fb1("Şimdi sen söyle…", "info");
        if (S.opts.hands) later(function () { micStart(1500, H); }, 100);
      }
      if (silent) { go(); return; }     // ilk 2 tekrardan sonra ses yok, sadece sen söylersin
      fb1(label, "mute");
      say(p.de, go, r % 2 === 0 ? "m" : "f");     // sırayla erkek ve kadın sesi
    }
    CHK = function (t) { return accept(p, t); };
    H = function (text, none) {
      if (busy) return;
      if (!text) { fb1(none ? "Ses duyulmadı. Mikrofona dokunup tekrar dene." : "Bir şey söyle.", "bad"); return; }
      if (accept(p, text)) { fb1("✓ " + (r + 1) + "/" + ph.reps, "good"); counted(ph); later(runItem, 250); return; }
      itm.tries++;
      if (itm.tries >= 3) { fb1("Duyduğum: “" + text + "”. Olsun, sayıyorum.", "mute"); counted(ph); later(runItem, 900); return; }
      fb1("Duyduğum: “" + text + "”. Tam değil, bir daha dinle.", "bad");
      later(function () { hear("Tekrar dinle…"); }, 900);
    };
    hear("Dinle…", r >= 2);
  }

  /* ---------- Kilitleme: cümle kadın ve erkek sesiyle, sonra 10 kez mikrofona ---------- */
  function sLock(id, p, ph) {
    var sc = SC(p.n);
    if (!sc) { sRep(id, p, ph); return; }
    var tr = TRS(p.n) || p.tr, R = ph.reps;
    function pr() { return KN.lock + " · kalıp " + (cur.pi + 1) + "/" + ph.ids.length + " · okuma " + Math.min(cur.rep + 1, R) + "/" + R; }
    function cnt() { return { t: (cur.rep + 1) + " / " + R, c: "info" }; }
    function listen() {
      var t = tok;
      view({ prog: pr(), main: sc[1], sub: tr, fb: [{ t: "Dinle: kadın sesi…", c: "mute" }] });
      say(sc[1], function () {
        if (t !== tok) return;
        view({ prog: pr(), main: sc[1], sub: tr, fb: [{ t: "Dinle: erkek sesi…", c: "mute" }] });
        say(sc[1], function () { if (t !== tok) return; later(function () { read(); }, 500); }, "m");
      }, "f");
    }
    function read(extra) {
      view({ prog: pr(), main: sc[1], sub: "", fb: [cnt()].concat(extra || []) });     // okurken Türkçesi gizli
      if (S.opts.hands) later(function () { micStart(1000, H); }, 100);
    }
    btns([
      { t: "Cümleyi tekrar dinle", fn: function () { if (!busy) { micStop(); tok++; listen(); } } },
      { t: "Bu kalıbı geç", fn: function () { skipItem(ph); } }
    ]);
    CHK = function (t) { return acceptSent(p, sc, t); };
    H = function (text, none) {
      if (busy) return;
      if (!text) { fb([cnt(), { t: none ? "Ses duyulmadı. Mikrofona dokunup tekrar dene." : "Bir şey söyle.", c: "bad" }]); return; }
      if (acceptSent(p, sc, text)) { var n = cur.rep + 1; counted(ph); fb1("✓ " + n + " / " + R, "good"); later(runItem, 250); return; }
      itm.tries++;
      if (itm.tries >= 3) { counted(ph); fb1("Duyduğum: “" + text + "”. Olsun, sayıyorum.", "mute"); later(runItem, 900); return; }
      var msg = [{ t: "Duyduğum: “" + text + "”. Cümlenin tamamını söyle.", c: "bad" }];
      later(function () { read(msg); }, 700);
    };
    if (cur.rep === 0) listen(); else read();
  }

  /* ---------- İlerleme paneli ---------- */
  function profile() {
    els.profSum.textContent = "İlerlemem (kilitli " + lockedCount() + "/" + P.length + ")";
    els.profList.textContent = "";
    function li(t) { var l = document.createElement("li"); l.textContent = t; els.profList.appendChild(l); }
    li("Tanışılan " + introduced() + " · Kilitli " + lockedCount() + " / " + P.length);
    if (S.day <= TD) { li("Gün " + S.day + " programı:"); dayLines(S.day).forEach(li); }
    if (S.day + 1 <= TD) { li("Gün " + (S.day + 1) + " programı:"); dayLines(S.day + 1).forEach(li); }
  }

  /* ---------- Giriş / olaylar ---------- */
  function submitTyped() {
    var text = els.inp.value.trim();
    if (!text || !H || busy || !running) return;
    micStop();
    H(text, false);
  }
  els.send.addEventListener("click", submitTyped);
  els.inp.addEventListener("keydown", function (ev) { if (ev.key === "Enter" || ev.keyCode === 13) { ev.preventDefault(); submitTyped(); } });
  els.mic.addEventListener("click", function () {
    if (M.on) { micFinish(); return; }
    if (H && running && !busy) micStart(curMs(), H);
  });
  els.hands.addEventListener("change", function () { S.opts.hands = els.hands.checked; save(); });
  els.speak.addEventListener("change", function () { S.opts.speak = els.speak.checked; save(); });
  $("kReset").addEventListener("click", function () {
    if (!window.confirm("Kalıp ilerlemenin tamamı silinsin mi?")) return;
    stopAll(); running = false;
    S = { day: 1, cur: null, opts: S.opts }; cur = null; save(); home();
  });

  function enter() {
    stopAll(); running = false; H = null; header();
    if (!cur) { home(); return; }
    if (cur.pi >= curPh().ids.length) { phaseDone(); return; }
    intro(); profile();
  }
  A.onTab = function (name) {
    if (window.__kalipUi) window.__kalipUi.tab(name === "kalip");
    if (name === "kalip") enter();
    else { stopAll(); running = false; micUi(); }
  };
  header(); profile();
})();
