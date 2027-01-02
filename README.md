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
| Sesi gözlükten ver / telefondan ver | Umay'ın sesinin çıktığı yeri değiştirir |
| Kendini tanıt | Sesli tanıtım |

Büyük düğme: boştayken dinler, UMAY konuşurken susturur, dinlerken vazgeçer.

## Gözlük hoparlörü (ESP32-S3 + MAX98357A)
Telefon gözlüğün Wi-Fi'ına (`ESP32-Kamera`) bağlıyken Umay gözlükteki hoparlörden konuşur. Bağlantı yoksa ya da söz sırasında koparsa ses telefondan sürer. Ses düzeyini telefonun medya sesi belirler.

| MAX98357A | ESP32-S3 |
|---|---|
| VIN | 5V |
| GND | GND |
| BCLK | 42 |
| LRC | 41 |
| DIN | 1 |
| SD, GAIN | boş |

Hoparlörün iki ucu yalnızca kartın `+` ve `-` çıkışına gider; GND'ye bağlanmaz. Kameranın kullandığı 4-18 arası pinler kullanılamaz. Pinler `esp32/CameraWebServer/hoparlor.h` içindedir.

Kart açılınca iki notalık ses çalar: duyuluyorsa kablolar doğrudur. `CameraWebServer.ino` yüklenirken Tools > PSRAM: OPI PSRAM, Partition Scheme: Custom seçilir (ESP32 paketi 3.x).

> Wi-Fi şifresi `CameraWebServer.ino` içinde herkese açık durur. Gözlüğü gerçek kullanıma vermeden önce değiştirin; şifreyi bilen biri kamerayı izleyebilir.

## Dosyalar
- `umay-nlu.js` komut anlama (çevrimdışı) · `voice-cmd.js` konuşma akışı · `umay-lines.js` hazır cümleler · `umay-ui.js`, `style.css` arayüz
- `native/UmayNav.java` navigasyon mantığı · `UmayRoute.java` yer arama ve rota (OpenStreetMap) · `UmayVad.java` konuşma algılama · `UmayService.java` kamera ve uyarılar
- `native/UmaySes.java`, `UmayEspLink.java` gözlük hoparlörüne ses gönderme · `esp32/CameraWebServer/hoparlor*` karttaki karşılığı

## Geliştirme
- `npm test` komut anlama testleri ve eksik ses kontrolü
- `npm run sesler` hazır bir cümle değişince doğal sesini yeniden üretir (ffmpeg ve playwright gerekir)
- `node test/ui.test.cjs` arayüzü sahte telefonla dener
- `bash test/esp/calistir.sh` gözlük hoparlörünü kart olmadan dener: telefonun ses kodunu kartın gerçek koduyla konuşturur (g++ ve JDK gerekir)
- `bash test/java/tts.sh <onnxruntime-1.16.3.jar>` yerel ses motorunu tarayıcı motoruyla karşılaştırır ve süresini ölçer
