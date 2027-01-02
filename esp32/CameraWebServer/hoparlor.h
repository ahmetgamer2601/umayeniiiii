#pragma once
// MAX98357A baglantisi. 4-18 arasi pinler kameranin, 35-37 PSRAM'in, 38-40 SD kartin, 48 RGB LED'in; bu ucu bostur.
#define HOPARLOR_BCLK 42
#define HOPARLOR_LRC  41
#define HOPARLOR_DIN  1
#define HOPARLOR_PORT 82

void hoparlorBaslat();     // kart acilir acilmaz: iki notalik acilis sesi calar (kablo denemesi)
void hoparlorAgBaslat();   // Wi-Fi acildiktan sonra: telefondan ses beklemeye baslar
