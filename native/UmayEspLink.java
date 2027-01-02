package com.umay.gozluk;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.Socket;
import java.net.SocketTimeoutException;
import java.util.Arrays;
import java.util.concurrent.LinkedBlockingDeque;
import java.util.concurrent.TimeUnit;

/**
 * UMAY: gözlükteki ESP32-S3 hoparlörüne ses gönderir (iletiler esp32/CameraWebServer/hoparlor_cekirdek.h içinde anlatılır).
 * Kullanıcı sesi duymadan kalmamalı: kart susarsa söz, kalan yerden telefonun hoparlöründe sürer.
 * Android'e bağlı değildir, test/esp/calistir.sh ile bilgisayarda gerçek kart koduna karşı denenir.
 */
final class UmayEspLink {
    static final int SR = 24000;
    private static final int AHEAD = SR * 4 / 10;      // en çok 0,4 sn önden: "sus" denince hemen susar
    private static final int PART = SR / 50;
    private static final long DEAD_MS = 1000, IDLE_DEAD_MS = 2500;      // söz sürerken / boştayken karttan hiç haber gelmemesi

    /** Kalan sesi çalacak telefon hoparlörü. */
    interface Phone {
        void write(short[] a, int off, int n) throws Exception;
        /** Yazılanlar sonuna kadar çalınınca döner. */
        void finish() throws Exception;
        void stop();
    }
    interface PhoneMaker { Phone open() throws Exception; }

    private final Socket sock;
    private final InputStream in;
    private final LinkedBlockingDeque<byte[]> out = new LinkedBlockingDeque<byte[]>();      // ağ yazımı tek iş parçacığında: çağıran hiç beklemez
    private final Object lock = new Object();
    private volatile boolean closed = false;
    private volatile long lastRx;
    private int curId = 0, played = 0;
    private boolean done = false;

    private static long now() { return System.nanoTime() / 1000000L; }

    /** Bağlı soketten kartı tanır; karşıdaki UMAY kartı değilse ya da meşgulse hata verir. */
    UmayEspLink(Socket s) throws IOException {
        sock = s;
        s.setSoTimeout(2500);
        s.setTcpNoDelay(true);
        s.setSendBufferSize(65536);
        in = s.getInputStream();
        byte[] h = new byte[8];
        for (int n = 0; n < 8;) { int k = in.read(h, n, 8 - n); if (k < 0) throw new IOException("kart bağlantıyı kapattı"); n += k; }
        String id = new String(h, "US-ASCII");
        if ("UMAYDOLU".equals(id)) throw new IOException("hoparlöre başka bir telefon bağlı");
        if (!"UMAYSES1".equals(id)) throw new IOException("bu cihaz UMAY gözlüğü değil");
        lastRx = now();
        start("umay-esp-yaz", new Runnable() { @Override public void run() { writer(); } });
        start("umay-esp-oku", new Runnable() { @Override public void run() { reader(); } });
    }

    private static void start(String name, Runnable r) { Thread t = new Thread(r, name); t.setDaemon(true); t.start(); }

    boolean alive() { return !closed && now() - lastRx < IDLE_DEAD_MS; }
    boolean isClosed() { return closed; }

    void close() {
        synchronized (lock) { if (closed) return; closed = true; lock.notifyAll(); }
        out.clear();
        out.add(new byte[0]);                          // yazıcıyı uyandırır
        start("umay-esp-kapat", new Runnable() { @Override public void run() { try { sock.close(); } catch (Exception e) { } } });      // ana iş parçacığında ağ işlemi yapılmaz
    }

    private static byte[] msg(char t, int n) { byte[] b = new byte[3 + n]; b[0] = (byte) t; b[1] = (byte) n; b[2] = (byte) (n >> 8); return b; }

    private void writer() {
        try {
            OutputStream o = sock.getOutputStream();
            long ping = now();
            while (!closed) {
                byte[] b = out.poll(250, TimeUnit.MILLISECONDS);
                if (b != null && b.length > 0) o.write(b);
                if (now() - ping >= 1000) { ping = now(); o.write(msg('K', 0)); }
            }
        } catch (Exception e) { }
        finally { close(); }
    }

    private void reader() {
        byte[] m = new byte[9];
        int n = 0;
        try {
            sock.setSoTimeout(500);
            while (!closed) {
                int k;
                try { k = in.read(m, n, 9 - n); }
                catch (SocketTimeoutException e) { if (!alive()) break; continue; }
                if (k < 0) break;
                lastRx = now();
                if ((n += k) < 9) continue;
                n = 0;
                int id = le(m, 1), p = le(m, 5);
                synchronized (lock) {
                    if (id == curId && id != 0 && (m[0] == 'A' || m[0] == 'D')) {
                        played = Math.max(played, p);
                        if (m[0] == 'D') done = true;
                    }
                    lock.notifyAll();
                }
            }
        } catch (Exception e) { }
        finally { close(); }
    }

    private static int le(byte[] b, int o) { return (b[o] & 255) | (b[o + 1] & 255) << 8 | (b[o + 2] & 255) << 16 | (b[o + 3] & 255) << 24; }

    /* ---------- tek söz ---------- */

    private static final Object TURN = new Object();
    private static Say turn = null;                    // gözlükten şu an konuşan

    /** Bir söz. write ve finish aynı iş parçacığından çağrılır; cancel her yerden. */
    static final class Say {
        private final UmayEspLink link;
        private final PhoneMaker maker;
        private final int prio, vol;
        private volatile boolean cancelled = false;
        private boolean began = false;
        private int id, sent = 0;
        private short[] kept = new short[SR * 4];      // kart koparsa telefonda sürdürmek için
        private int len = 0;
        private Resampler rs;
        private volatile Phone phone;

        /** link null olabilir (telefondan çalar). prio: büyük olan küçüğü keser, küçük olan büyüğün bitmesini bekler. vol: 0-255. */
        Say(UmayEspLink link, PhoneMaker maker, int prio, int vol) { this.link = link; this.maker = maker; this.prio = prio; this.vol = Math.max(0, Math.min(255, vol)); }

        /** 16 bit mono ses ekler, çalındıkça ilerler. Kesildiyse false. */
        boolean write(short[] a, int off, int n, int rate) throws Exception {
            if (rs == null || rs.from != rate) { if (rs != null) keep(rs.end()); rs = new Resampler(rate); }
            keep(rs.feed(a, off, n));
            pump();
            return !cancelled;
        }

        /** Sözün sonuna kadar duyulmasını bekler. Sonuna kadar çaldıysa true, kesildiyse false. */
        boolean finish() throws Exception {
            try {
                if (rs != null) { keep(rs.end()); rs = null; }
                pump();
                if (!cancelled && phone == null && began) {
                    link.out.add(msg('E', 0));
                    synchronized (link.lock) {
                        while (!cancelled && !link.done && !link.lost()) link.lock.wait(50);
                        if (!cancelled && !link.done) lostNow();
                    }
                    pump();
                }
                if (!cancelled && phone != null) phone.finish();
                return !cancelled;
            } finally { close(); }
        }

        void cancel() {
            if (cancelled) return;
            cancelled = true;
            Phone p = phone;
            if (p != null) p.stop();
            synchronized (TURN) {
                if (turn == this && link != null) { link.out.clear(); link.out.add(msg('S', 0)); }
                TURN.notifyAll();
            }
            if (link != null) synchronized (link.lock) { link.lock.notifyAll(); }
        }

        boolean onPhone() { return phone != null; }

        /** Hata ya da bitiş: sıra başkasına geçer. */
        void close() {
            synchronized (TURN) { if (turn == this) turn = null; TURN.notifyAll(); }
            Phone p = phone;
            if (p != null) p.stop();
        }

        private void keep(short[] a) {
            if (len + a.length > kept.length) kept = Arrays.copyOf(kept, Math.max(kept.length * 2, len + a.length));
            System.arraycopy(a, 0, kept, len, a.length);
            len += a.length;
        }

        private void lostNow() {                       // link.lock içinde: duyulan yerin 0,1 sn gerisinden telefonda sür
            sent = Math.min(len, Math.max(0, link.played - SR / 10));
            began = false;
            link.close();
        }

        private boolean begin() throws InterruptedException {
            synchronized (TURN) {
                while (!cancelled && turn != null && turn.prio > prio) TURN.wait(200);
                if (cancelled) return false;
                if (turn != null) turn.cancel();
                turn = this;
                synchronized (link.lock) {
                    if (link.closed) return false;
                    id = link.curId = link.curId == Integer.MAX_VALUE ? 1 : link.curId + 1;
                    link.played = 0;
                    link.done = false;
                    link.lastRx = Math.max(link.lastRx, now() - DEAD_MS / 4);
                }
                byte[] b = msg('B', 5);
                for (int i = 0; i < 4; i++) b[3 + i] = (byte) (id >> (8 * i));
                b[7] = (byte) vol;
                link.out.add(b);
            }
            return began = true;
        }

        private void pump() throws Exception {
            while (sent < len && !cancelled) {
                if (phone == null && !began && (link == null || !link.alive() || !begin())) {
                    if (cancelled) return;
                    Phone p = maker.open();
                    phone = p;
                    if (cancelled) { p.stop(); return; }
                }
                if (phone != null) {
                    int n = Math.min(PART, len - sent);
                    phone.write(kept, sent, n);
                    sent += n;
                    continue;
                }
                int room;
                synchronized (link.lock) {
                    if (link.lost()) { lostNow(); continue; }
                    room = Math.min(len - sent, AHEAD - (sent - link.played));
                    if (room <= 0) { link.lock.wait(50); continue; }
                }
                int n = Math.min(PART, room);
                byte[] b = msg('P', 2 * n);
                for (int i = 0; i < n; i++) { b[3 + 2 * i] = (byte) kept[sent + i]; b[4 + 2 * i] = (byte) (kept[sent + i] >> 8); }
                synchronized (TURN) { if (!cancelled) link.out.add(b); }
                sent += n;
            }
        }
    }

    private boolean lost() { return closed || now() - lastRx > DEAD_MS; }

    /* ---------- örnekleme hızı çevirme (pencereli sinc, 24 kHz'e) ---------- */
    static final class Resampler {
        final int from;
        private final int up, down, half;
        private final float[][] taps;                  // her ara konum için süzgeç
        private float[] hist;
        private int have;                              // hist içindeki örnek sayısı
        private long pos = 0;                          // sıradaki çıkışın hist başına göre yeri (1/up örnek)

        Resampler(int from) {
            if (from < 4000 || from > 192000) throw new IllegalArgumentException("örnekleme hızı " + from);
            this.from = from;
            int g = gcd(from, SR);
            up = SR / g;
            down = from / g;
            double cut = Math.min(1, (double) SR / from) * 0.94;
            half = (int) Math.ceil(16 / cut);
            taps = new float[up][];
            hist = new float[2 * half + 4096];
            have = half;                               // başta sessizlik: gecikme olmasın
        }

        private static int gcd(int a, int b) { return b == 0 ? a : gcd(b, a % b); }

        private float[] taps(int ph) {
            if (taps[ph] != null) return taps[ph];
            float[] t = new float[2 * half];
            double cut = Math.min(1, (double) SR / from) * 0.94, sum = 0;
            for (int i = 0; i < t.length; i++) {
                double x = i - half + 1 - (double) ph / up, w = x / half;
                double s = x == 0 ? 1 : Math.sin(Math.PI * cut * x) / (Math.PI * cut * x);
                t[i] = (float) (Math.abs(w) >= 1 ? 0 : s * (0.42 + 0.5 * Math.cos(Math.PI * w) + 0.08 * Math.cos(2 * Math.PI * w)));
                sum += t[i];
            }
            for (int i = 0; i < t.length; i++) t[i] /= sum;
            return taps[ph] = t;
        }

        short[] feed(short[] a, int off, int n) {
            if (have + n > hist.length) hist = Arrays.copyOf(hist, have + n + 4096);
            for (int i = 0; i < n; i++) hist[have + i] = a[off + i];
            have += n;
            // çıkış c, hist[c + half] çevresinde 2*half örnek ister
            long last = (long) (have - 2 * half) * up;
            int cnt = last <= pos ? 0 : (int) ((last - pos + down - 1) / down);
            short[] o = new short[cnt];
            for (int k = 0; k < cnt; k++, pos += down) {
                int c = (int) (pos / up);
                float[] t = taps((int) (pos % up));
                float v = 0;
                for (int i = 0; i < t.length; i++) v += t[i] * hist[c + i + 1];
                o[k] = (short) Math.max(-32768, Math.min(32767, Math.round(v)));
            }
            int drop = (int) Math.min(pos / up, have);
            System.arraycopy(hist, drop, hist, 0, have - drop);
            have -= drop;
            pos -= (long) drop * up;
            return o;
        }

        short[] end() { return feed(new short[half], 0, half); }
    }
}
