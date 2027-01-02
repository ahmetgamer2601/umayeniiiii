// UMAY gozluk hoparloru: telefondan gelen sesi alan cekirdek.
// Arduino'ya bagli degildir; bilgisayarda test/esp/calistir.sh ile denenir.
//
// Baglanti (TCP 82). Kart baglanana "UMAYSES1" yazar; baska bir telefon bagliysa "UMAYDOLU" yazip kapatir.
// Telefon -> kart: tur(1) uzunluk(2, LE) veri
//   B: sira no(4) + ses duzeyi(1)   yeni soz, eskisini keser
//   P: 24 kHz 16 bit mono ses       E: soz bitti      S: hemen sus      K: buradayim
// Kart -> telefon: tur(1) sira no(4, LE) calinan ornek(4, LE)
//   A: su kadari calindi (soz surerken)   D: soz sonuna kadar calindi   K: buradayim
#pragma once
#include <math.h>
#include <stddef.h>
#include <stdint.h>
#include <string.h>
#include <mutex>

class HoparlorCekirdek {
public:
  static const int HIZ = 24000;
  static const size_t EN_UZUN = 4096;                  // tek iletide en cok veri
  static const int ONCE = HIZ * 12 / 100;              // calmaya baslamadan once 120 ms biriksin: takilma olmasin
  static const int DMA_PAYI = HIZ * 7 / 100;           // I2S tamponunda bekleyen ses; "bitti" bundan sonra denir

  void kur(int16_t *bellek, size_t ornek) {
    halka = bellek;
    boy = ornek;
    // 250 Hz altini kes (Butterworth): 14x20 mm hoparlor calamaz, yalnizca zorlanir
    const float w = 2.0f * 3.14159265f * 250.0f / HIZ, c = cosf(w), a = sinf(w) / 1.41421356f, a0 = 1 + a;
    b0 = (1 + c) / 2 / a0; b1 = -(1 + c) / a0; b2 = b0; a1 = -2 * c / a0; a2 = (1 - a) / a0;
  }

  void sifirla() {                                      // baglanti koptu ya da yeni baglandi
    std::lock_guard<std::mutex> k(kilit);
    durdur();
    basN = 0; kalan = 0; yazN = 0;
  }

  // Agdan gelen baytlar. Bozuk veri gelirse false: baglanti kapatilmali.
  bool al(const uint8_t *d, size_t n) {
    std::lock_guard<std::mutex> k(kilit);
    while (n) {
      if (basN < 3) {
        bas[basN++] = *d++; n--;
        if (basN < 3) continue;
        kalan = bas[1] | (size_t(bas[2]) << 8);
        yazN = 0;
        if (kalan > EN_UZUN || !gecerli(bas[0], kalan)) return false;
      } else {
        size_t m = n < kalan ? n : kalan;
        memcpy(veri + yazN, d, m);
        yazN += m; kalan -= m; d += m; n -= m;
      }
      if (kalan == 0) { isle(bas[0], yazN); basN = 0; }
    }
    return true;
  }

  // I2S icin n ornek verir; ses yoksa sessizlik. Ses varsa true.
  bool cek(int16_t *c, size_t n) {
    std::lock_guard<std::mutex> k(kilit);
    if (caliyor && !akiyor && (dolu >= (size_t)ONCE || bitti)) akiyor = true;
    size_t i = 0;
    if (akiyor) {
      for (; i < n && dolu; i++) {
        c[i] = isleOrnek(halka[okuma]);
        okuma = (okuma + 1) % boy;
        dolu--; calinan++;
      }
      if (!dolu && !bitti) akiyor = false;              // ag yetisemedi: yeniden birikmesini bekle
    }
    for (size_t j = i; j < n; j++) c[j] = 0;
    if (caliyor && bitti && !dolu) {
      sessiz += n - i;
      if (sessiz >= DMA_PAYI) { caliyor = false; akiyor = false; bitenVar = true; biten = no; bitenCalinan = calinan; }
    }
    return i > 0;
  }

  // Gonderilecek ileti (9 bayt) varsa doldurur. ilerleme: surmekte olan sozun durumu da istensin.
  bool ileti(uint8_t *o, bool ilerleme) {
    std::lock_guard<std::mutex> k(kilit);
    if (bitenVar) { bitenVar = false; yaz(o, 'D', biten, bitenCalinan); return true; }
    if (yokla) { yokla = false; yaz(o, 'K', no, calinan); return true; }
    if (ilerleme && caliyor) { yaz(o, 'A', no, calinan); return true; }
    return false;
  }

private:
  static constexpr float TAVAN = 0.75f, DIZ = 0.5f, ON_KAZANC = 1.5f;   // tavan: 5 V'ta 8 ohm icin en cok ~0,9 W (hoparlor 1 W)
  std::mutex kilit;
  int16_t *halka = nullptr;
  size_t boy = 0, okuma = 0, dolu = 0;
  uint8_t bas[3], veri[EN_UZUN];
  size_t basN = 0, kalan = 0, yazN = 0;
  uint32_t no = 0, calinan = 0, biten = 0, bitenCalinan = 0;
  int sessiz = 0;
  bool caliyor = false, akiyor = false, bitti = false, bitenVar = false, yokla = false;
  float kazanc = 1, b0, b1, b2, a1, a2, x1 = 0, x2 = 0, y1 = 0, y2 = 0;

  static bool gecerli(uint8_t t, size_t u) {
    switch (t) {
      case 'B': return u == 5;
      case 'P': return u > 0 && u % 2 == 0;
      case 'E': case 'S': case 'K': return u == 0;
      default: return false;
    }
  }
  static void yaz(uint8_t *o, char t, uint32_t a, uint32_t b) {
    o[0] = t;
    for (int i = 0; i < 4; i++) { o[1 + i] = a >> (8 * i); o[5 + i] = b >> (8 * i); }
  }
  void durdur() {
    dolu = okuma = 0; calinan = 0; sessiz = 0;
    caliyor = akiyor = bitti = bitenVar = yokla = false;
    x1 = x2 = y1 = y2 = 0;
  }
  void isle(uint8_t t, size_t n) {
    switch (t) {
      case 'B':
        durdur();
        no = veri[0] | (uint32_t(veri[1]) << 8) | (uint32_t(veri[2]) << 16) | (uint32_t(veri[3]) << 24);
        kazanc = veri[4] / 255.0f * ON_KAZANC;
        caliyor = true;
        break;
      case 'P':
        if (!caliyor || bitti) break;
        for (size_t i = 0; i + 1 < n && dolu < boy; i += 2) {      // telefon en cok 0,4 sn onden gonderir; tasarsa atilir
          halka[(okuma + dolu) % boy] = (int16_t)(veri[i] | (veri[i + 1] << 8));
          dolu++;
        }
        break;
      case 'E': if (caliyor) bitti = true; break;
      case 'S': durdur(); break;
      case 'K': yokla = true; break;
    }
  }
  int16_t isleOrnek(int16_t s) {
    const float x = s / 32768.0f, y = b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    x2 = x1; x1 = x; y2 = y1; y1 = y;
    float v = y * kazanc, m = fabsf(v);
    if (m > DIZ) m = DIZ + (TAVAN - DIZ) * (1 - 1 / (1 + (m - DIZ) / (TAVAN - DIZ)));   // yumusak sinir: cizirti yapmadan tavani asmaz
    return (int16_t)((v < 0 ? -m : m) * 32767);
  }
};
