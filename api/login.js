// Şifre girişi: doğru şifreye karşılık tarayıcının saklayacağı anahtarı verir.
// Ayrıca {token} gönderilirse saklı anahtarın hâlâ geçerli olup olmadığını söyler.
const { secret, tokenFor, same, tokenOk } = require("../lib/auth");

module.exports = async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ error: "method_not_allowed" });
  }
  if (!secret()) return res.status(503).json({ error: "not_configured" });

  let b = req.body;
  if (typeof b === "string") { try { b = JSON.parse(b); } catch (e) { b = {}; } }
  b = b && typeof b === "object" ? b : {};

  if (typeof b.token === "string") {
    return tokenOk(b.token) ? res.status(200).json({ ok: true }) : res.status(401).json({ error: "auth" });
  }
  const pw = typeof b.password === "string" ? b.password.slice(0, 200) : "";
  if (pw && same(pw, secret())) return res.status(200).json({ token: tokenFor(secret()) });

  await new Promise((r) => setTimeout(r, 700));   // yanlış denemeleri yavaşlat
  return res.status(401).json({ error: "auth" });
};
