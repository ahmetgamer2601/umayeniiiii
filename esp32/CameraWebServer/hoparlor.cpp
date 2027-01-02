#include <Arduino.h>
#include <ESP_I2S.h>
#include "hoparlor.h"
#include "hoparlor_ag.h"

static I2SClass i2s;
static HoparlorCekirdek cekirdek;
static bool hazir = false;

static void yaz(const int16_t *m, size_t n) {
  int16_t st[480];                                      // MAX98357A iki kanalin ortalamasini calar
  for (size_t i = 0; i < n; i++) st[2 * i] = st[2 * i + 1] = m[i];
  i2s.write((uint8_t *)st, n * 4);                      // tampon dolunca bekler: calma hizini bu belirler
}

static void nota(float hz, int ms) {
  int16_t m[240];
  const int N = HoparlorCekirdek::HIZ / 1000 * ms;
  for (int i = 0; i < N; i += 240) {
    for (int j = 0; j < 240; j++) {
      int k = i + j;
      float z = max(0.0f, min(1.0f, min(k / 240.0f, (N - k) / 480.0f)));   // tik sesi olmasin
      m[j] = (int16_t)(8000 * z * sinf(2.0f * PI * hz * k / HoparlorCekirdek::HIZ));
    }
    yaz(m, 240);
  }
}

static void calGorev(void *) {
  nota(660, 130);
  nota(880, 180);
  int16_t m[240];
  for (;;) { cekirdek.cek(m, 240); yaz(m, 240); }       // 10 ms'lik parcalar
}

static uint32_t simdi() { return millis(); }

static void agGorev(void *) {
  for (;;) {
    hoparlorAg(cekirdek, HOPARLOR_PORT, simdi);
    Serial.println("Hoparlor: port acilamadi, yeniden denenecek");
    delay(2000);
  }
}

void hoparlorBaslat() {
  size_t n = HoparlorCekirdek::HIZ;                     // 1 sn
  int16_t *b = psramFound() ? (int16_t *)ps_malloc(n * 2) : nullptr;
  if (!b) { n = HoparlorCekirdek::HIZ * 6 / 10; b = (int16_t *)malloc(n * 2); }
  if (!b) { Serial.println("Hoparlor: bellek yok"); return; }
  cekirdek.kur(b, n);
  i2s.setPins(HOPARLOR_BCLK, HOPARLOR_LRC, HOPARLOR_DIN);
  if (!i2s.begin(I2S_MODE_STD, HoparlorCekirdek::HIZ, I2S_DATA_BIT_WIDTH_16BIT, I2S_SLOT_MODE_STEREO)) {
    Serial.println("Hoparlor: I2S acilamadi");
    return;
  }
  hazir = xTaskCreatePinnedToCore(calGorev, "hoparlor", 4096, nullptr, 10, nullptr, 1) == pdPASS;
  Serial.printf("Hoparlor: %s (BCLK %d, LRC %d, DIN %d)\n", hazir ? "hazir" : "gorev acilamadi", HOPARLOR_BCLK, HOPARLOR_LRC, HOPARLOR_DIN);
}

void hoparlorAgBaslat() {
  if (hazir && xTaskCreatePinnedToCore(agGorev, "hoparlor_ag", 4096, nullptr, 8, nullptr, 1) != pdPASS) Serial.println("Hoparlor: ag gorevi acilamadi");
}
