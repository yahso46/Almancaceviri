# Almanca Dinleyici

Almanca konuşmayı canlı yazar, Türkçesini gösterir. Kalıp sekmesi 200 Almanca kalıbı sesle öğretir (günlük plan: yeni kalıp 20×, pekiştirme 15×, kilitleme 10×).

Site: https://almancaceviri.vercel.app

## Düzenleme

Bu depodaki bir dosyayı değiştirip `main` dalına kaydedersen Vercel siteyi kendiliğinden günceller (yaklaşık 10 saniye).

## Dosyalar

- `index.html`: sayfa, konuşma tanıma ve arayüz
- `kalip.js`: Kalıp sekmesi (günlük plan, mikrofonla doğrulama)
- `patterns.js`: 200 kalıp ve Türkçeleri
- `scenes.js`: kalıpların örnek cümleleri
- `scenes_tr.js`: örnek cümlelerin Türkçesi (Almanca kelime sırasıyla)
- `api/translate.js`, `api/tutor.js`, `api/pattern.js`: yapay zeka servisini (lib/llm.js) çağıran sunucu fonksiyonları
- `api/speak.js`: Deepgram ile Almanca seslendirme (Sohbet)
- `api/login.js`, `lib/auth.js`, `gate.js`: şifre ekranı ve kontrolü

## Gizli anahtarlar ve şifre

Bunlar koda yazılmaz. Vercel > Project > Settings > Environment Variables bölümünde durur:

- `DEEPGRAM_API_KEY`: Sohbet bölümündeki Lena'nın Almanca sesi (Deepgram Aura-2). Yoksa ya da hata verirse telefonun sesi okur. İsteğe bağlı `DEEPGRAM_VOICE`: ses seçimi, varsayılan `aura-2-elara-de` (kadın: elara, aurelia, lara, kara, viktoria; erkek: julius, fabian).
- Deepgram aynı anahtarla canlı konuşma tanımayı da yapar (Sohbet > "Konuşma tanıma" menüsü). Tarayıcıya gerçek anahtar gitmez: `/api/stt-token` kısa ömürlü geçici anahtar üretir (anahtarın geçici anahtar üretme izni olmalı).
- `GOOGLE_TTS_API_KEY`: İsteğe bağlı. Sohbette "Ses servisi" menüsünden WaveNet seçilirse Lena bu anahtarla konuşur (Google Cloud > Text-to-Speech API açık olmalı).
- `APP_PASSWORD`: sitenin ortak şifresi. Değiştirmek için değeri güncelle ve yeniden deploy et. Eski şifreyle açılmış tarayıcılar şifre ekranına döner.

Şifre ekranı `gate.js`, kontrol `lib/auth.js` ve `api/login.js` içindedir.

- `DEEPSEEK_API_KEY`: ana yapay zeka servisi (DeepSeek). Model `DEEPSEEK_MODEL` (varsayılan `deepseek-chat`). DeepSeek hata verirse, süre aşımına uğrarsa ya da cevabı reddederse aynı istek otomatik olarak aşağıdaki yedek servise gider. Anahtar silinirse yalnızca yedek servis kullanılır.
- `TUTOR_API_KEY`: yedek yapay zeka servisinin anahtarı (Venice). `TUTOR_API_URL` (varsayılan https://api.venice.ai/api/v1/chat/completions) ve `TUTOR_MODEL` (varsayılan `deepseek-v4-1-flash-1017-uncensored`) ile değiştirilebilir.
- Sohbet'te 3D avatar: `avatar/` klasörü (TalkingHead + three.js, modeller `avatar/CREDITS.md` dosyasındaki ticari olmayan lisanslarla). Gerçek ses ayrı çalar, avatar sadece ağız hareketi yapar.

**Simli (isteğe bağlı canlı video avatar):** Vercel > Environment Variables'a `SIMLI_API_KEY` ekle (Sensitive). İsteğe bağlı `SIMLI_FACE_ID` varsayılan yüz kimliğidir; Sohbet ayarlarından da girilebilir. Anahtar yalnızca sunucuda durur, tarayıcıya `/api/simli-token` ile kısa ömürlü oturum anahtarı gider.
