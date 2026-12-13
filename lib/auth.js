// Ortak şifre kontrolü. Şifre yalnızca sunucuda durur: Vercel > Settings > Environment Variables > APP_PASSWORD.
// Tarayıcıya şifrenin kendisi değil, ondan türetilen bir anahtar (token) verilir.
const crypto = require("crypto");

function secret() { return process.env.APP_PASSWORD || ""; }

// Anahtar günlük süre dolar: "bitiş.imza". Bitiş, Almanya saatiyle sonraki sabah 04:00'tür
// (gece geç saatte konuşurken yarıda kesilmesin). Süre dolunca şifre yeniden istenir.
const TZ = "Europe/Berlin", RESET_HOUR = 4;

function nextExpiry(now) {
  const t = now === undefined ? Date.now() : now;
  const p = new Intl.DateTimeFormat("en-GB", { timeZone: TZ, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" })
    .formatToParts(new Date(t)).reduce((o, x) => { o[x.type] = +x.value; return o; }, {});
  const local = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);   // Berlin duvar saati (UTC gibi okunur)
  let target = Date.UTC(p.year, p.month - 1, p.day, RESET_HOUR, 0, 0);
  if (target <= local) target += 86400000;
  return t + (target - local);
}

function sign(pw, exp) {
  return crypto.createHmac("sha256", pw).update("almanca-dinleyici-v2:" + exp).digest("hex");
}

function tokenFor(pw, now) {
  const exp = nextExpiry(now);
  return exp + "." + sign(pw, exp);
}

// Uzunluk farkı sızdırmasın diye iki tarafı da özetleyip karşılaştırır.
function same(a, b) {
  const x = crypto.createHash("sha256").update(String(a)).digest();
  const y = crypto.createHash("sha256").update(String(b)).digest();
  return crypto.timingSafeEqual(x, y);
}

function tokenOk(t) {
  const pw = secret();
  if (!pw || typeof t !== "string" || t.length > 200) return false;
  const m = /^(\d{10,16})\.([0-9a-f]{64})$/.exec(t);
  if (!m) return false;
  const exp = +m[1], now = Date.now();
  if (exp <= now || exp > now + 48 * 3600000) return false;   // süresi dolmuş ya da fazla ileri
  return same(m[2], sign(pw, exp));
}

// Şifre doğrulanmadıysa cevabı kendisi yollar ve false döner.
function guard(req, res) {
  if (!secret()) { res.status(503).json({ error: "not_configured" }); return false; }
  if (!tokenOk(req.headers["x-app-token"])) { res.status(401).json({ error: "auth" }); return false; }
  return true;
}

module.exports = { secret, tokenFor, nextExpiry, same, tokenOk, guard };
