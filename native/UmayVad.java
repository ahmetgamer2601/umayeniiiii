package com.umay.gozluk;

/** Konuşma başlangıç/bitiş algılayıcı. Gürültü tabanını sürekli izler; sokakta da sessiz odada da çalışır. Android'e bağımlı değildir (test edilebilir).
    16 kHz mono, 20 ms'lik (320 örnek) parçalarla beslenir. */
final class UmayVad {
    static final int FRAME = 320;
    private static final double ON_DB = 9, OFF_DB = 5.5, ABS_DB = 40;   // ABS_DB: ~100 rms, bunun altı her zaman sessizlik

    private final double[] hist = new double[60];                       // son 1,2 sn enerji (dB); en düşük dilim gürültü tabanıdır
    private int histN = 0, histI = 0;
    private double hpX = 0, hpY = 0;
    private int recent = 0;                                             // son 8 parçanın sesli/sessiz bitleri
    private int quiet = 0, idx = 0;
    boolean speech = false;
    int startFrame = 0, lastVoiceFrame = 0;
    double level = 0;                                                   // 0..1, arayüzdeki küre için

    /** true: bu parça konuşma içeriyor. */
    boolean feed(short[] b, int n) {
        double e = 0;
        for (int i = 0; i < n; i++) {                                   // 150 Hz yüksek geçiren: rüzgar ve motor uğultusunu bastırır
            double y = 0.943 * (hpY + b[i] - hpX);
            hpX = b[i]; hpY = y; e += y * y;
        }
        double db = 10 * Math.log10(e / Math.max(1, n) + 1);
        double floor = floor(db);
        hist[histI] = db; histI = (histI + 1) % hist.length; if (histN < hist.length) histN++;
        level = Math.max(0, Math.min(1, (db - floor) / 30));
        boolean v = db > Math.max(ABS_DB, floor + (speech ? OFF_DB : ON_DB));
        recent = ((recent << 1) | (v ? 1 : 0)) & 0xff;
        if (!speech && Integer.bitCount(recent) >= 5) { speech = true; startFrame = idx < 45 ? 0 : idx - 7; }
        if (v) { quiet = 0; lastVoiceFrame = idx; } else quiet++;
        idx++;
        return v;
    }

    private double floor(double cur) {
        if (histN < 5) return Math.max(cur, ABS_DB);                    // ilk 0,1 sn karar verme (kayıt zaten baştan tutuluyor)
        double[] s = java.util.Arrays.copyOf(hist, histN);
        java.util.Arrays.sort(s);
        double f = s[histN / 10];
        // İlk yarım saniyede ses dalgalıysa kullanıcı hemen konuşmaya başlamıştır; düz bir uğultuysa ortam gürültüsüdür
        return histN < 25 && s[histN - 1] - s[0] > 8 ? Math.min(f, 52) : f;
    }

    int quietMs() { return quiet * 20; }
    int elapsedMs() { return idx * 20; }

    /** Kısık sesi tanıyıcı için yükseltir (en çok 12 kat, kırpmadan). */
    static void normalize(byte[] pcm, int from, int len) {
        int peak = 1;
        for (int i = from; i + 1 < from + len; i += 2) peak = Math.max(peak, Math.abs((short) ((pcm[i] & 0xff) | (pcm[i + 1] << 8))));
        double g = Math.min(12, 28000.0 / peak);
        if (g < 1.15) return;
        for (int i = from; i + 1 < from + len; i += 2) {
            int s = (int) Math.round((short) ((pcm[i] & 0xff) | (pcm[i + 1] << 8)) * g);
            s = Math.max(-32768, Math.min(32767, s));
            pcm[i] = (byte) s; pcm[i + 1] = (byte) (s >> 8);
        }
    }
}
