package com.umay.gozluk;

import java.io.File;
import java.io.RandomAccessFile;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.util.ArrayList;
import java.util.List;

/** Telefonun ses kodunu (UmayEspLink) gerçek kart koduna (sahte_kart) karşı dener. */
public class EspSesTest {
    static int bad = 0;
    static void ok(boolean b, String m, Object x) { System.out.println((b ? "  tamam  " : "  HATA   ") + m + " (" + x + ")"); if (!b) bad++; }

    static class P implements UmayEspLink.Phone {
        final List<Short> got = new ArrayList<Short>(); volatile boolean fin, stop; long t0;
        public void write(short[] a, int o, int n) { if (got.isEmpty()) t0 = System.nanoTime(); for (int i = 0; i < n; i++) got.add(a[o + i]); }
        public void finish() { fin = true; }
        public void stop() { stop = true; }
    }
    static UmayEspLink.PhoneMaker mk(final P p) { return new UmayEspLink.PhoneMaker() { public UmayEspLink.Phone open() { return p; } }; }
    static short[] tone(double hz, double sec, int sr, double amp) { short[] a = new short[(int) (sec * sr)]; for (int i = 0; i < a.length; i++) a[i] = (short) (amp * 32767 * Math.sin(2 * Math.PI * hz * i / sr)); return a; }
    static int port; static File raw; static Process card; static String exe;

    static void boot() throws Exception {
        raw = File.createTempFile("kart", ".raw"); raw.deleteOnExit();
        java.net.ServerSocket ss = new java.net.ServerSocket(0); port = ss.getLocalPort(); ss.close();
        card = new ProcessBuilder(exe, "" + port, raw.getPath()).inheritIO().start();
        Thread.sleep(300);
    }
    static Socket sock() throws Exception { Socket s = new Socket(); s.connect(new InetSocketAddress("127.0.0.1", port), 1000); return s; }
    static UmayEspLink link() throws Exception { return new UmayEspLink(sock()); }
    static short[] heard(long from) throws Exception {
        RandomAccessFile f = new RandomAccessFile(raw, "r"); byte[] b = new byte[(int) (f.length() - from) & ~1]; f.seek(from); f.readFully(b); f.close();
        short[] a = new short[b.length / 2]; for (int i = 0; i < a.length; i++) a[i] = (short) ((b[2 * i] & 255) | b[2 * i + 1] << 8); return a;
    }
    /** İlk ve son ses örneği; ses yoksa null. */
    static int[] span(short[] a) { int s = -1, e = -1; for (int i = 0; i < a.length; i++) if (Math.abs(a[i]) > 200) { if (s < 0) s = i; e = i; } return s < 0 ? null : new int[] { s, e }; }
    static double freq(short[] a, int s, int e) { int z = 0; for (int i = s + 1; i <= e; i++) if (a[i - 1] < 0 && a[i] >= 0) z++; return z * 24000.0 / (e - s); }
    static int peak(short[] a) { int m = 0; for (short v : a) m = Math.max(m, Math.abs(v)); return m; }
    static void sig(String s) throws Exception { new ProcessBuilder("kill", "-" + s, "" + card.pid()).start().waitFor(); }

    public static void main(String[] v) throws Exception {
        exe = v[0];
        // örnekleme hızı çevirme: uzunluk, perde, yüksek seslerin aşağı katlanmaması
        for (int sr : new int[] { 16000, 22050, 24000, 32000, 44100, 48000 }) {
            short[] a = tone(1000, 1, sr, 0.5); UmayEspLink.Resampler r = new UmayEspLink.Resampler(sr); ArrayList<Short> l = new ArrayList<Short>();
            for (int o = 0; o < a.length;) { int n = Math.min(a.length - o, 37 + (o % 911)); for (short x : r.feed(a, o, n)) l.add(x); o += n; }
            for (short x : r.end()) l.add(x);
            double err = 0; for (int i = 200; i < l.size() - 200; i++) err = Math.max(err, Math.abs(l.get(i) - 0.5 * 32767 * Math.sin(2 * Math.PI * 1000 * i / 24000.0)));
            ok(Math.abs(l.size() - 24000) <= 2 && err < 40, sr + " Hz doğru çevrilir", l.size() + " örnek, en büyük fark " + Math.round(err));
        }
        { UmayEspLink.Resampler r = new UmayEspLink.Resampler(48000); short[] o = r.feed(tone(15000, 0.5, 48000, 0.5), 0, 24000); int m = 0; for (int i = 300; i < o.length; i++) m = Math.max(m, Math.abs(o[i])); ok(m < 60, "duyulmaması gereken tiz ses süzülür", m); }

        boot();
        UmayEspLink L = link();
        long f0 = raw.length(); P p = new P(); long t = System.nanoTime();
        UmayEspLink.Say s = new UmayEspLink.Say(L, mk(p), 1, 255);
        s.write(tone(800, 2, 48000, 0.3), 0, 96000, 48000); boolean r = s.finish(); double sec = (System.nanoTime() - t) / 1e9;
        Thread.sleep(50); short[] h = heard(f0); int[] q = span(h);
        int gap = 0, run = 0; for (int i = q[0]; i < q[1]; i++) { run = Math.abs(h[i]) < 20 ? run + 1 : 0; gap = Math.max(gap, run); }
        ok(r && p.got.isEmpty() && Math.abs(q[1] - q[0] - 48000) < 100, "söz karttan eksiksiz çalınır", (q[1] - q[0]) / 24000.0 + " sn");
        ok(Math.abs(freq(h, q[0], q[1]) - 800) < 3 && gap < 20, "perde doğru, arada kesinti yok", Math.round(freq(h, q[0], q[1])) + " Hz, boşluk " + gap);
        ok(sec > 2.0 && sec < 2.5, "bitti haberi zamanında gelir", sec);

        f0 = raw.length(); s = new UmayEspLink.Say(L, mk(p), 1, 255); s.write(tone(800, 1, 24000, 1.0), 0, 24000, 24000); s.finish(); Thread.sleep(30);
        int hi = peak(heard(f0)); f0 = raw.length(); s = new UmayEspLink.Say(L, mk(p), 1, 60); s.write(tone(800, 1, 24000, 1.0), 0, 24000, 24000); s.finish(); Thread.sleep(30);
        ok(hi > 20000 && hi <= 0.75 * 32767 && peak(heard(f0)) < 13000, "ses düzeyi uygulanır, 1 W sınırı aşılmaz", hi + " / " + peak(heard(f0)));

        // sus
        f0 = raw.length(); final UmayEspLink.Say c = new UmayEspLink.Say(L, mk(p), 1, 255); final boolean[] res = { true };
        Thread th = new Thread() { public void run() { try { c.write(tone(700, 5, 24000, 0.3), 0, 120000, 24000); res[0] = c.finish(); } catch (Exception e) { e.printStackTrace(); } } }; th.start();
        Thread.sleep(1000); long cut = raw.length(); c.cancel(); th.join(500); Thread.sleep(300); q = span(heard(f0));
        double late = ((q[1] * 2L + f0) - cut) / 48.0;
        ok(!th.isAlive() && !res[0] && late < 80, "sus deyince hemen susar", Math.round(late) + " ms");

        // acil uyarı sıradan sözü keser; sıradan söz acil uyarıyı kesemez, sırasını bekler
        final UmayEspLink.Say a1 = new UmayEspLink.Say(L, mk(p), 1, 255); final boolean[] r1 = { true };
        th = new Thread() { public void run() { try { a1.write(tone(500, 4, 24000, 0.3), 0, 96000, 24000); r1[0] = a1.finish(); } catch (Exception e) { } } }; th.start(); Thread.sleep(500);
        f0 = raw.length(); final UmayEspLink.Say a2 = new UmayEspLink.Say(L, mk(p), 2, 255); final boolean[] r2 = { false };
        Thread t2 = new Thread() { public void run() { try { a2.write(tone(1500, 1, 24000, 0.3), 0, 24000, 24000); r2[0] = a2.finish(); } catch (Exception e) { } } }; t2.start(); Thread.sleep(300);
        t = System.nanoTime(); UmayEspLink.Say a3 = new UmayEspLink.Say(L, mk(p), 1, 255); a3.write(tone(900, 0.5, 24000, 0.3), 0, 12000, 24000); boolean r3 = a3.finish(); sec = (System.nanoTime() - t) / 1e9; t2.join(); th.join();
        ok(!r1[0] && r2[0] && r3 && sec > 1.2 && p.got.isEmpty(), "acil uyarı öne geçer, sıradaki bekler", sec);

        // ikinci telefon giremez
        String m2 = ""; try { link(); } catch (Exception e) { m2 = e.getMessage(); } ok(m2.contains("başka"), "ikinci bağlantı reddedilir", m2);
        ok(L.alive(), "reddedilen bağlantı konuşanı bozmaz", "");

        // boşta bağlantı açık kalır
        Thread.sleep(4200); ok(L.alive(), "boşta 4 sn sonra bağlantı sürüyor", "");

        // kart söz ortasında donarsa telefon kaldığı yerden sürdürür
        final P pf = new P(); final UmayEspLink.Say d = new UmayEspLink.Say(L, mk(pf), 1, 255); final boolean[] rd = { false }; final short[] src = tone(600, 3, 24000, 0.3);
        th = new Thread() { public void run() { try { d.write(src, 0, src.length, 24000); rd[0] = d.finish(); } catch (Exception e) { e.printStackTrace(); } } }; th.start();
        Thread.sleep(1200); sig("STOP"); long ts = System.nanoTime(); th.join(4000); double w = pf.t0 == 0 ? -1 : (pf.t0 - ts) / 1e9;
        double from = (src.length - pf.got.size()) / 24000.0;
        ok(rd[0] && pf.fin && w > 0 && w < 1.3 && from > 0.5 && from < 1.25, "kart donarsa telefon kalan yerden sürdürür", "geçiş " + w + " sn, " + from + ". saniyeden");
        sig("CONT"); Thread.sleep(300); L = null; for (int i = 0; i < 20 && L == null; i++) try { L = link(); } catch (Exception e) { Thread.sleep(250); }
        ok(L != null && L.alive(), "kart geri gelince yeniden bağlanır", "");

        // kartın fişi çekilirse
        final P pk = new P(); final UmayEspLink.Say k = new UmayEspLink.Say(L, mk(pk), 2, 255);
        th = new Thread() { public void run() { try { k.write(src, 0, src.length, 24000); k.finish(); } catch (Exception e) { e.printStackTrace(); } } }; th.start();
        Thread.sleep(600); card.destroyForcibly(); th.join(3000); ok(pk.fin && pk.got.size() > 50000, "kart kapanırsa söz telefondan tamamlanır", pk.got.size());
        P pn = new P(); s = new UmayEspLink.Say(L, mk(pn), 1, 255); s.write(src, 0, src.length, 24000); ok(s.finish() && pn.got.size() == src.length, "kart yokken baştan telefondan çalar", pn.got.size());

        // bozuk veri kartı çökertmez, bağlantı kapanır
        boot(); java.util.Random rnd = new java.util.Random(7); int closedN = 0;
        for (int i = 0; i < 60; i++) { Socket x = sock(); x.setSoTimeout(1500); x.getInputStream().readNBytes(8); byte[] b = new byte[3000]; rnd.nextBytes(b); if (i % 3 == 0) { b[0] = 'P'; b[1] = 0; b[2] = 16; b[3 + 4096 > 2999 ? 2999 : 0] = 1; }
            try { x.getOutputStream().write(b); if (i % 3 == 0) x.close(); else { while (x.getInputStream().read() >= 0) { } closedN++; } } catch (java.net.SocketTimeoutException e) { } catch (Exception e) { closedN++; } x.close(); Thread.sleep(25); }
        ok(card.isAlive() && closedN == 40, "bozuk veride bağlantı kapanır, kart çalışmayı sürdürür", closedN + "/40");
        L = link(); pn = new P(); s = new UmayEspLink.Say(L, mk(pn), 1, 255); s.write(tone(600, 0.3, 24000, 0.3), 0, 7200, 24000); ok(s.finish() && pn.got.isEmpty(), "ardından normal konuşur", "");
        L.close(); card.destroyForcibly();
        System.out.println(bad == 0 ? "GÖZLÜK HOPARLÖRÜ: hepsi tamam" : "GÖZLÜK HOPARLÖRÜ: " + bad + " hata"); System.exit(bad == 0 ? 0 : 1);
    }
}
