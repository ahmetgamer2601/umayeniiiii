#include <Arduino.h>
#include "esp_camera.h"
#include <WiFi.h>

// ===========================
// Select camera model in board_config.h
// ===========================
#include "board_config.h"
#include "ESP32_OV5640_AF.h"
#include "hoparlor.h"

// ===========================
// ESP32'nin kendi oluşturacağı Wi-Fi bilgileri
// ===========================
const char *ssid = "ESP32-Kamera";
const char *password = "12345678";

void startCameraServer();
void setupLedFlash();

// OV5640'in otomatik odagi: yazilimi sensore yuklenir ve surekli odaklama acilir. Lensi sabit modullerde etkisizdir.
OV5640 odak;
void odaklamayiBaslat(sensor_t *s) {
  if (!odak.start(s)) {
    Serial.println("Odak: sensor OV5640 degil, atlandi");
    return;
  }
  uint8_t a = odak.focusInit();
  uint8_t b = a == 0 ? odak.autoFocusMode() : 255;
  Serial.printf("Odak: yukleme %u, surekli odak %u, durum 0x%02x\n", a, b, odak.getFWStatus());
}

void setup() {
  Serial.begin(115200);
  Serial.setDebugOutput(true);
  Serial.println();
  Serial.println(psramFound() ? "PSRAM var" : "PSRAM YOK: Tools > PSRAM ayarini kontrol edin");
  hoparlorBaslat();  // kameradan once: kamera acilmasa da hoparlor denenebilsin

  camera_config_t config;
  config.ledc_channel = LEDC_CHANNEL_0;
  config.ledc_timer = LEDC_TIMER_0;
  config.pin_d0 = Y2_GPIO_NUM;
  config.pin_d1 = Y3_GPIO_NUM;
  config.pin_d2 = Y4_GPIO_NUM;
  config.pin_d3 = Y5_GPIO_NUM;
  config.pin_d4 = Y6_GPIO_NUM;
  config.pin_d5 = Y7_GPIO_NUM;
  config.pin_d6 = Y8_GPIO_NUM;
  config.pin_d7 = Y9_GPIO_NUM;
  config.pin_xclk = XCLK_GPIO_NUM;
  config.pin_pclk = PCLK_GPIO_NUM;
  config.pin_vsync = VSYNC_GPIO_NUM;
  config.pin_href = HREF_GPIO_NUM;
  config.pin_sccb_sda = SIOD_GPIO_NUM;
  config.pin_sccb_scl = SIOC_GPIO_NUM;
  config.pin_pwdn = PWDN_GPIO_NUM;
  config.pin_reset = RESET_GPIO_NUM;
  config.xclk_freq_hz = 24000000;  // OV5640: 20 MHz -> 22 fps, 24 MHz -> 26 fps (olculdu)
  config.frame_size = FRAMESIZE_SVGA;  // yayin boyutu: bellek gereksiz buyumesin
  config.pixel_format = PIXFORMAT_JPEG;  // for streaming
  //config.pixel_format = PIXFORMAT_RGB565; // for face detection/recognition
  config.grab_mode = CAMERA_GRAB_WHEN_EMPTY;
  config.fb_location = CAMERA_FB_IN_PSRAM;
  config.jpeg_quality = 12;
  config.fb_count = 1;

  // if PSRAM IC present, higher JPEG quality and more frame buffers
  //                      for larger pre-allocated frame buffer.
  if (config.pixel_format == PIXFORMAT_JPEG) {
    if (psramFound()) {
      config.jpeg_quality = 12;  // kalabalik sahnede kareler buyuyup yayini yavaslatmasin
      config.fb_count = 3;  // biri gonderilirken sensor bos bellek bulsun
      config.grab_mode = CAMERA_GRAB_LATEST;
    } else {
      // Limit the frame size when PSRAM is not available
      config.frame_size = FRAMESIZE_SVGA;
      config.fb_location = CAMERA_FB_IN_DRAM;
    }
  } else {
    // Best option for face detection/recognition
    config.frame_size = FRAMESIZE_240X240;
#if CONFIG_IDF_TARGET_ESP32S3
    config.fb_count = 2;
#endif
  }

#if defined(CAMERA_MODEL_ESP_EYE)
  pinMode(13, INPUT_PULLUP);
  pinMode(14, INPUT_PULLUP);
#endif

  // camera init
  esp_err_t err = esp_camera_init(&config);
  if (err != ESP_OK) {
    Serial.printf("Camera init failed with error 0x%x", err);
    return;
  }

  sensor_t *s = esp_camera_sensor_get();
  // initial sensors are flipped vertically and colors are a bit saturated
  if (s->id.PID == OV3660_PID) {
    s->set_vflip(s, 1);        // flip it back
    s->set_brightness(s, 1);   // up the brightness just a bit
    s->set_saturation(s, -2);  // lower the saturation
  }
  // Yayin boyutu yukarida config.frame_size ile ayarlanir

#if defined(CAMERA_MODEL_M5STACK_WIDE) || defined(CAMERA_MODEL_M5STACK_ESP32CAM)
  s->set_vflip(s, 1);
  s->set_hmirror(s, 1);
#endif

#if defined(CAMERA_MODEL_ESP32S3_EYE)
  if (s->id.PID == OV5640_PID) {
    // OV5640'ta vflip hizi 26 fps'den 14 fps'ye dusuruyor (olculdu). hmirror dusurmuyor; goruntu vflip'e gore 180 derece donuk olur, yazilar ayna olmaz.
    s->set_vflip(s, 0);
    s->set_hmirror(s, 1);
  } else {
    s->set_vflip(s, 1);
  }
#endif

// Setup LED FLash if LED pin is defined in camera_pins.h
#if defined(LED_GPIO_NUM)
  setupLedFlash();
#endif

  odaklamayiBaslat(s);

  // Kendi Wi-Fi ağını (Access Point) başlat
  WiFi.softAP(ssid, password);
  WiFi.setTxPower(WIFI_POWER_15dBm);  // kapsama icin 8.5 dBm yerine
  WiFi.setSleep(false);

  Serial.println("");
  Serial.println("Kamera Wi-Fi agi basariyla acildi!");

  startCameraServer();
  hoparlorAgBaslat();

  Serial.print("Camera Ready! Use 'http://");
  Serial.print(WiFi.softAPIP());
  Serial.println("' to connect");
}

void loop() {
  // Do nothing. Everything is done in another task by the web server
  delay(10000);
}