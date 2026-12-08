// Yapay zeka servisleri (hepsi OpenAI uyumlu). Anahtarlar yalnızca sunucuda durur (Vercel > Environment Variables).
// Sıra: 1) DeepSeek (DEEPSEEK_API_KEY varsa; model DEEPSEEK_MODEL, varsayılan deepseek-chat)
//       2) Venice (TUTOR_API_KEY; adres TUTOR_API_URL, model TUTOR_MODEL)
// DeepSeek hata verirse, zaman aşımına uğrarsa ya da cevabı reddederse aynı istek Venice'e gider.
// DEEPSEEK_API_KEY silinirse yalnızca Venice kullanılır.

function deepseek() {
  const key = process.env.DEEPSEEK_API_KEY || "";
  if (!key) return null;
  return {
    name: "deepseek",
    key,
    url: process.env.DEEPSEEK_API_URL || "https://api.deepseek.com/chat/completions",
    model: process.env.DEEPSEEK_MODEL || "deepseek-chat",
    extra: {},
  };
}

function venice() {
  const key = process.env.TUTOR_API_KEY || "";
  if (!key) return null;
  const url = process.env.TUTOR_API_URL || "https://api.venice.ai/api/v1/chat/completions";
  return {
    name: "venice",
    key,
    url,
    model: process.env.TUTOR_MODEL || "deepseek-v4-1-flash-1017-uncensored",
    // Venice kendi sistem istemini araya katmasın: bizim talimat tek başına geçerli olsun.
    // Düşünme kapalı: model önce uzun düşünüp cevabı geciktiriyordu, bazen token bitip cevap boş kalıyordu.
    extra: /venice\.ai/.test(url)
      ? { venice_parameters: { include_venice_system_prompt: false, disable_thinking: true, strip_thinking_response: true } }
      : {},
  };
}

function chain() {
  return [deepseek(), venice()].filter(Boolean);
}

// Modelin "bunu yapamam" türü hazır ret cümlelerini yakalar (Almanca, Türkçe, İngilizce).
// Yanlış alarm olursa yalnızca ikinci servise bir istek daha gider.
const REFUSAL = new RegExp([
  "\\bi (can(no|')t|am unable to|won't) (help|assist|continue|engage|write|do|comply|provide|create|generate|fulfill|participate)",
  "\\bi'?m (sorry|unable)[^.]{0,40}\\b(can(no|')t|unable|not able)",
  "\\bi'?m not able to\\b",
  "\\bas an ai\\b",
  "\\bbeyond my (current )?scope\\b",
  "\\b(cannot|can't) (assist|help|continue|engage|comply|fulfill)\\b",
  "\\bagainst (my|the) (guidelines|policy|policies|rules)\\b",
  "\\binappropriate\\b",
  "\\bkann (ich )?(dir |dabei |dazu )*(da)?bei nicht helfen",
  "\\bdabei kann ich (dir )?nicht helfen",
  "\\b(das|dazu|darauf) kann ich (dir )?(leider )?nicht (antworten|eingehen|helfen|schreiben|machen|tun)",
  "\\btut mir leid,? aber\\b",
  "\\bentschuldigung,? aber\\b",
  "\\bich kann (das |dies )?(leider )?nicht (tun|machen|schreiben|fortsetzen|weiterf)",
  "\\bich darf (das |dazu )?nicht\\b",
  "yardımcı olamam",
  "yardım edemem",
  "bunu yapamam",
  "devam edemem",
  "buna cevap veremem",
  "üzgünüm,? (ama|fakat|ancak)",
  "uygunsuz",
  "kuralların(a|ım) aykırı",
].join("|"), "i");

function looksRefused(text) {
  return typeof text === "string" && REFUSAL.test(text);
}

module.exports = chain;
module.exports.chain = chain;
module.exports.looksRefused = looksRefused;
