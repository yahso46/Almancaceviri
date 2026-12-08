/* Şifre kapısı: şifre doğrulanmadan sayfa görünmez ve sunucu fonksiyonları çalışmaz.
   Şifre bu dosyada ya da sayfada yoktur; yalnızca sunucuda (APP_PASSWORD) durur.
   Tarayıcı, doğru şifreden sonra sunucunun verdiği anahtarı (token) saklar. */
(function () {
  var KEY = "almanca.token";
  var realFetch = window.fetch.bind(window);
  function tok() { try { return localStorage.getItem(KEY) || ""; } catch (e) { return ""; } }
  function setTok(t) { try { if (t) localStorage.setItem(KEY, t); else localStorage.removeItem(KEY); } catch (e) { /* yoksay */ } }

  var ov = null, inp = null, msg = null, btn = null;
  function build() {
    if (ov) return;
    ov = document.createElement("div");
    ov.id = "gate";
    ov.style.cssText = "position:fixed;inset:0;z-index:2147483647;background:#14181f;color:#e8ecf2;display:flex;align-items:center;justify-content:center;padding:24px;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif";
    var box = document.createElement("form");
    box.style.cssText = "width:100%;max-width:340px;display:flex;flex-direction:column;gap:12px";
    var h = document.createElement("div");
    h.textContent = "Almanca Dinleyici";
    h.style.cssText = "font-size:1.5rem;font-weight:700;margin-bottom:4px";
    var p = document.createElement("div");
    p.textContent = "Devam etmek için şifreyi gir.";
    p.style.cssText = "color:#aab4c3;font-size:1rem";
    inp = document.createElement("input");
    inp.type = "password"; inp.autocomplete = "current-password"; inp.placeholder = "Şifre";
    inp.style.cssText = "padding:14px;border-radius:12px;border:1px solid #323d4d;background:#232b36;color:#e8ecf2;font-size:1.05rem;outline:none";
    btn = document.createElement("button");
    btn.type = "submit"; btn.textContent = "Giriş";
    btn.style.cssText = "padding:14px;border-radius:12px;border:0;background:#ffcc33;color:#1a1a1a;font-size:1.05rem;font-weight:700";
    msg = document.createElement("div");
    msg.style.cssText = "min-height:1.3em;color:#ff8d82;font-size:.95rem";
    box.appendChild(h); box.appendChild(p); box.appendChild(inp); box.appendChild(btn); box.appendChild(msg);
    ov.appendChild(box);
    box.addEventListener("submit", function (ev) { ev.preventDefault(); submit(); });
    document.documentElement.appendChild(ov);
  }
  function show(text) {
    build();
    ov.style.display = "flex";
    msg.textContent = text || "";
    try { inp.value = ""; inp.focus(); } catch (e) { /* yoksay */ }
  }
  function hide() { if (ov) ov.style.display = "none"; }

  function submit() {
    var pw = inp.value;
    if (!pw) { msg.textContent = "Şifreyi yaz."; return; }
    btn.disabled = true; msg.style.color = "#aab4c3"; msg.textContent = "Kontrol ediliyor…";
    realFetch("/api/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ password: pw }) })
      .then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { return { s: r.status, j: j }; }); })
      .then(function (x) {
        btn.disabled = false; msg.style.color = "#ff8d82";
        if (x.s === 200 && x.j && x.j.token) { setTok(x.j.token); hide(); return; }
        if (x.s === 503) { msg.textContent = "Sunucuda şifre ayarlanmamış."; return; }
        msg.textContent = "Şifre yanlış."; inp.value = ""; try { inp.focus(); } catch (e) { /* yoksay */ }
      })
      .catch(function () { btn.disabled = false; msg.style.color = "#ff8d82"; msg.textContent = "Bağlantı kurulamadı. İnternetini kontrol et."; });
  }

  // Sunucu fonksiyonlarına giden her isteğe anahtarı ekler; 401 gelirse şifre ekranını açar.
  window.fetch = function (input, init) {
    var url = typeof input === "string" ? input : (input && input.url) || "";
    if (url.indexOf("/api/") === 0 && url.indexOf("/api/login") !== 0) {
      init = init || {};
      var h = new Headers(init.headers || {});
      h.set("x-app-token", tok());
      init.headers = h;
      return realFetch(input, init).then(function (r) {
        if (r.status === 401) { setTok(""); show("Oturum süresi doldu, şifreyi tekrar gir."); }
        return r;
      });
    }
    return realFetch(input, init);
  };

  // Başlangıç: anahtar yoksa hemen şifre ekranı; varsa arka planda geçerliliğini doğrula.
  if (!tok()) { show(""); }
  else {
    realFetch("/api/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token: tok() }) })
      .then(function (r) { if (r.status === 401) { setTok(""); show(""); } })
      .catch(function () { /* internet yoksa mevcut anahtarla devam et */ });
  }
})();
