package com.umay.gozluk;

import android.content.Context;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.NetworkRequest;
import android.net.wifi.WifiManager;

import java.net.InetSocketAddress;
import java.net.Socket;

/** Gözlükteki ESP32-S3 kamerasına Wi-Fi'den bağlanır, koparsa yeniden dener ve hep en yeni kareyi saklar. */
final class UmayEspCam {

    // ESP32'nin kendi ağındaki sabit adresi (WiFi.softAP) ve CameraWebServer'ın yayın kapısı
    static final String HOST = "192.168.4.1";
    static final int PORT = 81;
    static final String PATH = "/stream";

    volatile String state = "ESP32 aranıyor";

    private final ConnectivityManager cm;
    private final WifiManager wm;
    private final Object lock = new Object();
    private ConnectivityManager.NetworkCallback cb;
    private WifiManager.WifiLock wifiLock;
    private volatile Network net;
    private volatile Socket sock;
    private volatile boolean closed = false;
    private byte[] latest;

    UmayEspCam(Context c) {
        cm = (ConnectivityManager) c.getSystemService(Context.CONNECTIVITY_SERVICE);
        wm = (WifiManager) c.getApplicationContext().getSystemService(Context.WIFI_SERVICE);
    }

    void start() {
        // ESP32 ağında internet yok; Android böyle bir ağa varsayılan olarak trafik vermeyebilir. Bu yüzden soketi doğrudan Wi-Fi ağı üzerinden açarız.
        NetworkRequest req = new NetworkRequest.Builder()
            .addTransportType(NetworkCapabilities.TRANSPORT_WIFI)
            .removeCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
            .build();
        cb = new ConnectivityManager.NetworkCallback() {
            @Override public void onAvailable(Network n) { net = n; }
            @Override public void onLost(Network n) { if (n.equals(net)) { net = null; closeSock(); } }
        };
        cm.requestNetwork(req, cb);
        try {                                         // ekran kapalıyken Wi-Fi uykuya geçip görüntüyü yavaşlatmasın
            wifiLock = wm.createWifiLock(WifiManager.WIFI_MODE_FULL_HIGH_PERF, "umay:esp32");
            wifiLock.setReferenceCounted(false);
            wifiLock.acquire();
        } catch (Exception e) { }
        Thread t = new Thread(new Runnable() { @Override public void run() { loop(); } }, "umay-esp32");
        t.start();
    }

    private void loop() {
        while (!closed) {
            Network n = net;
            if (n == null) {
                state = "Wi-Fi bağlı değil (ESP32-Kamera ağına bağlanın)";
                pause(500);
                continue;
            }
            Socket s = null;
            try {
                s = n.getSocketFactory().createSocket();
                sock = s;
                if (closed) return;
                s.connect(new InetSocketAddress(HOST, PORT), 4000);
                UmayMjpeg.read(s, HOST, PATH, 8000, 3000, new UmayMjpeg.Sink() {
                    @Override public void onJpeg(byte[] j) {
                        state = "ESP32 bağlı";
                        synchronized (lock) { latest = j; lock.notifyAll(); }      // işlenmemiş eski kare atılır: gecikme birikmez
                    }
                });
            } catch (Exception e) {
                state = "ESP32'ye ulaşılamıyor: " + (e.getMessage() == null ? e.getClass().getSimpleName() : e.getMessage());
            } finally {
                sock = null;
                try { if (s != null) s.close(); } catch (Exception e) { }
            }
            pause(700);
        }
    }

    /** En yeni işlenmemiş kare; waitMs içinde gelmezse null. */
    byte[] take(long waitMs) throws InterruptedException {
        synchronized (lock) {
            if (latest == null && !closed) lock.wait(waitMs);
            byte[] j = latest;
            latest = null;
            return j;
        }
    }

    private void pause(long ms) {
        try { Thread.sleep(ms); } catch (InterruptedException e) { }
    }

    private void closeSock() {
        final Socket s = sock;
        if (s == null) return;
        new Thread(new Runnable() { @Override public void run() { try { s.close(); } catch (Exception e) { } } }).start();   // ana iş parçacığında ağ işlemi yapılmaz
    }

    void close() {
        closed = true;
        try { if (cb != null) cm.unregisterNetworkCallback(cb); } catch (Exception e) { }
        try { if (wifiLock != null && wifiLock.isHeld()) wifiLock.release(); } catch (Exception e) { }
        closeSock();
        synchronized (lock) { lock.notifyAll(); }
    }
}
