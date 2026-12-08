// Tek yapay zeka servisi (OpenAI uyumlu). Anahtar yalnızca sunucuda durur: Vercel > TUTOR_API_KEY.
// Adres ve model TUTOR_API_URL / TUTOR_MODEL ile değiştirilebilir. DeepSeek kullanılmaz.
module.exports = function provider() {
  const url = process.env.TUTOR_API_URL || "https://api.venice.ai/api/v1/chat/completions";
  return {
    key: process.env.TUTOR_API_KEY || "",
    url,
    model: process.env.TUTOR_MODEL || "deepseek-v4-1-flash-1017-uncensored",
    // Venice kendi sistem istemini araya katmasın: bizim talimat tek başına geçerli olsun.
    // Düşünme kapalı: model önce uzun düşünüp cevabı geciktiriyordu, bazen token bitip cevap boş kalıyordu.
    extra: /venice\.ai/.test(url)
      ? { venice_parameters: { include_venice_system_prompt: false, disable_thinking: true, strip_thinking_response: true } }
      : {},
  };
};
