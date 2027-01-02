// Bilgisayarda çalışan "kart": gerçek hoparlör kodu, I2S yerine dosyaya yazar. Kullanım: sahte_kart <port> <çıkış.raw>
#include <chrono>
#include <cstdio>
#include <cstdlib>
#include <thread>
#include "../../esp32/CameraWebServer/hoparlor_ag.h"
static HoparlorCekirdek c;
static uint32_t simdi() { return std::chrono::duration_cast<std::chrono::milliseconds>(std::chrono::steady_clock::now().time_since_epoch()).count(); }
int main(int n, char **a) {
  if (n < 3) return 2;
  static int16_t h[HoparlorCekirdek::HIZ];
  c.kur(h, HoparlorCekirdek::HIZ);
  std::thread([a] { hoparlorAg(c, atoi(a[1]), simdi); puts("port acilamadi"); exit(1); }).detach();
  FILE *f = fopen(a[2], "wb");
  auto t = std::chrono::steady_clock::now();
  for (;;) {
    int16_t m[240];
    c.cek(m, 240);
    fwrite(m, 2, 240, f);
    fflush(f);
    t += std::chrono::milliseconds(10);
    auto s = std::chrono::steady_clock::now();
    if (s > t + std::chrono::milliseconds(100)) t = s;      // dondurulup sürdürüldüyse aradaki süreyi hızlı çalma
    std::this_thread::sleep_until(t);
  }
}
