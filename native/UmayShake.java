package com.umay.gozluk;

/** Acil durum sallaması: yalnızca bilerek yapılan, ileri geri güçlü sallamayı tanır. Android'e bağlı değildir (test/java/com/umay/gozluk/ShakeTest.java). */
final class UmayShake {
    private static final double PEAK = 18.0;       // yerçekimi çıkarıldıktan sonra m/s²
    private static final int NEED = 6;             // yön değiştiren art arda vuruş (üç dört tam sallama)
    private static final long MAX_GAP = 600, MIN_GAP = 50, MIN_TIME = 500;

    private double gx, gy, gz, px, py, pz;
    private boolean ready = false;
    private long first = 0, last = 0;
    private int n = 0;
    private long quietUntil = 0, noContactAt = 0;

    /** true: bilerek sallandı. Sessiz süredeyken hep false döner. */
    boolean add(double x, double y, double z, long t) {
        if (!ready) { gx = x; gy = y; gz = z; ready = true; return false; }
        gx += (x - gx) * 0.06; gy += (y - gy) * 0.06; gz += (z - gz) * 0.06;
        double ax = x - gx, ay = y - gy, az = z - gz, m = Math.sqrt(ax * ax + ay * ay + az * az);
        if (t < quietUntil) { n = 0; return false; }
        if (n > 0 && t - last > MAX_GAP) n = 0;
        if (m < PEAK) return false;
        if (n > 0) {
            double c = (ax * px + ay * py + az * pz) / m;              // önceki vuruşla açı: -1 tam ters yön
            if (c > -0.4 || t - last < MIN_GAP) { if (c > 0.4) last = t; return false; }
            n++;
        } else { n = 1; first = t; }
        px = ax / m; py = ay / m; pz = az / m; last = t;
        if (n < NEED || t - first < MIN_TIME) return false;
        n = 0;
        return true;
    }

    /** Uyarı verildikten, iptal edildikten ya da mesaj gittikten sonra bir süre yeni sallama sayılmaz. */
    void quiet(long t, long ms) { quietUntil = Math.max(quietUntil, t + ms); n = 0; }
    boolean isQuiet(long t) { return t < quietUntil; }

    /** "Kişi ayarlı değil" uyarısı on dakikada en çok bir kez söylenir. */
    boolean noContactDue(long t) {
        if (noContactAt != 0 && t - noContactAt < 600000) return false;
        noContactAt = t;
        return true;
    }
}
