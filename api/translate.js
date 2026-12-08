// Vercel serverless function: Almanca -> Türkçe çeviri, yapay zeka servisi üzerinden.
// API anahtarı yalnızca sunucuda durur: Vercel > Settings > Environment Variables > TUTOR_API_KEY

const provider = require("../lib/llm");

const PAIRS = { "de-tr": ["German", "Turkish"], "tr-de": ["Turkish", "German"] };

const STYLE =
  "Translate the way a native speaker would actually say it in everyday polite spoken language, NOT word by word. " +
  "Pick the idiomatic verb and phrasing of the target language; the literal verb is often wrong. " +
  "Examples: Turkish 'sinemaya gelmek ister misin' -> German 'Möchtest du mit mir ins Kino gehen?' (gehen, not kommen); " +
  "Turkish 'doğum yaptı' -> German 'hat ein Kind bekommen'; German 'Hast du dich einer Operation unterzogen?' -> Turkish 'Ameliyat geçirdin mi?'. " +
  "Keep the exact meaning, do not add or drop information. ";

function buildPrompt(body) {
  const text = typeof body.text === "string" ? body.text.trim() : "";
  if (body.mode !== "sentence" || !text || text.length > 400) return null;
  const pair = PAIRS[body.dir] || PAIRS["de-tr"];
  const from = pair[0], to = pair[1];
  const fmt = 'Return JSON exactly like {"translation":"<' + to.toLowerCase() + '>"}. ';
  if (body.partial === true) {
    return (
      "The following " + from + " was just heard from speech so far. It may be cut off in the middle of a sentence " +
      "and may contain small recognition errors. Translate exactly what is there into " + to + ", " +
      "do not complete the sentence and do not add comments. " + STYLE + fmt + from + ": " + JSON.stringify(text)
    );
  }
  return (
    "Translate this " + from + " text into " + to + ". The text may contain small speech-recognition errors; fix obvious ones silently. " +
    STYLE + fmt + from + ": " + JSON.stringify(text)
  );
}

module.exports = async function handler(req, res) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ error: "method_not_allowed" });
  }
  if (!require("../lib/auth").guard(req, res)) return;

  const prov = provider();
  const key = prov.key;
  if (!key) return res.status(500).json({ error: "no_key" });

  // Başka sitelerin bu uç noktayı kullanmasını engelle.
  const origin = req.headers.origin;
  if (origin) {
    let ok = false;
    try { ok = new URL(origin).host === req.headers.host; } catch (e) { ok = false; }
    if (!ok) return res.status(403).json({ error: "forbidden" });
  }

  const body = req.body && typeof req.body === "object" ? req.body : {};
  const prompt = buildPrompt(body);
  if (!prompt) return res.status(400).json({ error: "bad_request" });

  try {
    const r = await fetch(prov.url, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + key },
      body: JSON.stringify({
        model: prov.model,
        ...prov.extra,
        temperature: 0.2,
        max_tokens: 400,
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: "You are a precise German-Turkish translator. Reply with valid JSON only." },
          { role: "user", content: prompt },
        ],
      }),
      signal: AbortSignal.timeout(20000),
    });
    if (!r.ok) return res.status(r.status === 429 ? 429 : 502).json({ error: "upstream", status: r.status });
    const data = await r.json();
    const content = data && data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content;
    let parsed;
    try { parsed = JSON.parse(content); } catch (e) { return res.status(502).json({ error: "bad_upstream_json" }); }
    return res.status(200).json({ translation: typeof parsed.translation === "string" ? parsed.translation : "" });
  } catch (e) {
    return res.status(504).json({ error: "timeout_or_network" });
  }
};
