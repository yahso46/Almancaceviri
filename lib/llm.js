// Tek yapay zeka servisi (OpenAI uyumlu). Anahtar yalnızca sunucuda durur: Vercel > TUTOR_API_KEY.
// Adres ve model TUTOR_API_URL / TUTOR_MODEL ile değiştirilebilir. DeepSeek kullanılmaz.
module.exports = function provider() {
  return {
    key: process.env.TUTOR_API_KEY || "",
    url: process.env.TUTOR_API_URL || "https://api.nsfwroleplay.cc/v1/chat/completions",
    model: process.env.TUTOR_MODEL || "uncensored",
  };
};
