// Vercel serverless function: kalıpla kurulan cümleyi denetler / fikir verir (DeepSeek).
// API anahtarı yalnızca sunucuda durur: DEEPSEEK_API_KEY

const API_URL = "https://api.deepseek.com/chat/completions";

const CHECK_SYSTEM = [
  "You are a precise, kind German teacher for a Turkish native speaker (A2-B1).",
  "The learner practises a fixed German phrase pattern by building their own sentences BY VOICE, so the sentence is raw speech-recognition text: ignore wrong capitalization, missing punctuation and obvious sound-alike recognition glitches.",
  "Judge three things:",
  "- uses: the sentence really contains the pattern (its fixed words, in the right form) and the '...' is filled naturally.",
  "- correct: the sentence is grammatical, natural German (word order, verb forms, articles, case). Accept every correct formulation.",
  "- distinct: the sentence is meaningfully different from the earlier sentences (different content; not a repeat and not only one swapped word).",
  "- complete: the learner added their OWN new content around the pattern, forming a full sentence (a main clause plus the pattern, or the pattern completed with a full clause). Saying only the pattern itself, or the pattern plus one or two filler words, is NOT complete.",
  "If not correct, put the corrected sentence in \"fixed\" (smallest possible change, keep the learner's meaning) and ONE short Turkish sentence in \"note\" naming the single most important mistake. If correct, \"fixed\" is the sentence with proper capitalization and punctuation and \"note\" is empty.",
  "\"tr\" is the natural Turkish translation of \"fixed\". \"alt\" is ONE different example sentence with the pattern (B1 or simpler vocabulary) and \"alt_tr\" its Turkish translation.",
  "If the sentence is not complete, set \"complete\" to false, \"fixed\" to ONE full natural example sentence that uses the pattern with new content, and \"note\" to a short Turkish sentence asking the learner to build their own full sentence with the pattern.",
  'Return JSON exactly like {"uses":true,"correct":true,"distinct":true,"complete":true,"fixed":"","tr":"","note":"","alt":"","alt_tr":""}.',
].join("\n");

const IDEA_SYSTEM = [
  "You help a Turkish native speaker (A2-B1) invent a NEW German sentence with a given phrase pattern.",
  "level 1: \"idea\" is one short Turkish situation prompt (max 12 words) that fits the pattern and differs from the earlier sentences; no German in it; \"example\" and \"example_tr\" are empty.",
  "level 2: \"idea\" is a short Turkish prompt, \"example\" is ONE simple German example sentence using the pattern (different from the earlier sentences) and \"example_tr\" its Turkish translation.",
  'Return JSON exactly like {"idea":"","example":"","example_tr":""}.',
].join("\n");

const MODELS_SYSTEM = [
  "You help a Turkish native speaker (A2-B1) learn ONE German phrase pattern by showing 3 different MODEL sentences.",
  "Write exactly 3 natural German sentences that all contain the pattern (its fixed words unchanged, '...' filled naturally).",
  "The 3 models must differ in structure and topic, e.g. different continuation (dass-clause, zu-infinitive, noun phrase, question word), different subject or tense, and different everyday topic (work, family, travel, food, health...). Use B1 or simpler vocabulary and keep them short (max 14 words).",
  "Do NOT repeat the earlier sentences. Each model has \"de\", its Turkish translation \"tr\" and a short Turkish \"hint\" (max 8 words) naming what changes in this model compared to the pattern.",
  'Return JSON exactly like {"models":[{"de":"","tr":"","hint":""},{"de":"","tr":"","hint":""},{"de":"","tr":"","hint":""}]}.',
].join("\n");

function words(t) {
  return String(t || "").toLowerCase().replace(/ß/g, "ss").replace(/\.\.\./g, " ").replace(/[^a-z0-9äöüß\s]/g, " ").split(/\s+/).filter(Boolean);
}

function s(v, max) { return typeof v === "string" ? v.trim().slice(0, max) : ""; }

function cleanReq(b) {
  const mode = b.mode === "idea" ? "idea" : b.mode === "check" ? "check" : b.mode === "models" ? "models" : "";
  if (!mode) return null;
  const pat = b.pattern && typeof b.pattern === "object" ? b.pattern : {};
  const de = s(pat.de, 120), tr = s(pat.tr, 120);
  if (!de) return null;
  const earlier = Array.isArray(b.earlier) ? b.earlier.slice(0, 3).map((x) => s(x, 200)).filter(Boolean) : [];
  const out = { mode, pattern: { de, tr }, earlier };
  if (mode === "check") {
    out.sentence = s(b.sentence, 300);
    if (!out.sentence) return null;
  } else {
    out.level = b.level === 2 ? 2 : 1;
  }
  return out;
}

function cleanResult(p, req) {
  if (!p || typeof p !== "object") return null;
  if (req.mode === "models") {
    const arr = Array.isArray(p.models) ? p.models : [];
    const models = arr.map((m) => (m && typeof m === "object" ? { de: s(m.de, 200), tr: s(m.tr, 200), hint: s(m.hint, 80) } : null)).filter((m) => m && m.de).slice(0, 3);
    if (models.length < 2) return null;
    return { models };
  }
  if (req.mode === "idea") {
    const idea = s(p.idea, 200);
    if (!idea) return null;
    return { idea, example: req.level === 2 ? s(p.example, 250) : "", example_tr: req.level === 2 ? s(p.example_tr, 250) : "" };
  }
  const uses = p.uses === true || p.uses === "true";
  let correct = p.correct === true || p.correct === "true";
  const distinct = p.distinct === undefined ? true : (p.distinct === true || p.distinct === "true");
  let complete = p.complete === undefined ? true : (p.complete === true || p.complete === "true");
  // Yapay zekâ ne derse desin: cümlede kalıbın sabit kelimelerinden en az 2 fazla kelime olmalı (kendi içeriği).
  if (words(req.sentence).length < words(req.pattern.de).length + 2) complete = false;
  let fixed = s(p.fixed, 300) || req.sentence;
  let note = s(p.note, 200);
  const alt = s(p.alt, 250);
  if (!complete) {
    correct = false;   // istemci "Doğrusu" satırını gösterir
    if (!note) note = "Sadece kalıbı söyledin. Kalıpla kendi cümleni kur.";
    if (words(fixed).join(" ") === words(req.sentence).join(" ") && alt) fixed = alt;
  }
  return {
    ok: uses && correct && distinct && complete,
    uses, correct, distinct, complete,
    fixed,
    tr: s(p.tr, 300),
    note,
    alt,
    alt_tr: s(p.alt_tr, 250),
  };
}

module.exports = async function handler(req, res) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ error: "method_not_allowed" });
  }

  const key = process.env.DEEPSEEK_API_KEY;
  if (!key) return res.status(500).json({ error: "no_key" });

  const origin = req.headers.origin;
  if (origin) {
    let ok = false;
    try { ok = new URL(origin).host === req.headers.host; } catch (e) { ok = false; }
    if (!ok) return res.status(403).json({ error: "forbidden" });
  }

  const body = req.body && typeof req.body === "object" ? req.body : {};
  const r0 = cleanReq(body);
  if (!r0) return res.status(400).json({ error: "bad_request" });

  const ctx = r0.mode === "check"
    ? { pattern: r0.pattern, learner_sentence: r0.sentence, earlier_sentences: r0.earlier }
    : r0.mode === "models"
      ? { pattern: r0.pattern, earlier_sentences: r0.earlier }
      : { pattern: r0.pattern, level: r0.level, earlier_sentences: r0.earlier };

  const payload = JSON.stringify({
    model: "deepseek-chat",
    temperature: 0.4,
    max_tokens: 600,
    response_format: { type: "json_object" },
    messages: [
      { role: "system", content: r0.mode === "check" ? CHECK_SYSTEM : r0.mode === "models" ? MODELS_SYSTEM : IDEA_SYSTEM },
      { role: "user", content: JSON.stringify(ctx) + "\nReply with the JSON." },
    ],
  });

  let lastErr = "empty_reply", lastStatus = 0;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const r = await fetch(API_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bearer " + key },
        body: payload,
        signal: AbortSignal.timeout(12000),
      });
      if (!r.ok) {
        lastStatus = r.status;
        lastErr = "upstream";
        let snippet = "";
        try { snippet = (await r.text()).slice(0, 300); } catch (e) { /* yoksay */ }
        console.error("deepseek http " + r.status + " " + snippet);
        if (r.status === 429) return res.status(429).json({ error: "upstream", status: 429 });
        if (r.status >= 400 && r.status < 500) break;
        continue;
      }
      const data = await r.json();
      const content = data && data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content;
      if (typeof content !== "string" || !content.trim()) { lastErr = "empty_reply"; continue; }
      let parsed;
      try { parsed = JSON.parse(content); } catch (e) { lastErr = "bad_json"; continue; }
      const out = cleanResult(parsed, r0);
      if (!out) { lastErr = "bad_result"; continue; }
      return res.status(200).json(out);
    } catch (e) {
      lastErr = "timeout_or_network";
      console.error("deepseek fetch error " + (e && e.name));
    }
  }
  return res.status(lastErr === "timeout_or_network" ? 504 : 502).json({ error: lastErr, status: lastStatus });
};
