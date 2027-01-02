package com.umay.gozluk;

/** Çalıştırma: javac -d T native/UmayShake.java test/java/com/umay/gozluk/ShakeTest.java && java -cp T com.umay.gozluk.ShakeTest */
public class ShakeTest {
    static int bad = 0;
    static void eq(String m, int got, int lo, int hi) { boolean ok = got >= lo && got <= hi; System.out.println((ok ? "  tamam  " : "  HATA   ") + m + " (" + got + ")"); if (!ok) bad++; }
    interface Sig { double at(double s); }
    /** 50 Hz: yerçekimi z'de, hareket x'te (ve isteğe bağlı z'de). */
    static int run(UmayShake s, long t0, double sec, Sig fx, Sig fz) {
        int k = 0;
        for (int i = 0; i < sec * 50; i++) { double q = i / 50.0; if (s.add(fx.at(q), 0, 9.81 + fz.at(q), t0 + i * 20L)) k++; }
        return k;
    }
    public static void main(String[] a) {
        final Sig zero = new Sig() { public double at(double s) { return 0; } };
        final Sig shake = new Sig() { public double at(double s) { return 32 * Math.sin(2 * Math.PI * 3.5 * s); } };
        eq("bilerek sallama algılanır", run(new UmayShake(), 1000, 3, shake, zero), 1, 9);
        eq("masada duran telefon", run(new UmayShake(), 1000, 60, zero, zero), 0, 0);
        eq("yürüme", run(new UmayShake(), 1000, 60, zero, new Sig() { public double at(double s) { return 6 * Math.sin(2 * Math.PI * 2 * s); } }), 0, 0);
        eq("cepte koşma (hep aynı yönde darbe)", run(new UmayShake(), 1000, 60, zero, new Sig() { public double at(double s) { double p = (s * 2.8) % 1; return p < 0.25 ? 30 * Math.sin(p * 4 * Math.PI) : -8; } }), 0, 0);
        eq("tek sert çarpma", run(new UmayShake(), 1000, 5, new Sig() { public double at(double s) { return s > 1 && s < 1.06 ? 60 : s >= 1.06 && s < 1.12 ? -40 : 0; } }, zero), 0, 0);
        eq("titreşim motoru", run(new UmayShake(), 1000, 10, new Sig() { public double at(double s) { return 4 * Math.sin(2 * Math.PI * 23 * s); } }, zero), 0, 0);
        UmayShake s = new UmayShake(); int spoken = 0; long t = 1000;          // kişi yokken bir dakika aralıksız sarsılma
        for (int i = 0; i < 60 * 50; i++, t += 20) if (s.add(shake.at(i / 50.0), 0, 9.81, t)) { s.quiet(t, 20000); if (s.noContactDue(t)) spoken++; }
        eq("kişi yokken uyarı yalnızca bir kez söylenir", spoken, 1, 1);
        s = new UmayShake(); s.quiet(1000, 60000);
        eq("sessiz sürede sallama sayılmaz", run(s, 2000, 30, shake, zero), 0, 0);
        System.out.println(bad == 0 ? "SALLAMA: hepsi tamam" : bad + " hata"); System.exit(bad == 0 ? 0 : 1);
    }
}
