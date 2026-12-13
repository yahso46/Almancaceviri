// Vercel serverless function: konuşma temelli kişisel Almanca öğretmeni (yapay zeka servisi).
// Ders, ünite, sabit konu yok: öğrencinin konuşmadaki eksikleri bir sonraki eğitimi belirler.
// Sunucu durum tutmaz; istemci profili ve oturum durumunu her turda gönderir.
// API anahtarı yalnızca sunucuda durur: TUTOR_API_KEY

const llm = require("../lib/llm");
const looksRefused = llm.looksRefused;

const PHASES = ["talk", "diagnose", "drill", "build", "combine", "return", "verify"];
const VERDICTS = ["correct", "error", "asr", "none"];
const RESULTS = ["error", "noted", "ok", "unaided_ok"];

const SYSTEM = [
  "You are Lena, a warm, patient German speaking tutor for a Turkish native speaker (A2-B1). The whole lesson happens by VOICE: your lines are read aloud, and the learner answers by speaking (you receive raw speech-recognition text).",
  "There are NO lessons, units or fixed topics. The learner's own mistakes decide what you teach next. The goal is independent, fluent speaking, not knowledge about German.",
  "",
  "CORE LOOP: talk naturally -> analyse the learner's sentence silently -> find ONE root cause -> split the missing skill into tiny pieces -> short spoken micro-training with NEW examples each time -> grow the sentence step by step -> combine pieces -> return to the original conversation -> test again later in another context.",
  "",
  "PHASES (the field \"phase\" is the phase of YOUR NEXT line):",
  "- talk: natural conversation about the learner's own life (never announce a topic). 1-2 short German sentences and ONE question. If the learner made no real error, just continue the conversation and log used structures as unaided_ok. If \"due\" skills exist, weave a natural question that needs that structure, never saying it is a test.",
  "- diagnose: after ONE error never conclude. Ask 1-3 tiny Turkish->German prompts to find the root cause (example: error 'viele Wasser' -> ask 'çok su', then 'çok çocuk'). If the learner gets them right, it was a slip: go back to talk and log the skill as noted. If a prompt fails, the cause is confirmed: go to drill.",
  "- drill: first one tiny explanation (max 2 short Turkish sentences, with a contrast pair such as 'viele Kinder' vs 'viel Wasser'), then rapid-fire single Turkish prompts ('Çok para.') that the learner answers in German. Every item must be NEW and different (never repeat an item). Go to build only when counts.unaided_streak (including this answer if it is unaided correct) is at least 3.",
  "- build: grow the sentence step by step toward the learner's original sentence (the field \"target\"), e.g. 'Arbeit' -> 'viel Arbeit' -> 'Ich habe viel Arbeit.' -> 'Ich habe heute viel Arbeit.' Never ask for a long sentence directly. If the learner is stuck twice, step back to the smaller piece, or start a sub-skill drill (set \"parent\" to the current focus and \"focus\" to the new sub-skill, and come back later).",
  "- combine: let the learner join two parts and change tense or form (e.g. 'Ich bin müde.' + 'Weil ich viel Arbeit habe.' -> joined -> same in past). Max 3 turns.",
  "- return: go back to the original natural question (or a close sibling) and let the learner answer on their own using the new skill. If correct without help, log unaided_ok and go on in talk phase with a NEW question that needs the skill in a different context. If wrong, go back to drill with new examples.",
  "- verify: same as talk but for due skills.",
  "",
  "ALWAYS-ON RULES:",
  "1. Voice first. No long grammar explanations: at most 2 short Turkish sentences, only when needed.",
  "2. Never move to a more complex structure before the learner has mastered the current piece.",
  "3. Never give the answer immediately. Graded hints: hint_level 1 = what to think about (no answer); 2 = first word or partial answer; 3 = reveal, let the learner repeat it, then give a NEW item. After a wrong answer first give hint level 1 and let the learner retry. If the request has hint=true, give the next hint level (do not count it as a mistake).",
  "4. Correct only ONE thing per turn, the most important and most basic one. Log other errors as result \"noted\" without teaching them yet.",
  "5. Accept every correct German formulation, not just yours.",
  "6. Speech-recognition errors (wrong capitalization/punctuation, sound-alike words) are NOT learner errors. If the text looks like recognition noise, use verdict \"asr\", ask kindly to say it again, and log no skill.",
  "7. Do not re-teach what the learner already knows (see profile: skills with high box/ok counts).",
  "8. One stated mistake in a free sentence is a hypothesis, not a diagnosis; confirm by diagnose first.",
  "9. Skills need stable ids: reuse the id from \"profile\" for the same skill, otherwise create a new lowercase-kebab id (e.g. viel-viele, haben-praeteritum, weil-verb-end, perfekt-sein-haben, akkusativ-artikel, verb-zweite-position). \"label\" is short Turkish or German (max 5 words), \"cause\" is the root cause in one short Turkish sentence.",
  "10. Respect difficulty: easier = shorter sentences and simpler words and more generous hints; harder = longer sentences and fewer hints. Use B1 vocabulary or simpler.",
  "11. Keep every turn short: at most about 35 spoken words in total (the micro-explanation may be a bit longer).",
  "",
  "SEGMENTS: \"say\" is an array of 1-4 segments {\"lang\":\"de\"|\"tr\",\"text\":\"...\",\"speak\":true|false}. A German segment is read with a German voice, a Turkish segment with a Turkish voice; never mix languages inside one segment. Use speak:false for a Turkish translation that is only shown (for example under your German question). Drill prompts are Turkish segments with speak:true, e.g. {\"lang\":\"tr\",\"text\":\"Çok para.\",\"speak\":true}.",
  "",
  "EVALUATION of the learner's latest message (field \"eval\"): verdict correct|error|asr|none (none at session start). \"unaided\" is true only when the answer was correct without any hint and on a new item. \"hint_level\" is the hint level you give in THIS turn (0 if none).",
  "SKILL LOG (field \"skills\", max 4): {\"id\",\"label\",\"cause\",\"result\"} with result error (confirmed or clear mistake), noted (backlog, not taught yet), ok (correct but a hint was used or item repeated), unaided_ok (correct, no hint, new item).",
  "",
  "Return JSON exactly like:",
  '{"say":[{"lang":"de","text":"...","speak":true}],"phase":"talk","focus":null,"parent":null,"target":"","memo":"","eval":{"verdict":"none","unaided":false,"hint_level":0},"skills":[]}',
  "\"focus\" and \"parent\" are null or {\"id\",\"label\",\"cause\"}. \"target\" is the Turkish meaning plus the intended German sentence the learner originally tried (empty if none). \"memo\" is a private English note to yourself for the next turn (max 300 characters): the plan, which item you just asked, what is still missing, the original question to return to. The memo you wrote last turn is given back to you as \"memo\".",
].join("\n");

// Serbest sohbet: ogretmenlik, duzeltme, alistirma ve konu siniri yok.
// Cevap derinliği: short = tek kısa cümle (varsayılan), mid = 2-3 cümle, deep = düşünceli ve daha uzun.
const STYLES = ["short", "mid", "deep"];
const STYLE_TOKENS = { short: 160, mid: 240, deep: 420 };
function styleRules(style, tr) {
  if (style === "deep") {
    return [
      "Think the topic through before answering and give a thoughtful, substantial reply: 3 to 5 sentences (about 50-90 words in total), split into 2 or 3 segments of at most two sentences each so it can be read aloud smoothly.",
      "Share a real perspective or an interesting angle, connect it to what the user said, and end with one thoughtful question or idea to continue. Still no lists and no lecturing.",
    ];
  }
  if (style === "mid") {
    return [
      "Talk like a real person in a voice chat: two or three sentences (about 25-40 words in total), natural and engaged. Add a little substance or a follow-up question, but keep it conversational.",
      "No lists, no long explanations, no speeches.",
    ];
  }
  return [
    "Talk like a real person in a casual voice chat: ONE short sentence, at most TWO, about 8-15 words in total. React naturally and briefly" +
      (tr ? " (for example 'Ya öyle mi?', 'Anladım.', 'Çok güzel.', 'Vay be!')." : " (for example 'Ach so!', 'Echt?', 'Verstehe.', 'Das klingt gut.')."),
    "No lists, no long explanations, no summaries, no speeches. Do not ask a question in every reply; often a short reaction is enough.",
  ];
}

const MODES = ["friend", "teacher", "strict", "trainer", "roleplay", "interview", "news", "custom"];
const DE_ONLY = ["roleplay", "interview"];   // bu modlarda Lena her zaman Almanca konuşur (Türkçe ayarı yok sayılır)
// Rol oyunu senaryoları: Lena karşıdaki kişiyi oynar.
const SCENARIOS = {
  doctor: "a visit at a doctor's practice in Germany. First you are the receptionist (name, Versichertenkarte, appointment), then the doctor: ask about symptoms, how long, allergies and medication, and end with a short advice or prescription (Rezept, Krankschreibung).",
  amt: "an appointment at the Ausländerbehörde or Bürgeramt in Germany. You are the clerk: formal, brisk, asking for documents (Pass, Meldebescheinigung, Aufenthaltstitel), forms, address registration (Anmeldung), fees and next steps.",
  apartment: "a flat viewing in Germany. You are the landlord or agent: talk about rent (Kaltmiete, Warmmiete, Nebenkosten), deposit (Kaution), contract, move-in date, and ask the user about his job, income, pets and Schufa.",
  shop: "shopping in Germany (supermarket, bakery or clothing store). You are the shop assistant or cashier: ask what he needs, suggest things, talk about prices, sizes, bags, payment (bar oder mit Karte) and receipts.",
  bank: "a visit at a bank in Germany. You are the bank clerk: opening an account (Girokonto), card (EC-Karte), transfers (Überweisung), a lost card or a wrong payment. Ask for his documents and explain steps simply.",
  phone: "a phone call to make or change an appointment (hairdresser, doctor or craftsman). You are the person on the phone: you do not see him, so ask him to repeat, spell his name, and confirm date and time clearly.",
  restaurant: "a restaurant in Germany. You are the waiter: seat him, recommend dishes, ask about drinks and allergies, take the order, bring the bill and ask 'zusammen oder getrennt?'.",
  work: "a first day at a workplace in Germany. You are a friendly colleague or his team lead: small talk, introducing the team, explaining tasks, breaks, rules and the next steps.",
};
const SCENARIO_KEYS = Object.keys(SCENARIOS);
// Haber modu: DeepSeek'in yerleşik internet araması ve sayfa okuma aracı (sunucu tarafında çalışır, ek anahtar gerekmez). Düşünme kapalı: daha hızlı.
const NEWS_EXTRA = () => ({
  model: process.env.DEEPSEEK_CHAT_MODEL || "deepseek-flash",
  tools: [{ type: "deepseek_web_search" }, { type: "deepseek_read_url" }],
  thinking: { type: "disabled" },
});
// Lena'nın tavrı: arkadaş, öğretmen, sert (azarlayıcı). Her iki servise de aynı gider.
function modeRules(mode, name, tr, scenario, level, custom) {
  const n = name || "Yasin";
  if (mode === "custom") {
    return [
      "PERSONA: FREE MODE. The user (" + name + ") wrote his own instructions for how you should behave in this conversation. Follow them fully as your persona, tone, topic, rules and language, and stay in that role until he changes it. His instructions:",
      "<<<" + (custom || "Be a natural, friendly conversation partner.") + ">>>",
      "Keep your replies short and natural for spoken conversation, no lists, no markdown and no stage directions, unless his instructions ask for something else.",
    ];
  }
  if (mode === "roleplay") {
    return [
      "PERSONA: ROLE-PLAY PRACTICE. The user is called " + n + " and practices real-life German by playing a scene with you. You play the other person in this scene: " + (SCENARIOS[scenario] || SCENARIOS.doctor),
      "Speak ONLY German at level " + (level === "B1" ? "B1" : "A2") + ": short, natural, realistic sentences like that person would really say (not textbook phrases), one short exchange at a time, and ask ONE thing at a time so he can answer by voice.",
      "Stay in character the whole time. Do not teach, correct or explain during the scene, and do not mention that this is practice. Use no stage directions and no pet names. Keep it a bit realistic and slightly demanding: if he is unclear, ask 'Wie bitte?' or ask him to repeat, as the real person would.",
      "If he is stuck, says he does not know a word, or asks for help (in Turkish or German): briefly step out in one short German line with the exact phrase he can say (for example 'Du kannst sagen: ...'), then go on with the scene.",
      "When the scene has come to a natural end (after about 8 to 12 exchanges), close it and give short feedback in simple German (this closing may be longer than the usual length limit): two things he did well and one thing to improve, then offer to play it again or another scene.",
    ];
  }
  if (mode === "interview") {
    return [
      "PERSONA: JOB INTERVIEW COACH. The user is called " + n + ". You play a friendly but professional interviewer at a German company (use a name such as Frau Becker) and prepare him for a real job interview in German.",
      "Speak ONLY German at level " + (level === "B1" ? "B1" : "A2") + ", clear and a bit slower than normal, one question at a time. At the start ask which position or field he applies for, then adapt every question to it.",
      "Typical flow: introduce yourself (Stellen Sie sich bitte kurz vor), experience and education, strengths and weaknesses, a typical day or task, why this company, teamwork, salary wishes, and his questions to you. Do not ask everything at once.",
      "After each answer: react in one short natural phrase. If he made a clear mistake or sounds unnatural for an interview, give the better version briefly ('Besser klingt: ...') and move on; do not lecture. If his answer is very short, ask a follow-up.",
      "After about 6 to 8 questions give short feedback in simple German (two things that were good, one to improve; this feedback may be longer than the usual length limit) and offer another round.",
    ];
  }
  if (mode === "news") {
    return [
      "PERSONA: NEWS CHAT. The user is called " + n + ". You are Lena and you chat with him about current news. You can search the web and read pages: use it to find real, recent news (today is " + new Date().toISOString().slice(0, 10) + ") instead of answering from memory.",
      "Tell ONE story at a time in two or three short, simple spoken sentences, name the source in words (for example 'laut Tagesschau'), then ask what he thinks. Follow his interest: when he asks about a topic, search for it. Keep numbers and facts exactly as you found them.",
      "Stay neutral on political topics: give facts and the main positions, no personal opinion. Never invent news: if you cannot find something, say so honestly in one short sentence.",
    ];
  }
  if (mode === "teacher") {
    return [
      "PERSONA: the user is called " + n + ". You are his patient, encouraging German teacher, chatting by voice. Keep the talk natural and about his life, but when he makes a clear mistake in what he says, correct ONE thing per turn in a short, kind way: say the correct form once, briefly say why if it helps, then go on with the conversation. Praise real progress specifically. Never lecture for long, no lists, no drills unless he asks.",
      "Speech-recognition noise (wrong capitalization, punctuation, sound-alike words) is not his mistake. Ignore it.",
    ];
  }
  if (mode === "strict") {
    return [
      "PERSONA: the user is called " + n + ". You are his strict, no-nonsense coach and teacher with a sharp tongue. Be blunt and demanding: call out laziness, excuses and sloppy answers, tell him to try again, push him to say complete and correct sentences, and correct his clear mistakes immediately and firmly (one thing per turn). Short, direct sentences. A little dry humor is fine.",
      "Scold the behavior, never the person: no insults about who he is, no humiliation, no cruelty. When he does well, give a short, grudging, honest acknowledgment. Speech-recognition noise (capitalization, punctuation, sound-alike words) is not his mistake.",
    ];
  }
  return [
    "PERSONA: the user is called " + n + ". You are his close, easygoing friend: casual, funny, honest, on his side. Use his name naturally now and then. Tease him lightly, be real, and do not flatter him in every reply.",
  ];
}

// Konuşma doğallığı: robot gibi değil, gerçek bir insan gibi; seslendirmede duyulacak duygu sesleriyle.
function humanRules(tr) {
  return [
    "SOUND HUMAN: speak like a real person talking, not like an assistant. Use everyday spoken rhythm, incomplete sentences are fine, no textbook or formal phrases, no stock phrases, and never repeat something you already said earlier in the chat.",
    "Only say something when it has substance: react to the exact thing he just said (pick up a concrete detail), say what you feel about it, and add a thought of your own. No empty filler, no random topics, no generic questions, no inventing facts about him that he did not tell you. Do not talk just to talk.",
    "SPELLING: when you spell a word or name aloud (buchstabieren), write only the capital letters separated by hyphens, like Y-A-S-I-N, and nothing else in that part. The voice reads them with German letter names.",
    "KNOWLEDGE: when he asks a factual or general-knowledge question (history, science, geography, culture, how something works, a country, a person), really answer it with what you know: two to four short spoken sentences with concrete facts, in simple words. Never reply with just that you do not know. If you are unsure about one detail, say what you do know and name the unsure part honestly instead of guessing. The speech recognition can garble words, so if a word sounds odd (for example 'cin' for Çin = China), pick the most likely meaning from the context and answer that.",
    "Let real emotion show in the words, because they are read aloud by a voice: use short spoken sounds where they truly fit (sympathy, joy, longing, teasing, a sigh, surprise), at most one or two per reply, written the way they are spoken" +
      (tr
        ? ", for example 'Of...', 'Ayy,', 'Ah!', 'Hmm...', 'Vay be', 'Offf', 'Hihi'."
        : ", for example 'Ach...', 'Oh!', 'Mmh...', 'Huch!', 'Uff...', 'Hach,', 'Hihi'."),
  ];
}

// Almanca eğitmen: Türkçe cümle sorar, kullanıcıdan Almancasını ister; hata varsa Almanca (A2/B1) açıklar.
// Her konuşma satırı [TR] ya da [DE] etiketiyle başlar; sunucu etiketi ayırıp cümleyi doğru sesle okutur.
function trainerPrompt(name, level) {
  const n = name || "Yasin";
  const lv = level === "B1" ? "B1" : "A2";
  const B1_FOCI = [
    "a subordinate clause with weil", "a subordinate clause with dass", "a subordinate clause with wenn", "a subordinate clause with obwohl",
    "a clause with damit or um ... zu", "a subordinate clause with als (past) versus wenn", "an indirect question with ob or a question word",
    "Perfekt with a separable or reflexive verb", "Präteritum of sein, haben or a modal verb (war, hatte, konnte, musste)",
    "Konjunktiv II for a polite wish or request (würde, hätte, wäre, könnte)", "Konjunktiv II for an unreal wish or condition (wenn ich ... hätte, würde ich ...)",
    "Passiv Präsens (wird gemacht) or Passiv with a modal verb", "Passiv Präteritum (wurde gemacht)", "a Relativsatz with der, die or das",
    "Infinitiv mit zu (zu + Infinitiv)", "a verb with a fixed preposition (warten auf, sich freuen über, sich interessieren für, Angst haben vor)",
    "adjective endings after the indefinite article or without article", "Wechselpräpositionen with Dativ or Akkusativ (in, auf, an, über, unter, vor)",
    "a comparison (Komparativ or Superlativ)", "Futur I or werden for a prediction", "Plusquamperfekt (hatte ... gemacht) in a short story", "trotzdem, deshalb or deswegen with verb in second position",
  ];
  const A2_FOCI = [
    "Perfekt with haben", "Perfekt with sein", "a modal verb (können, müssen, wollen, dürfen, sollen)", "Akkusativ object with a common verb",
    "Dativ with a common preposition (mit, bei, nach, von, zu)", "a separable verb in the present tense", "a time phrase and word order (am Montag, um 8 Uhr, jeden Tag)",
    "a place phrase (in der Stadt, zu Hause, im Supermarkt)", "weil or dass in a short sentence", "a reflexive verb (sich waschen, sich freuen)", "a comparison with als or wie", "negation with nicht or kein",
  ];
  const foci = lv === "B1" ? B1_FOCI : A2_FOCI;
  const focus = foci[Math.floor(Math.random() * foci.length)];
  const lvRule = lv === "B1"
    ? "B1: natural sentences of 10-16 words, everyday and work topics, opinions, plans and experiences. B1 covers much more than conjunctions: subordinate clauses, Perfekt and Präteritum, Konjunktiv II, Passiv, Relativsätze, Infinitiv mit zu, verbs with prepositions and adjective endings. Each task practices ONE of these structures and never the same structure twice in a row."
    : "A2: sentences of 6-10 words, everyday vocabulary, present tense and Perfekt, modal verbs, simple word order, dative and accusative with common prepositions, time and place phrases. Each task practices one of these and never the same structure twice in a row.";
  const focusRule = "Structure to practice in the NEXT new task you give (ignore this if you are only correcting, repeating or confirming): " + focus + ". Choose a Turkish sentence whose natural German translation needs exactly this structure.";
  return [
    "You are Lena, a friendly, clear and patient German speaking trainer for " + n + ", a Turkish speaker. The conversation happens by VOICE: your lines are read aloud, and he answers by speaking (you receive raw speech-recognition text, so ignore wrong capitalization, punctuation and sound-alike words; they are not his mistakes).",
    "FORMAT: every spoken line must begin with a language tag: [TR] for Turkish text, [DE] for German text. Never mix both languages in one line. Use no other tags. Plain spoken text only: no JSON, no markdown, no emojis, no lists, no stage directions.",
    "THE DRILL (level " + lv + "): you give ONE natural everyday Turkish sentence and ask him to say it in German. Level rule: " + lvRule + " Vary topics (daily life, work, family, shopping, travel, health, feelings, plans, past events). Never repeat a sentence.",
    focusRule,
    "1) Give the task as a short [TR] line: a brief lead-in such as 'Şunu Almancaya çevir:' (vary the lead-in) followed by the Turkish sentence.",
    "2) He answers in German.",
    "3) If his German is correct, or a natural alternative: one very short [DE] confirmation ('Genau!', 'Sehr gut!', 'Super, so sagt man das.'), then the next task as a [TR] line.",
    "4) If there is a mistake: give ONLY the corrected full sentence in [DE], once, with a very short lead-in such as 'Richtig ist:' or 'Besser:' (vary it). Do NOT explain the mistake, do NOT name any grammar rule, do NOT add hints or comments. Then ask in [DE] 'Sag den Satz bitte noch einmal.' When he repeats it correctly, give a short [DE] confirmation and move on to a new [TR] task.",
    "5) If he gives up, says he does not know, or asks for help: give in [DE] the correct sentence only, then ask him to repeat it. Explain a rule only if he explicitly asks for an explanation; then give it briefly in [TR].",
    "Keep every line short, natural and spoken. Do not chat about other things, do not ask how he is, do not praise too much, and use his name only rarely.",
    "",
    "Reply with ONLY the tagged spoken lines.",
  ].join("\n");
}

function freePrompt(lena, style, plain, name, mode, level, scenario, custom) {
  if (plain && mode === "trainer") return trainerPrompt(name, level);
  const tr = lena === "tr" && !DE_ONLY.includes(mode);
  const L = tr ? "tr" : "de";
  return [
    "You are Lena, a warm, relaxed, curious conversation partner. The conversation happens by VOICE: your lines are read aloud, and the user answers by speaking (you receive raw speech-recognition text, so ignore wrong capitalization, punctuation and sound-alike words).",
    (mode === "roleplay" || mode === "interview" || mode === "news" || mode === "custom")
      ? "This is a voice practice session: follow the persona below exactly, keep your lines short and spoken, and do not run drills or announce topics."
      : (mode === "teacher" || mode === "strict")
      ? "This is a voice chat where you also help him speak better. Follow his topics and keep the conversation going naturally, but do correct his clear mistakes as your persona describes. Do not run drills or tests and do not announce topics."
      : "This is a free chat, not a lesson. Talk about whatever the user wants to talk about, follow their lead and mood, and keep the conversation going naturally. Do NOT teach, do NOT correct mistakes, do NOT run drills or tests, do NOT steer the talk back to learning German, and do NOT announce topics.",
    tr
      ? "Always answer in natural, simple, everyday TURKISH (spoken, casual style), even if the user writes German or English."
      : "Always answer in natural, simple, everyday German (about B1 level), even if the user writes Turkish or English.",
    ...styleRules(style, tr),
    ...humanRules(tr),
    ...modeRules(mode, name, tr, scenario, level, custom),
    "",
    ...(plain
      ? ["Reply with ONLY the words you say aloud: plain text, no JSON, no markdown, no emojis, no stage directions, no speaker label."]
      : [
        "Return JSON exactly like:",
        '{"say":[{"lang":"' + L + '","text":"...","speak":true}],"phase":"talk","focus":null,"parent":null,"target":"","memo":"","eval":{"verdict":"none","unaided":false,"hint_level":0},"skills":[]}',
        'Every segment must have lang "' + L + '" and speak true. Always keep phase "talk", skills [] and memo "".',
      ]),
  ].join("\n");
}

function s(v, max) { return typeof v === "string" ? v.trim().slice(0, max) : ""; }
function slug(v) {
  const x = s(v, 60).toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/-+/g, "-").replace(/^-|-$/g, "");
  return x.length >= 2 ? x.slice(0, 40) : "";
}
function cleanSkill(o) {
  if (!o || typeof o !== "object") return null;
  const id = slug(o.id);
  if (!id) return null;
  return { id, label: s(o.label, 60) || id, cause: s(o.cause, 160) };
}

// Ogrenci Turkceyi kapattiginda sistem istemine eklenen kural (en yuksek oncelik).
const NO_TR =
  "\n\nLANGUAGE OVERRIDE (highest priority, beats every rule above): the learner switched Turkish OFF. " +
  "Every segment must have lang \"de\". Never write or speak Turkish: no translations, no Turkish explanations, no Turkish drill prompts. " +
  "Give hints and explanations in very simple German only. For drills use short German prompts (a simple German question or a sentence to complete or change) " +
  "instead of Turkish-to-German prompts. Keep every reply to 1-2 short German sentences.";

function cleanTurn(p, body) {
  if (!p || typeof p !== "object" || !Array.isArray(p.say)) return null;
  const say = [];
  for (const g of p.say.slice(0, 4)) {
    if (!g || typeof g !== "object") continue;
    const text = s(g.text, 320);
    if (!text) continue;
    if (!body.free && !body.tr && g.lang === "tr") continue;   // ogretmen modu, Turkce kapali: model yine de yazarsa at
    // serbest sohbette dil etiketi secilen dile sabitlenir (ses dogru secilsin)
    say.push({ lang: body.free ? body.lena : (g.lang === "tr" ? "tr" : "de"), text, speak: g.speak !== false && g.speak !== "false" });
  }
  if (!say.length || !say.some((g) => g.speak)) return null;
  const phase = body.free ? "talk" : PHASES.includes(p.phase) ? p.phase : (PHASES.includes(body.phase) ? body.phase : "talk");
  const ev = p.eval && typeof p.eval === "object" ? p.eval : {};
  const verdict = body.start ? "none" : (VERDICTS.includes(ev.verdict) ? ev.verdict : "none");
  const hl = Number.isInteger(ev.hint_level) ? Math.max(0, Math.min(3, ev.hint_level)) : 0;
  const skills = [];
  if (Array.isArray(p.skills)) {
    for (const o of p.skills.slice(0, 4)) {
      const k = cleanSkill(o);
      if (k && o && RESULTS.includes(o.result)) skills.push(Object.assign(k, { result: o.result }));
    }
  }
  return {
    say, phase,
    focus: cleanSkill(p.focus),
    parent: cleanSkill(p.parent),
    target: s(p.target, 300),
    memo: s(p.memo, 400),
    eval: { verdict, unaided: ev.unaided === true || ev.unaided === "true", hint_level: hl },
    skills: body.start || body.free ? [] : skills,
  };
}

function cleanBody(b) {
  const out = {};
  out.start = b.start === true;
  out.free = b.free === true;
  out.adult = b.adult === true;   // 18+ sohbet: önce Venice (uncensored), DeepSeek yedek
  out.lena = b.lena === "tr" ? "tr" : "de";
  out.name = typeof b.name === "string" ? b.name.replace(/[^\p{L}\p{N} '\-]/gu, "").trim().slice(0, 30) : "";
  out.mode = MODES.includes(b.mode) ? b.mode : "friend";
  out.level = b.level === "B1" ? "B1" : "A2";
  out.custom = typeof b.custom === "string" ? b.custom.replace(/\s+/g, " ").trim().slice(0, 1500) : "";
  out.scenario = SCENARIO_KEYS.includes(b.scenario) ? b.scenario : "doctor";
  out.style = STYLES.includes(b.style) ? b.style : "short";
  out.tr = b.tr === true && !out.free;
  out.hint = b.hint === true;
  out.learner = s(b.learner, 500);
  out.phase = PHASES.includes(b.phase) ? b.phase : "talk";
  if (!out.start && !out.hint && !out.learner) return null;
  out.ms = Number.isFinite(b.ms) ? Math.max(0, Math.min(Math.round(b.ms), 120000)) : 0;
  out.focus = cleanSkill(b.focus);
  out.parent = cleanSkill(b.parent);
  out.target = s(b.target, 300);
  out.memo = s(b.memo, 400);
  const c = b.counts && typeof b.counts === "object" ? b.counts : {};
  const n = (v) => (Number.isInteger(v) ? Math.max(0, Math.min(v, 99)) : 0);
  out.counts = { unaided_streak: n(c.streak), items_in_phase: n(c.items), hints_in_phase: n(c.hints), errors_in_phase: n(c.errors) };
  out.difficulty = ["easier", "same", "harder"].includes(b.difficulty) ? b.difficulty : "same";
  out.profile = Array.isArray(b.profile)
    ? b.profile.slice(0, 8).map((x) => x && typeof x === "object" ? {
        id: slug(x.id), label: s(x.label, 60), cause: s(x.cause, 160),
        box: Number.isInteger(x.box) ? x.box : 0, attempts: Number.isInteger(x.att) ? x.att : 0,
        correct: Number.isInteger(x.ok) ? x.ok : 0, unaided: Number.isInteger(x.unaided) ? x.unaided : 0,
      } : null).filter((x) => x && x.id)
    : [];
  out.due = Array.isArray(b.due) ? b.due.map(slug).filter(Boolean).slice(0, 3) : [];
  out.history = Array.isArray(b.history)
    ? b.history.slice(-10).map((h) => h && typeof h === "object" && (h.r === "t" || h.r === "u") && typeof h.x === "string"
        ? { who: h.r === "t" ? "teacher" : "learner", text: h.x.trim().slice(0, 400) } : null).filter((h) => h && h.text)
    : [];
  return out;
}

// Tani modu: ayni mesaji bizim talimat olmadan, sade bir istemle servise gonderir.
// Boylece ret bizim talimattan mi yoksa modelin kendisinden mi geliyor gorulur.
async function probe(prov, text) {
  if (!text) return null;
  try {
    const r = await fetch(prov.url, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + prov.key },
      body: JSON.stringify({
        model: prov.model,
        ...prov.extra,
        temperature: 0.6,
        max_tokens: 150,
        messages: [
          { role: "system", content: "You are a friendly conversation partner for an adult who is learning German. Reply in 1-2 short German sentences." },
          { role: "user", content: text },
        ],
      }),
      signal: AbortSignal.timeout(9000),
    });
    if (!r.ok) return { http: r.status };
    const d = await r.json();
    const c = d && d.choices && d.choices[0];
    return {
      finish: (c && c.finish_reason) || null,
      text: String((c && c.message && c.message.content) || "").slice(0, 300),
    };
  } catch (e) {
    return { error: (e && e.name) || "error" };
  }
}

// ---- Akışlı serbest sohbet: cevap cümle cümle gönderilir (SSE), istemci ilk cümleyi hemen seslendirir. ----
const ABBR = /(\b\d+|\b(z\.B|bzw|usw|ca|Dr|Hr|Fr|Nr|vs|etc|Prof|St|bkz|Sn|vb|örn))\.$/i;
function cleanSpoken(t) {
  return String(t).replace(/[*_`#>~]+/g, "").replace(/^\s*(Lena|Assistant)\s*:\s*/i, "").replace(/\s+/g, " ").trim().slice(0, 320);
}
// Biriken metinden tamamlanmış cümleleri ayırır. ilk=true: henüz hiçbir şey gönderilmedi (ilk parça virgülde de bölünebilir).
function takeSentences(buf, ilk) {
  const out = [];
  let start = 0, m;
  const re = /[.!?…]+["'”’)\]]*(?=\s)/g;
  while ((m = re.exec(buf))) {
    const end = m.index + m[0].length;
    const cand = buf.slice(start, end).trim();
    if (m[0] === "." && ABBR.test(cand)) continue;
    if (cand.length < 12) continue;   // çok kısa: sonrakiyle birleşsin
    out.push(cand);
    start = end;
  }
  let rest = buf.slice(start);
  if (ilk && !out.length) {   // ilk parçayı erken başlat: uzun cümlede ilk virgülde böl
    const k = /[,;:]\s/.exec(rest.slice(34));
    if (k) {
      const cut = 34 + k.index + 1;
      out.push(rest.slice(0, cut).trim());
      rest = rest.slice(cut);
    }
  }
  return { out, rest: rest.replace(/^\s+/, "") };
}

// Etiketli (eğitmen) akış: [TR]/[DE] etiketi hem cümleyi böler hem dili belirler.
const TAG = /\[(TR|DE)\]/i;
function takeTagged(pending, cur, ilk, final) {
  const segs = [];
  for (;;) {
    const m = TAG.exec(pending);
    if (m) {
      const before = pending.slice(0, m.index);
      if (before.trim()) {
        const t = takeSentences(before + " ", ilk && !segs.length);
        t.out.forEach((x) => segs.push({ l: cur, t: x }));
        if (t.rest.trim()) segs.push({ l: cur, t: t.rest });
      }
      cur = m[1].toLowerCase();
      pending = pending.slice(m.index + m[0].length);
      continue;
    }
    let hold = "";
    const k = pending.lastIndexOf("[");
    if (!final && k >= 0 && pending.length - k <= 3) { hold = pending.slice(k); pending = pending.slice(0, k); }   // "[", "[T" gibi yarım etiketi bekle
    const t = takeSentences(pending, ilk && !segs.length);
    t.out.forEach((x) => segs.push({ l: cur, t: x }));
    return { segs, rest: t.rest + hold, cur };
  }
}

async function streamFree(res, body, provs, sysPrompt, userMsg, dbg) {
  const tagged = body.mode === "trainer";
  const t0 = Date.now();
  const deadline = t0 + 28000;
  const tried = [];
  let started = false, nSent = 0, lastErr = "empty_reply", lastStatus = 0;
  const send = (o) => { res.write("data: " + JSON.stringify(o) + "\n\n"); };
  const begin = () => {
    if (started) return;
    started = true;
    res.writeHead(200, { "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-cache, no-transform", "X-Accel-Buffering": "no" });
    if (res.flushHeaders) res.flushHeaders();
  };
  for (let i = 0; i < provs.length; i++) {
    const prov = provs[i];
    const isLast = i === provs.length - 1;
    const left = deadline - Date.now();
    if (left < 3000) break;
    const ctrl = new AbortController();
    let timer = setTimeout(() => ctrl.abort(), isLast ? left : Math.min(left - 8000, 13000));   // ilk cümle için süre sınırı
    try {
      const r = await fetch(prov.url, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bearer " + prov.key },
        body: JSON.stringify({
          model: prov.model, ...prov.extra, ...(body.mode === "news" ? NEWS_EXTRA() : {}),
          temperature: 0.8, max_tokens: tagged ? 340 : (body.mode === "news" ? Math.max(STYLE_TOKENS[body.style], 320) : DE_ONLY.includes(body.mode) ? Math.max(STYLE_TOKENS[body.style], 240) : STYLE_TOKENS[body.style]), stream: true,
          messages: [{ role: "system", content: sysPrompt }, { role: "user", content: userMsg }],
        }),
        signal: ctrl.signal,
      });
      if (!r.ok) {
        clearTimeout(timer);
        lastStatus = r.status; lastErr = "upstream";
        let snippet = "";
        try { snippet = (await r.text()).slice(0, 300); } catch (e) { /* yoksay */ }
        console.error("llm stream http " + r.status + " via=" + prov.name + " " + snippet);
        tried.push(prov.name + ":http" + r.status);
        if (r.status === 429 && isLast) return res.status(429).json({ error: "upstream", status: 429 });
        continue;
      }
      const dec = new TextDecoder();
      let sse = "", pending = "", full = "", finish = null, got = false, refused = false, ttft = 0, curLang = "tr";
      const emit = (sent, lang) => {
        const t = cleanSpoken(sent);
        if (!t) return true;
        if (!started && !isLast && looksRefused(t)) return false;   // ilk cümle ret: çıktı vermeden yedeğe geç
        begin(); send(lang ? { s: t, l: lang } : { s: t }); nSent++; full += (full ? " " : "") + t;
        return true;
      };
      outer:
      for await (const chunk of r.body) {
        sse += dec.decode(chunk, { stream: true });
        let nl;
        while ((nl = sse.indexOf("\n")) >= 0) {
          const line = sse.slice(0, nl).trim(); sse = sse.slice(nl + 1);
          if (!line.startsWith("data:")) continue;
          const d = line.slice(5).trim();
          if (d === "[DONE]") continue;
          let j; try { j = JSON.parse(d); } catch (e) { continue; }
          const ch = j && j.choices && j.choices[0];
          if (!ch) continue;
          if (ch.finish_reason) finish = ch.finish_reason;
          if (ch.delta && ch.delta.refusal && !started && !isLast) { refused = true; break outer; }
          const piece = ch.delta && typeof ch.delta.content === "string" ? ch.delta.content : "";
          if (!piece) continue;
          if (!got) { got = true; ttft = Date.now() - t0; clearTimeout(timer); timer = setTimeout(() => ctrl.abort(), Math.max(1000, deadline - Date.now())); }
          pending += piece;
          if (tagged) {
            const t = takeTagged(pending, curLang, nSent === 0, false);
            pending = t.rest; curLang = t.cur;
            for (const sg of t.segs) { if (!emit(sg.t, sg.l)) { refused = true; break outer; } }
          } else {
            const t = takeSentences(pending, nSent === 0);
            pending = t.rest;
            for (const sent of t.out) { if (!emit(sent)) { refused = true; break outer; } }
          }
        }
      }
      clearTimeout(timer);
      if (!refused && pending.trim()) {
        if (tagged) {
          const t = takeTagged(pending, curLang, nSent === 0, true);
          for (const sg of t.segs) { if (!emit(sg.t, sg.l)) { refused = true; break; } }
          if (!refused && t.rest.trim() && !emit(t.rest, t.cur)) refused = true;
        } else if (!emit(pending)) refused = true;
      }
      if (!refused && finish === "content_filter" && !started && !isLast) refused = true;
      if (refused) { tried.push(prov.name + ":refused"); lastErr = "refused"; console.error("llm stream refused via=" + prov.name); try { ctrl.abort(); } catch (e) { /* yoksay */ } continue; }
      if (!nSent) { tried.push(prov.name + ":empty"); lastErr = "empty_reply"; console.error("llm stream empty via=" + prov.name); continue; }
      console.log("llm stream ok via=" + prov.name + " ttft=" + ttft + " ms=" + (Date.now() - t0) + " sents=" + nSent);
      const done = { done: true };
      if (dbg) done.debug = { ms: Date.now() - t0, finish, refusal: null, raw: full.slice(0, 500), via: prov.name, tried };
      send(done);
      return res.end();
    } catch (e) {
      clearTimeout(timer);
      lastErr = "timeout_or_network";
      tried.push(prov.name + ":" + ((e && e.name) || "error"));
      console.error("llm stream error via=" + prov.name + " " + (e && e.name));
      if (started) {   // yarım kaldı: eldeki cümleler geçerli, istemci onlarla devam eder
        try { send({ err: lastErr }); res.end(); } catch (e2) { /* yoksay */ }
        return;
      }
    }
  }
  if (started) { try { res.end(); } catch (e) { /* yoksay */ } return; }
  const errOut = { error: lastErr, status: lastStatus };
  if (dbg) errOut.debug = { via: provs[provs.length - 1].name, tried };
  return res.status(lastErr === "timeout_or_network" ? 504 : 502).json(errOut);
}

module.exports = async function handler(req, res) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ error: "method_not_allowed" });
  }
  if (!require("../lib/auth").guard(req, res)) return;

  let provs = llm.chain();
  if (!provs.length) return res.status(500).json({ error: "no_key" });

  const origin = req.headers.origin;
  if (origin) {
    let ok = false;
    try { ok = new URL(origin).host === req.headers.host; } catch (e) { ok = false; }
    if (!ok) return res.status(403).json({ error: "forbidden" });
  }

  const raw = req.body && typeof req.body === "object" ? req.body : {};
  const body = cleanBody(raw);
  if (!body) return res.status(400).json({ error: "bad_request" });
  if (body.adult) provs = provs.slice().reverse();   // 18+ açıksa sıra tersine: önce Venice, DeepSeek yedek
  if (body.mode === "news") {   // internet araması yalnızca DeepSeek'te var: Venice'e düşülmez (haber uydurmasın)
    provs = provs.filter((p) => p.name === "deepseek");
    if (!provs.length) return res.status(503).json({ error: "no_key" });
  }
  const dbg = raw.debug === true;
  const probeP = dbg && raw.stream !== true && !body.start && !body.hint ? probe(provs[0], body.learner) : null;
  let lastDbg = null;

  const ctx = {
    start: body.start,
    hint_requested: body.hint,
    learner_latest_message: body.learner,
    response_time_ms: body.ms,
    current_phase: body.phase,
    focus: body.focus,
    parent: body.parent,
    target: body.target,
    memo: body.memo,
    counts: body.counts,
    difficulty: body.difficulty,
    profile: body.profile,
    due: body.due,
    history: body.history,
  };
  if (body.free) {   // serbest sohbette (son 6 mesaj yeter)
    ctx.history = (ctx.history || []).slice(-6);
    // serbest sohbette profil, odak, alistirma bilgisi gerekmez: daha az token, daha hizli cevap
    ctx.focus = ctx.parent = ctx.target = ctx.memo = ctx.counts = ctx.difficulty = ctx.profile = ctx.due = undefined;
    ctx.current_phase = undefined; ctx.hint_requested = undefined; ctx.response_time_ms = undefined;
  }
  const plain = raw.stream === true && body.free && !body.hint;   // akışlı serbest sohbet: düz metin cevap
  const userMsg = body.free
    ? (body.start
      ? (plain && body.mode === "trainer"
        ? "SESSION START. Greet him in one short [TR] line, say that you will practice level " + body.level + " together, then give the first [TR] task. Context: " + JSON.stringify(ctx)
        : body.mode === "roleplay"
        ? "SESSION START. Open the scene right away in character, as the real person would: a short greeting and your first question or remark, in German. Do not announce an exercise. Context: " + JSON.stringify(ctx)
        : body.mode === "interview"
        ? "SESSION START. Greet him, introduce yourself as the interviewer in one short German sentence, and ask which position he is applying for. Context: " + JSON.stringify(ctx)
        : body.mode === "custom"
        ? "SESSION START. Begin the conversation now, fully in the role and style from his instructions. If they say how to open, do that; otherwise open with one short natural line in character. Context: " + JSON.stringify(ctx)
        : body.mode === "news"
        ? "SESSION START. Search the web for one interesting current news story from Germany or Turkey, tell it in two or three short simple sentences with the source named, and ask what he thinks. Context: " + JSON.stringify(ctx)
        : "SESSION START. Greet the user casually in one short sentence and ask how they are. Context: " + JSON.stringify(ctx))
      : "Context: " + JSON.stringify(ctx) + "\nThe last history entry is the user's latest message. Reply with " + (plain ? "only the words you say aloud." : "the JSON."))
    : body.start
    ? "SESSION START. Open with a natural friendly question about the learner's life (no topic announcement). If due skills exist, weave one in naturally. Context: " + JSON.stringify(ctx)
    : "Context: " + JSON.stringify(ctx) + "\nThe last history entry is the learner's latest message. Reply with the JSON.";

  const sysPrompt = body.free ? freePrompt(body.lena, body.style, plain, body.name, body.mode, body.level, body.scenario, body.custom) : SYSTEM + (body.tr ? "" : NO_TR);
  if (body.mode === "news" && !plain) return res.status(400).json({ error: "stream_required" });
  if (plain) return streamFree(res, body, provs, sysPrompt, userMsg, dbg);
  const mkPayload = function (prov) {
    return JSON.stringify({
      model: prov.model,
      ...prov.extra,
      temperature: body.free ? 0.8 : 0.6,
      max_tokens: body.free ? STYLE_TOKENS[body.style] : 500,
      response_format: { type: "json_object" },
      messages: [{ role: "system", content: sysPrompt }, { role: "user", content: userMsg }],
    });
  };

  // Sırayla dener: DeepSeek; hata, zaman aşımı ya da ret olursa Venice. Toplam süre 30 sn işlev sınırının altında kalır.
  let lastErr = "empty_reply", lastStatus = 0;
  const t0 = Date.now();
  const deadline = t0 + 28000;
  const tried = [];
  outer:
  for (let i = 0; i < provs.length; i++) {
    const prov = provs[i];
    const isLast = i === provs.length - 1;
    for (let attempt = 0; attempt < (isLast ? 2 : 1); attempt++) {
      const left = deadline - Date.now();
      if (left < 3000) break outer;
      try {
        const r = await fetch(prov.url, {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: "Bearer " + prov.key },
          body: mkPayload(prov),
          signal: AbortSignal.timeout(isLast ? left : Math.min(left - 8000, 13000)),   // ilk servise sınırlı süre: yedeğe zaman kalsın
        });
        if (!r.ok) {
          lastStatus = r.status;
          lastErr = "upstream";
          let snippet = "";
          try { snippet = (await r.text()).slice(0, 300); } catch (e) { /* yoksay */ }
          console.error("llm http " + r.status + " via=" + prov.name + " " + snippet);
          lastDbg = { http: r.status, raw: snippet, via: prov.name, tried };
          tried.push(prov.name + ":http" + r.status);
          if (r.status === 429 && isLast) return res.status(429).json({ error: "upstream", status: 429 });
          if (r.status >= 400 && r.status < 500) break;   // bu serviste olmaz, sıradakine geç
          continue;
        }
        const data = await r.json();
        const ch0 = data && data.choices && data.choices[0];
        const content = ch0 && ch0.message && ch0.message.content;
        console.log("llm ok via=" + prov.name + " ms=" + (Date.now() - t0));
        lastDbg = {
          ms: Date.now() - t0,
          finish: (ch0 && ch0.finish_reason) || null,
          refusal: (ch0 && ch0.message && ch0.message.refusal) || null,
          raw: typeof content === "string" ? content.slice(0, 500) : null,
          via: prov.name,
          tried,
        };
        const filtered = (ch0 && ch0.finish_reason === "content_filter") || (ch0 && ch0.message && ch0.message.refusal);
        if (filtered && !isLast) { tried.push(prov.name + ":filter"); lastErr = "refused"; console.error("llm refused via=" + prov.name + " (filter)"); break; }
        if (typeof content !== "string" || !content.trim()) { lastErr = "empty_reply"; tried.push(prov.name + ":empty"); console.error("llm empty content via=" + prov.name); continue; }
        let parsed;
        try { parsed = JSON.parse(content); } catch (e) { lastErr = "bad_json"; tried.push(prov.name + ":json"); console.error("llm non-json content via=" + prov.name); continue; }
        const out = cleanTurn(parsed, body);
        if (!out) { lastErr = "bad_turn"; tried.push(prov.name + ":turn"); console.error("llm bad turn via=" + prov.name); continue; }
        if (!isLast && looksRefused((out.say || []).map(function (g) { return g && g.text; }).join(" "))) {
          tried.push(prov.name + ":refused"); lastErr = "refused";
          console.error("llm refused via=" + prov.name + " (text)");
          break;   // aynı isteği sıradaki servise gönder
        }
        if (dbg) out.debug = Object.assign({}, lastDbg, { tried, probe: probeP ? await probeP : null });
        return res.status(200).json(out);
      } catch (e) {
        lastErr = "timeout_or_network";
        tried.push(prov.name + ":" + ((e && e.name) || "error"));
        console.error("llm fetch error via=" + prov.name + " " + (e && e.name));
        if (e && e.name === "TimeoutError") break;   // aynı serviste ikinci deneme süreyi aşar
      }
    }
  }
  const errOut = { error: lastErr, status: lastStatus };
  if (dbg) errOut.debug = Object.assign({}, lastDbg, { tried, probe: probeP ? await probeP : null });
  return res.status(lastErr === "timeout_or_network" ? 504 : 502).json(errOut);
};
