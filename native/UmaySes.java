package com.umay.gozluk;

import android.content.Context;
import android.media.AudioAttributes;
import android.media.AudioFormat;
import android.media.AudioManager;
import android.media.AudioTrack;
import android.media.MediaCodec;
import android.media.MediaExtractor;
import android.media.MediaFormat;
import android.net.ConnectivityManager;
import android.net.LinkAddress;
import android.net.LinkProperties;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.NetworkRequest;
import android.net.wifi.WifiManager;

import java.io.File;
import java.io.RandomAccessFile;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.util.ArrayList;
import java.util.List;

/**
 * UMAY: sesi gözlükteki hoparlörden (ESP32-S3) verir. Telefon gözlüğün Wi-Fi'ına bağlıyken hoparlöre kendiliğinden bağlanır;
 * bağlı değilse ready() false döner ve çağıran eskisi gibi telefondan konuşur.
 */
final class UmaySes {
    static final String PREF = "espSes";               // false: kullanıcı sesi telefondan istiyor
    private static final String HOST = "192.168.4.1", LAN = "192.168.4.";
    private static final int PORT = 82;

    static final int BITTI = 0, KESILDI = 1, CALINAMADI = 2;
    interface Son { void son(int sonuc); }

    private static final Object L = new Object();
    private static Context app;
    private static Network net;                        // gözlüğün Wi-Fi'ı
    private static volatile UmayEspLink link;

    private static boolean wanted() { return app.getSharedPreferences(UmaySos.PREF, Context.MODE_PRIVATE).getBoolean(PREF, true); }

    /** Bağlantıyı yöneten iş parçacığını bir kez başlatır. */
    static void start(Context c) {
        synchronized (L) {
            if (app != null) return;
            app = c.getApplicationContext();
        }
        try {
            ConnectivityManager cm = (ConnectivityManager) app.getSystemService(Context.CONNECTIVITY_SERVICE);
            cm.registerNetworkCallback(new NetworkRequest.Builder().addTransportType(NetworkCapabilities.TRANSPORT_WIFI).build(), new ConnectivityManager.NetworkCallback() {
                @Override public void onLinkPropertiesChanged(Network n, LinkProperties p) { set(n, glasses(p)); }
                @Override public void onLost(Network n) { set(n, false); }
            });
        } catch (Exception e) { return; }              // ses telefondan sürer
        Thread t = new Thread(new Runnable() { @Override public void run() { loop(); } }, "umay-hoparlor");
        t.setDaemon(true);
        t.start();
    }

    private static boolean glasses(LinkProperties p) {
        for (LinkAddress a : p.getLinkAddresses()) { String h = a.getAddress().getHostAddress(); if (h != null && h.startsWith(LAN)) return true; }
        return false;
    }

    private static void set(Network n, boolean on) {
        synchronized (L) {
            if (on) net = n;
            else if (n.equals(net)) { net = null; UmayEspLink k = link; if (k != null) k.close(); }
            L.notifyAll();
        }
    }

    /** Ayar değişti: kapatıldıysa hemen bırakır, açıldıysa hemen bağlanır. */
    static void changed() {
        if (app == null) return;
        synchronized (L) { if (!wanted()) { UmayEspLink k = link; if (k != null) k.close(); } L.notifyAll(); }
    }

    private static void loop() {
        WifiManager.WifiLock lock = null;
        try {
            lock = ((WifiManager) app.getSystemService(Context.WIFI_SERVICE)).createWifiLock(WifiManager.WIFI_MODE_FULL_HIGH_PERF, "umay:hoparlor");
            lock.setReferenceCounted(false);
        } catch (Exception e) { }
        long wait = 1000;
        while (true) {
            Network n;
            Socket s = null;
            try {
                synchronized (L) {
                    while (net == null || !wanted()) { wait = 1000; L.wait(); }
                    n = net;
                }
                s = n.getSocketFactory().createSocket();
                s.connect(new InetSocketAddress(HOST, PORT), 2000);
                UmayEspLink k = new UmayEspLink(s);
                synchronized (L) {
                    if (!n.equals(net) || !wanted()) { k.close(); continue; }
                    link = k;
                }
                wait = 1000;
                if (lock != null) try { lock.acquire(); } catch (Exception e) { }
                while (!k.isClosed()) Thread.sleep(200);
            } catch (InterruptedException e) {
                return;
            } catch (Exception e) {
                if (s != null) try { s.close(); } catch (Exception x) { }
                wait = Math.min(8000, wait * 2);       // kartta hoparlör yazılımı yoksa boşuna pil harcama
            }
            link = null;
            if (lock != null && lock.isHeld()) try { lock.release(); } catch (Exception e) { }
            try { synchronized (L) { L.wait(wait); } } catch (InterruptedException e) { return; }
        }
    }

    /** Söz şu an gözlükten verilebilir mi? */
    static boolean ready() { UmayEspLink k = link; return k != null && k.alive() && wanted(); }

    /** Gözlüğün ses düzeyi telefonun medya sesini izler: ses tuşları ve "sesi aç" komutu gözlükte de çalışır. */
    private static int volume() {
        try {
            AudioManager am = (AudioManager) app.getSystemService(Context.AUDIO_SERVICE);
            int v = am.getStreamVolume(AudioManager.STREAM_MUSIC), m = am.getStreamMaxVolume(AudioManager.STREAM_MUSIC);
            if (v <= 0) return 0;
            return Math.max(1, (int) Math.round(255 * Math.pow(10, -24.0 / 20 * (1 - (double) v / m))));
        } catch (Exception e) { return 180; }
    }

    /** Yeni söz. urgent: acil uyarı; sıradan sözü keser, sıradan söz onu kesemez. Kart koparsa kalanı telefondan çalar. */
    static UmayEspLink.Say say(boolean urgent, final int usage) {
        return new UmayEspLink.Say(ready() ? link : null, new UmayEspLink.PhoneMaker() {
            @Override public UmayEspLink.Phone open() { return new Telefon(usage); }
        }, urgent ? 2 : 1, volume());
    }

    /** Ses dosyalarını (ogg ya da wav) sırayla çalar. Hiç ses çıkmadan hata olursa CALINAMADI: çağıran kendi yolunu kullanır. */
    static UmayEspLink.Say play(final List<File> files, boolean urgent, int usage, final Son son) {
        final UmayEspLink.Say s = say(urgent, usage);
        new Thread(new Runnable() {
            @Override public void run() {
                boolean any = false;
                int r = CALINAMADI;
                try {
                    boolean go = true;
                    for (File f : files) {
                        if (!go) break;
                        go = f.getName().endsWith(".wav") ? wav(f, s) : ogg(f, s);
                        any = true;
                    }
                    r = s.finish() && go ? BITTI : KESILDI;
                } catch (Throwable e) { if (any) r = KESILDI; }
                finally { s.close(); }
                son.son(r);
            }
        }, "umay-ses-dosya").start();
        return s;
    }

    private static boolean ogg(File f, UmayEspLink.Say s) throws Exception {
        MediaExtractor ex = new MediaExtractor();
        MediaCodec c = null;
        try {
            ex.setDataSource(f.getPath());
            MediaFormat mf = ex.getTrackFormat(0);
            ex.selectTrack(0);
            c = MediaCodec.createDecoderByType(mf.getString(MediaFormat.KEY_MIME));
            c.configure(mf, null, null, 0);
            c.start();
            int sr = mf.getInteger(MediaFormat.KEY_SAMPLE_RATE), ch = mf.getInteger(MediaFormat.KEY_CHANNEL_COUNT), idle = 0;
            boolean inEnd = false;
            MediaCodec.BufferInfo bi = new MediaCodec.BufferInfo();
            while (true) {
                if (!inEnd) {
                    int i = c.dequeueInputBuffer(5000);
                    if (i >= 0) {
                        int n = ex.readSampleData(c.getInputBuffer(i), 0);
                        if (n < 0) { c.queueInputBuffer(i, 0, 0, 0, MediaCodec.BUFFER_FLAG_END_OF_STREAM); inEnd = true; }
                        else { c.queueInputBuffer(i, 0, n, ex.getSampleTime(), 0); ex.advance(); }
                    }
                }
                int o = c.dequeueOutputBuffer(bi, 5000);
                if (o == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) { MediaFormat of = c.getOutputFormat(); sr = of.getInteger(MediaFormat.KEY_SAMPLE_RATE); ch = of.getInteger(MediaFormat.KEY_CHANNEL_COUNT); }
                if (o < 0) { if (++idle > 400) throw new IllegalStateException("çözücü yanıt vermiyor"); continue; }
                idle = 0;
                short[] a = new short[0];
                if (bi.size > 0) {
                    ByteBuffer b = c.getOutputBuffer(o);
                    b.position(bi.offset).limit(bi.offset + bi.size);
                    a = mono(b, bi.size, ch);
                }
                c.releaseOutputBuffer(o, false);
                if (a.length > 0 && !s.write(a, 0, a.length, sr)) return false;
                if ((bi.flags & MediaCodec.BUFFER_FLAG_END_OF_STREAM) != 0) return true;
            }
        } finally {
            if (c != null) try { c.release(); } catch (Exception e) { }
            ex.release();
        }
    }

    private static short[] mono(ByteBuffer b, int bytes, int ch) {
        short[] a = new short[bytes / 2 / ch];
        b.order(ByteOrder.LITTLE_ENDIAN);
        for (int i = 0; i < a.length; i++) { int v = 0; for (int k = 0; k < ch; k++) v += b.getShort(); a[i] = (short) (v / ch); }
        return a;
    }

    /** Android sesinin ürettiği 16 bit WAV. */
    private static boolean wav(File f, UmayEspLink.Say s) throws Exception {
        RandomAccessFile r = new RandomAccessFile(f, "r");
        try {
            byte[] h = new byte[12];
            r.readFully(h);
            if (h[0] != 'R' || h[8] != 'W') throw new IllegalStateException("WAV değil");
            int sr = 0, ch = 0, bits = 0;
            while (r.getFilePointer() + 8 <= r.length()) {
                byte[] k = new byte[8];
                r.readFully(k);
                long n = ByteBuffer.wrap(k, 4, 4).order(ByteOrder.LITTLE_ENDIAN).getInt() & 0xffffffffL, at = r.getFilePointer();
                if (k[0] == 'f' && k[1] == 'm' && n >= 16) {
                    byte[] m = new byte[16];
                    r.readFully(m);
                    ByteBuffer q = ByteBuffer.wrap(m).order(ByteOrder.LITTLE_ENDIAN);
                    ch = q.getShort(2); sr = q.getInt(4); bits = q.getShort(14);
                } else if (k[0] == 'd' && k[1] == 'a') {
                    if (bits != 16 || ch < 1 || ch > 2) throw new IllegalStateException("WAV biçimi " + bits + "/" + ch);
                    long left = Math.min(n, r.length() - at);
                    byte[] b = new byte[4096 * ch];
                    while (left >= 2 * ch) {
                        int g = (int) Math.min(b.length, left / (2 * ch) * (2 * ch));
                        r.readFully(b, 0, g);
                        left -= g;
                        short[] a = mono(ByteBuffer.wrap(b, 0, g), g, ch);
                        if (!s.write(a, 0, a.length, sr)) return false;
                    }
                    return true;
                }
                r.seek(at + n + (n & 1));
            }
            throw new IllegalStateException("WAV boş");
        } finally { r.close(); }
    }

    /** Kart koparsa kalan sözü çalan telefon hoparlörü. */
    private static final class Telefon implements UmayEspLink.Phone {
        private final AudioTrack t;
        private long written = 0;
        private volatile boolean stopped = false;

        Telefon(int usage) {
            int min = AudioTrack.getMinBufferSize(UmayEspLink.SR, AudioFormat.CHANNEL_OUT_MONO, AudioFormat.ENCODING_PCM_16BIT);
            t = new AudioTrack(new AudioAttributes.Builder().setUsage(usage).setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build(),
                new AudioFormat.Builder().setSampleRate(UmayEspLink.SR).setChannelMask(AudioFormat.CHANNEL_OUT_MONO).setEncoding(AudioFormat.ENCODING_PCM_16BIT).build(),
                Math.max(min, UmayEspLink.SR / 5), AudioTrack.MODE_STREAM, AudioManager.AUDIO_SESSION_ID_GENERATE);
            t.play();
        }

        @Override public void write(short[] a, int off, int n) throws Exception {
            while (n > 0 && !stopped) {
                int k = t.write(a, off, n);
                if (k < 0) { if (stopped) return; throw new IllegalStateException("AudioTrack " + k); }
                if (k == 0) Thread.sleep(10);
                off += k; n -= k; written += k;
            }
        }

        @Override public void finish() throws Exception {
            synchronized (this) { if (stopped) return; t.stop(); }
            long until = System.nanoTime() + 1500000000L;
            while (!stopped && System.nanoTime() < until) {
                synchronized (this) { if (stopped || (t.getPlaybackHeadPosition() & 0xffffffffL) >= written) return; }
                Thread.sleep(15);
            }
        }

        @Override public synchronized void stop() {
            if (stopped) return;
            stopped = true;
            try { t.pause(); t.flush(); } catch (Exception e) { }
            try { t.release(); } catch (Exception e) { }
        }
    }

    private UmaySes() { }
}
