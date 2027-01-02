// UMAY gozluk hoparloru: TCP 82 dinleyicisi. Ayni anda tek telefon. Hem ESP32'de (lwIP) hem Linux'ta derlenir.
#pragma once
#ifdef ARDUINO
#include <lwip/sockets.h>
#else
#include <arpa/inet.h>
#include <netinet/in.h>
#include <netinet/tcp.h>
#include <sys/select.h>
#include <sys/socket.h>
#include <unistd.h>
#endif
#include "hoparlor_cekirdek.h"

static const uint32_t HOPARLOR_SESSIZ_MS = 3500;        // telefon her saniye yoklar; bu kadar susarsa gitmis sayilir

static bool hoparlorYaz(int s, const void *d, size_t n) {
  return send(s, d, n, MSG_DONTWAIT | MSG_NOSIGNAL) == (ssize_t)n;      // 9 bayt sigmiyorsa telefon okumuyordur
}

// Donmez (dinleyici acilamazsa doner). simdi: milisaniye sayaci.
static void hoparlorAg(HoparlorCekirdek &c, uint16_t port, uint32_t (*simdi)()) {
  int d = socket(AF_INET, SOCK_STREAM, 0);
  if (d < 0) return;
  int bir = 1;
  setsockopt(d, SOL_SOCKET, SO_REUSEADDR, &bir, sizeof bir);
  sockaddr_in a;
  memset(&a, 0, sizeof a);
  a.sin_family = AF_INET;
  a.sin_port = htons(port);
  a.sin_addr.s_addr = htonl(INADDR_ANY);
  if (bind(d, (sockaddr *)&a, sizeof a) || listen(d, 2)) { close(d); return; }

  int t = -1;                                            // bagli telefon
  uint32_t son = 0, bildir = 0;
  static uint8_t b[1460];
  for (;;) {
    fd_set r;
    FD_ZERO(&r);
    FD_SET(d, &r);
    if (t >= 0) FD_SET(t, &r);
    timeval bekle = { 0, 20000 };
    int n = select((t > d ? t : d) + 1, &r, nullptr, nullptr, &bekle);
    if (n < 0) { if (t >= 0) { close(t); t = -1; c.sifirla(); } continue; }
    bool kapat = false;
    if (t >= 0 && n > 0 && FD_ISSET(t, &r)) {
      ssize_t k = recv(t, b, sizeof b, 0);
      if (k > 0) { son = simdi(); kapat = !c.al(b, k); } else kapat = true;
    }
    if (t >= 0 && simdi() - son > HOPARLOR_SESSIZ_MS) kapat = true;
    if (t >= 0 && !kapat) {
      bool ilerleme = simdi() - bildir >= 100;
      if (ilerleme) bildir = simdi();
      uint8_t o[9];
      while (!kapat && c.ileti(o, ilerleme)) { if (o[0] == 'A') ilerleme = false; kapat = !hoparlorYaz(t, o, sizeof o); }
    }
    if (t >= 0 && kapat) { close(t); t = -1; c.sifirla(); }
    if (n > 0 && FD_ISSET(d, &r)) {
      int y = accept(d, nullptr, nullptr);
      if (y < 0) continue;
      if (t >= 0) { hoparlorYaz(y, "UMAYDOLU", 8); close(y); continue; }      // konusan sese baskasi giremez
      setsockopt(y, IPPROTO_TCP, TCP_NODELAY, &bir, sizeof bir);
      c.sifirla();
      if (!hoparlorYaz(y, "UMAYSES1", 8)) { close(y); continue; }
      t = y;
      son = bildir = simdi();
    }
  }
}
