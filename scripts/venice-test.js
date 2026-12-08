// Venice bağlantı denemesi: node --env-file=.env scripts/venice-test.js [model]
// Anahtar koda yazılmaz, .env dosyasından (VENICE_API_KEY) okunur. .env git'e girmez.
const BASE = "https://api.venice.ai/api/v1";
const model = process.argv[2] || "zai-org-glm-5-2";
const key = process.env.VENICE_API_KEY;
if (!key) { console.error("VENICE_API_KEY yok (.env dosyasını kontrol et)"); process.exit(1); }

(async () => {
  const t0 = Date.now();
  const r = await fetch(BASE + "/chat/completions", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: "Bearer " + key },
    body: JSON.stringify({
      model,
      max_tokens: 60,
      messages: [{ role: "user", content: "Sag kurz Hallo auf Deutsch." }],
      venice_parameters: { include_venice_system_prompt: false },
    }),
    signal: AbortSignal.timeout(60000),
  });
  const j = await r.json().catch(() => ({}));
  console.log("HTTP", r.status, "·", ((Date.now() - t0) / 1000).toFixed(1) + " sn", "· model", model);
  const c = j.choices && j.choices[0];
  console.log(c ? c.message.content : JSON.stringify(j).slice(0, 300));
})().catch((e) => { console.error("Hata:", e.name, e.message); process.exit(1); });
