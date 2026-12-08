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
- `api/translate.js`, `api/tutor.js`, `api/pattern.js`: DeepSeek'i çağıran sunucu fonksiyonları

## Gizli anahtarlar ve şifre

Bunlar koda yazılmaz. Vercel > Project > Settings > Environment Variables bölümünde durur:

- `DEEPSEEK_API_KEY`: DeepSeek anahtarı
- `APP_PASSWORD`: sitenin ortak şifresi. Değiştirmek için değeri güncelle ve yeniden deploy et. Eski şifreyle açılmış tarayıcılar şifre ekranına döner.

Şifre ekranı `gate.js`, kontrol `lib/auth.js` ve `api/login.js` içindedir.
