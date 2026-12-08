// Ortak şifre kontrolü. Şifre yalnızca sunucuda durur: Vercel > Settings > Environment Variables > APP_PASSWORD.
// Tarayıcıya şifrenin kendisi değil, ondan türetilen bir anahtar (token) verilir.
const crypto = require("crypto");

function secret() { return process.env.APP_PASSWORD || ""; }

function tokenFor(pw) {
  return crypto.createHmac("sha256", pw).update("almanca-dinleyici-v1").digest("hex");
}

// Uzunluk farkı sızdırmasın diye iki tarafı da özetleyip karşılaştırır.
function same(a, b) {
  const x = crypto.createHash("sha256").update(String(a)).digest();
  const y = crypto.createHash("sha256").update(String(b)).digest();
  return crypto.timingSafeEqual(x, y);
}

function tokenOk(t) {
  const pw = secret();
  return !!pw && typeof t === "string" && t.length > 0 && t.length < 200 && same(t, tokenFor(pw));
}

// Şifre doğrulanmadıysa cevabı kendisi yollar ve false döner.
function guard(req, res) {
  if (!secret()) { res.status(503).json({ error: "not_configured" }); return false; }
  if (!tokenOk(req.headers["x-app-token"])) { res.status(401).json({ error: "auth" }); return false; }
  return true;
}

module.exports = { secret, tokenFor, same, tokenOk, guard };
