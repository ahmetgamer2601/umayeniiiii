# UMAY 2.0

Görme engelliler için yapay zeka destekli yol arkadaşı (Android).

## APK alma
GitHub > Actions > **UMAY APK** > Run workflow. Bitince `umay-apk` dosyasını indirip telefona kurun.
Depo ayarlarında (Settings > Secrets > Actions) `GEMINI_API_KEY` ve isteğe bağlı `GROQ_API_KEY` olmalı.

> Anahtarlar APK'nın içine yazılır ve APK'yı eline geçiren biri çıkarabilir. APK'yı herkese açık paylaşmayın, anahtara günlük kota koyun. Mağazaya çıkmadan önce araya küçük bir sunucu konmalıdır.

## Komut örnekleri
| Söylenen | Yaptığı |
|---|---|
| Umay, tehdit modunu aç / kapat | Önünüzdeki nesneleri söylemeye başlar / susar |
| En yakın eczaneye gitmek istiyorum | Yeri bulur, onay ister, adım adım götürür |
| Ne kadar kaldı? · Navigasyonu kapat | Kalan mesafe ve sıradaki dönüş · yönlendirmeyi bitirir |
| Önümde ne var? · Bunu oku · Bu kaç lira? | Kameraya bakıp anlatır |
| Ahmet'i ara · Anneme mesaj gönder | Arar · mesaj atar |
| Kendini tanıt | Sesli tanıtım |

Büyük düğme: boştayken dinler, UMAY konuşurken susturur, dinlerken vazgeçer.

## Dosyalar
- `umay-nlu.js` komut anlama (çevrimdışı) · `voice-cmd.js` konuşma akışı · `umay-lines.js` hazır cümleler · `umay-ui.js`, `style.css` arayüz
- `native/UmayNav.java` navigasyon mantığı · `UmayRoute.java` yer arama ve rota (OpenStreetMap) · `UmayVad.java` konuşma algılama · `UmayService.java` kamera ve uyarılar

## Geliştirme
- `npm test` komut anlama testleri ve eksik ses kontrolü
- `npm run sesler` hazır bir cümle değişince doğal sesini yeniden üretir (ffmpeg ve playwright gerekir)
- `node test/ui.test.cjs` arayüzü sahte telefonla dener
- `bash test/java/tts.sh <onnxruntime-1.16.3.jar>` yerel ses motorunu tarayıcı motoruyla karşılaştırır ve süresini ölçer
