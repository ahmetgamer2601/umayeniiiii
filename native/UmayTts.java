package com.umay.gozluk;

import ai.onnxruntime.OnnxTensor;
import ai.onnxruntime.OrtEnvironment;
import ai.onnxruntime.OrtSession;

import java.nio.FloatBuffer;
import java.nio.LongBuffer;
import java.util.Arrays;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.Map;

/**
 * UMAY: Antalia-2 Mini doğal sesi, telefonun kendi ONNX motorunda çok çekirdekle üretir.
 * antalia/js/tts.js'teki hesabın Java karşılığıdır (aynı metin aynı sesi verir); metni okunuşa çevirme işi JS tarafında kalır.
 * Android'e bağlı değildir, test/java/tts.sh ile bilgisayarda denenir.
 */
final class UmayTts {
    static final int SR = 48000;
    private static final int NFFT = 2048, HOP = 512, M = NFFT / 2, BINS = M + 1, DIM = 256, SPACE = 3;
    private static final String SYMBOLS = " .,?!'-:;abcçdefgğhıijklmnoöpqrsştuüvwxyzâîû";      // kimlikler 3'ten başlar (manifest.json ile aynı)
    private static final String PREFIX = "ee, ", SUFFIX = " ee.";
    private static final double SPEED = 0.95, TEMP = 0.6, GEM = 1.3, CFG = 2.0;

    /** Ses üretilirken true: kamera modeli kullanıcı beklerken işlemciyi paylaşmasın. */
    static volatile boolean busy = false;

    interface Stop { boolean now(); }

    private final OrtEnvironment env = OrtEnvironment.getEnvironment();
    private final OrtSession text, cond, flow, voc;
    private final LinkedHashMap<String, short[]> cache = new LinkedHashMap<String, short[]>(32, 0.75f, true);
    private long cached = 0;

    UmayTts(byte[] t, byte[] c, byte[] f, byte[] v, int threads) throws Exception {
        OrtSession.SessionOptions o = new OrtSession.SessionOptions();
        o.setIntraOpNumThreads(threads);
        o.setOptimizationLevel(OrtSession.SessionOptions.OptLevel.ALL_OPT);
        text = env.createSession(t, o);
        cond = env.createSession(c, o);
        flow = env.createSession(f, o);
        voc = env.createSession(v, o);
    }

    void close() {
        for (OrtSession s : new OrtSession[] { text, cond, flow, voc }) try { s.close(); } catch (Exception e) { }
    }

    /** Bir metin parçasını 16 bit, 48 kHz sese çevirir. stop.now() true olursa yarıda bırakıp null döner. */
    synchronized short[] synth(String chunk, int steps, double rate, Stop stop) throws Exception {
        String key = steps + "|" + rate + "|" + chunk;
        short[] hit = cache.get(key);
        if (hit != null) return hit;
        float[] a = raw(chunk, steps, rate, stop);
        if (a == null) return null;
        short[] pcm = finish(a);
        cache.put(key, pcm);
        cached += pcm.length;
        java.util.Iterator<short[]> it = cache.values().iterator();
        while (cached > SR * 60L && it.hasNext()) { cached -= it.next().length; it.remove(); }      // en çok 60 sn ses (~6 MB)
        return pcm;
    }

    private static int[] encode(String s) {
        int[] ids = new int[s.length() + 2];
        int n = 0;
        ids[n++] = 1;
        for (int i = 0; i < s.length(); i++) { int k = SYMBOLS.indexOf(s.charAt(i)); if (k >= 0) ids[n++] = k + 3; }
        ids[n++] = 2;
        return Arrays.copyOf(ids, n);
    }

    private OnnxTensor f1(float v) throws Exception { return OnnxTensor.createTensor(env, FloatBuffer.wrap(new float[] { v }), new long[] { 1 }); }

    private static float[] floats(OrtSession.Result r, String name) throws Exception {
        FloatBuffer b = ((OnnxTensor) r.get(name).get()).getFloatBuffer();
        float[] a = new float[b.remaining()];
        b.get(a);
        return a;
    }

    private float[] raw(String chunk, int steps, double rate, Stop stop) throws Exception {
        String pre = !chunk.isEmpty() && "öı".indexOf(chunk.charAt(0)) >= 0 ? PREFIX : "";
        int nPre = pre.isEmpty() ? 0 : encode(pre).length - 2, nSuf = encode(SUFFIX).length - 2;
        int[] ids = encode(pre + chunk + SUFFIX);
        int L = ids.length;
        long[] lid = new long[L];
        for (int i = 0; i < L; i++) lid[i] = ids[i];

        OrtSession.Result r1 = null, r2 = null;
        OnnxTensor tIds = null, tIdx = null, x = null, dt = null, cfg = null;
        OrtSession.Result rx = null;
        try {
            tIds = OnnxTensor.createTensor(env, LongBuffer.wrap(lid), new long[] { 1, L });
            r1 = text.run(java.util.Collections.singletonMap("ids", tIds));
            int[] dur = durations(floats(r1, "logd"), ids, (float) (SPEED * rate));
            int sum = 0;
            for (int d : dur) sum += d;
            int T = (sum + 1) / 2 * 2, N = T / 2;
            long[] idx = new long[T];
            for (int f = 0, j = 0, cum = dur[0]; f < T; f++) {
                while (j < L && cum <= f) { j++; if (j < L) cum += dur[j]; }
                idx[f] = Math.min(j, L - 1);
            }
            if (stop.now()) return null;
            tIdx = OnnxTensor.createTensor(env, LongBuffer.wrap(idx), new long[] { 1, T });
            Map<String, OnnxTensor> in = new HashMap<String, OnnxTensor>();
            in.put("h", (OnnxTensor) r1.get("h").get());
            in.put("idx", tIdx);
            r2 = cond.run(in);

            x = OnnxTensor.createTensor(env, FloatBuffer.wrap(new Randn(0).fill(N * DIM, (float) TEMP)), new long[] { 1, N, DIM });
            dt = f1(1f / steps);
            cfg = f1((float) CFG);
            for (int i = 0; i < steps; i++) {
                if (stop.now()) return null;
                OnnxTensor t = f1((float) ((double) i / steps));
                OrtSession.Result r;
                try {
                    in.clear();
                    in.put("x", rx == null ? x : (OnnxTensor) rx.get("x_next").get());
                    in.put("ctok", (OnnxTensor) r2.get("ctok").get());
                    in.put("cnull", (OnnxTensor) r2.get("cnull").get());
                    in.put("t", t); in.put("dt", dt); in.put("cfg", cfg);
                    r = flow.run(in);
                } finally { t.close(); }
                if (rx != null) rx.close();
                rx = r;
            }
            if (stop.now()) return null;
            float[] audio;
            OrtSession.Result r4 = voc.run(java.util.Collections.singletonMap("z", (OnnxTensor) rx.get("x_next").get()));
            try { audio = istft(floats(r4, "re"), floats(r4, "im"), T); } finally { r4.close(); }

            // yalnızca asıl metnin sesi kalsın: öne ve sona eklenen yardımcı heceler kesilir
            int cum = 0, a = 0, b = 0;
            for (int j = 0; j < L; j++) { cum += dur[j]; if (j == nPre) a = cum; if (j == L - 2 - nSuf) b = cum; }
            audio = Arrays.copyOfRange(audio, pre.isEmpty() ? 0 : a * HOP, Math.min(audio.length, b * HOP));
            int fade = SR * 5 / 1000, n = audio.length;
            if (n > 2 * fade) for (int i = 0; i < fade; i++) {
                float g = i / (float) (fade - 1);
                if (!pre.isEmpty()) audio[i] *= g;
                audio[n - 1 - i] *= g;
            }
            return audio;
        } finally {
            for (AutoCloseable c : new AutoCloseable[] { tIds, tIdx, x, dt, cfg, r1, r2, rx }) if (c != null) try { c.close(); } catch (Exception e) { }
        }
    }

    private static int[] durations(float[] ld, int[] ids, float speed) {
        int L = ids.length;
        float g = (float) Math.log(GEM);
        for (int j = 2; j < L - 1; j++) {              // çift ünsüzler Türkçede uzun okunur
            if (ids[j] == ids[j - 1] && ids[j] != SPACE) ld[j] += g;
            else if (ids[j - 1] == SPACE && ids[j] == ids[j - 2]) ld[j - 1] += g;
        }
        int[] d = new int[L];
        for (int j = 0; j < L; j++) d[j] = (int) Math.min(60, Math.max(1, Math.rint((float) Math.exp(ld[j]) / speed)));
        return d;
    }

    /* ---------- torch.randn ile aynı gürültü (mt19937 + Box-Muller) ---------- */
    private static final class Randn {
        private final int[] s = new int[624];
        private int i = 624;

        Randn(int seed) {
            s[0] = seed;
            for (int k = 1; k < 624; k++) s[k] = 1812433253 * (s[k - 1] ^ (s[k - 1] >>> 30)) + k;
        }

        private int next() {
            if (i >= 624) {
                for (int k = 0; k < 624; k++) {
                    int y = (s[k] & 0x80000000) | (s[(k + 1) % 624] & 0x7fffffff);
                    s[k] = s[(k + 397) % 624] ^ (y >>> 1) ^ ((y & 1) != 0 ? 0x9908b0df : 0);
                }
                i = 0;
            }
            int y = s[i++];
            y ^= y >>> 11;
            y ^= (y << 7) & 0x9d2c5680;
            y ^= (y << 15) & 0xefc60000;
            return y ^ (y >>> 18);
        }

        float[] fill(int n, float scale) {
            float[] out = new float[n], u = new float[16];
            for (int b = 0; b < n; b += 16) {
                for (int j = 0; j < 16; j++) u[j] = (next() & 0xffffff) * 5.9604644775390625e-8f;
                for (int j = 0; j < 8; j++) {
                    float r = (float) Math.sqrt(-2f * (float) Math.log(1f - u[j])), th = (float) (2 * Math.PI * u[j + 8]);
                    out[b + j] = r * (float) Math.cos(th) * scale;
                    out[b + j + 8] = r * (float) Math.sin(th) * scale;
                }
            }
            return out;
        }
    }

    /* ---------- ters STFT ---------- */
    private static final double[] WIN = new double[NFFT], CM = new double[M / 2], SM = new double[M / 2], CN = new double[M], SN = new double[M];
    private static final int[] REV = new int[M];
    static {
        for (int i = 0; i < NFFT; i++) WIN[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / NFFT);
        for (int i = 0; i < M; i++) { REV[i] = Integer.reverse(i) >>> 22; CN[i] = Math.cos(2 * Math.PI * i / NFFT); SN[i] = Math.sin(2 * Math.PI * i / NFFT); }
        for (int i = 0; i < M / 2; i++) { CM[i] = Math.cos(2 * Math.PI * i / M); SM[i] = Math.sin(2 * Math.PI * i / M); }
    }

    private static void ifft(double[] xr, double[] xi) {
        for (int i = 0; i < M; i++) {
            int j = REV[i];
            if (j > i) { double t = xr[i]; xr[i] = xr[j]; xr[j] = t; t = xi[i]; xi[i] = xi[j]; xi[j] = t; }
        }
        for (int size = 2; size <= M; size <<= 1) {
            int half = size >> 1, step = M / size;
            for (int st = 0; st < M; st += size) for (int k = 0; k < half; k++) {
                double wr = CM[k * step], wi = SM[k * step];
                int a = st + k, b = a + half;
                double tr = xr[b] * wr - xi[b] * wi, ti = xr[b] * wi + xi[b] * wr;
                xr[b] = xr[a] - tr; xi[b] = xi[a] - ti;
                xr[a] += tr; xi[a] += ti;
            }
        }
    }

    private static float[] istft(float[] re, float[] im, int T) {
        int n = NFFT + HOP * (T - 1);
        double[] y = new double[n], env = new double[n], zr = new double[M], zi = new double[M];
        float[] fr = new float[BINS * T], fi = new float[BINS * T];
        for (int k = 0; k < BINS; k++) for (int t = 0, row = k * T; t < T; t++) { fr[t * BINS + k] = re[row + t]; fi[t * BINS + k] = im[row + t]; }
        for (int t = 0; t < T; t++) {
            int base = t * BINS, off = t * HOP;
            for (int k = 0; k < M; k++) {
                double ar = fr[base + k], ai = k == 0 ? 0 : fi[base + k], br = fr[base + M - k], bi = k == 0 ? 0 : -fi[base + M - k];
                double dr = ar - br, di = ai - bi;
                zr[k] = ar + br - (dr * SN[k] + di * CN[k]);
                zi[k] = ai + bi + (dr * CN[k] - di * SN[k]);
            }
            ifft(zr, zi);
            for (int m = 0; m < M; m++) {
                int i = 2 * m;
                double w0 = WIN[i], w1 = WIN[i + 1];
                y[off + i] += zr[m] / NFFT * w0;
                y[off + i + 1] += zi[m] / NFFT * w1;
                env[off + i] += w0 * w0;
                env[off + i + 1] += w1 * w1;
            }
        }
        float[] out = new float[T * HOP];
        for (int i = 0; i < n - NFFT; i++) { double e = env[M + i]; out[i] = (float) (y[M + i] / (e > 1e-11 ? e : 1)); }
        return out;
    }

    /* ---------- ton ayarı, ıslık giderici, sınırlayıcı ---------- */
    private static double[] eq(char kind, double f0, double db, double q) {
        double A = Math.pow(10, db / 40), w = 2 * Math.PI * f0 / SR, al = Math.sin(w) / (2 * q), c = Math.cos(w), s = 2 * Math.sqrt(A) * al;
        double b0, b1, b2, a0, a1, a2;
        if (kind == 'h') { b0 = (1 + c) / 2; b1 = -(1 + c); b2 = b0; a0 = 1 + al; a1 = -2 * c; a2 = 1 - al; }
        else if (kind == 'p') { b0 = 1 + al * A; b1 = -2 * c; b2 = 1 - al * A; a0 = 1 + al / A; a1 = b1; a2 = 1 - al / A; }
        else {
            double k = kind == 'u' ? 1 : -1;              // 'u' üst raf, 'l' alt raf
            b0 = A * (A + 1 + k * (A - 1) * c + s); b1 = -k * 2 * A * (A - 1 + k * (A + 1) * c); b2 = A * (A + 1 + k * (A - 1) * c - s);
            a0 = A + 1 - k * (A - 1) * c + s; a1 = k * 2 * (A - 1 - k * (A + 1) * c); a2 = A + 1 - k * (A - 1) * c - s;
        }
        return new double[] { b0 / a0, b1 / a0, b2 / a0, a1 / a0, a2 / a0 };
    }
    private static final double[][] EQ = { eq('h', 80, 0, 0.707), eq('l', 200, -4, 0.707), eq('p', 350, -2.5, 1.2), eq('p', 3200, 3, 0.9), eq('u', 8000, 2, 0.707) };
    private static final int TAPS = 127, HALF = 63, BLOCK = 96;
    private static final float[] BAND = new float[TAPS];
    static {
        double fc = 2.0 * 5500 / SR, sum = 0;
        double[] h = new double[TAPS];
        for (int i = 0; i < TAPS; i++) {
            double v = fc * (i - HALF), sinc = v == 0 ? 1 : Math.sin(Math.PI * v) / (Math.PI * v);
            h[i] = fc * sinc * (0.5 + 0.5 * Math.cos(Math.PI * (2 * i + 1 - TAPS) / (TAPS - 1)));
            sum += h[i];
        }
        for (int i = 0; i < TAPS; i++) BAND[i] = (float) (-h[i] / sum + (i == HALF ? 1 : 0));
    }
    private static final double GAIN = Math.pow(10, 1.6 / 20), LOUD = Math.pow(10, 2.7 / 20);      // LOUD: hazır kayıtlarla aynı ses yüksekliği

    private static short[] finish(float[] x) {
        int n = x.length;
        double[] y = new double[n];
        for (int i = 0; i < n; i++) y[i] = x[i];
        for (double[] c : EQ) {
            double x1 = 0, x2 = 0, y1 = 0, y2 = 0;
            for (int i = 0; i < n; i++) {
                double v = y[i], o = c[0] * v + c[1] * x1 + c[2] * x2 - c[3] * y1 - c[4] * y2;
                x2 = x1; x1 = v; y2 = y1; y1 = o; y[i] = o;
            }
        }
        float[] ext = new float[n + TAPS - 1], band = new float[BLOCK];
        for (int i = 0; i < n; i++) ext[i + TAPS - 1] = (float) y[i];
        double thr = Math.pow(10, -34 / 20.0), att = Math.exp(-BLOCK / (0.0015 * SR)), rel = Math.exp(-BLOCK / (0.06 * SR)), env = 0, gain = 1;
        double lt = Math.pow(10, -1 / 20.0), room = Math.pow(10, -0.1 / 20) - lt;
        short[] out = new short[n];
        for (int i = 0; i < n; i += BLOCK) {
            int m = Math.min(BLOCK, n - i);
            double e = 0;
            for (int j = 0; j < m; j++) {
                float acc = 0;
                for (int k = 0, p = i + j; k < TAPS; k++) acc += BAND[k] * ext[p + k];      // süzgeç simetrik
                band[j] = acc;
                e += (double) acc * acc;
            }
            double level = Math.sqrt(e / m), k = level > env ? att : rel;
            env = k * env + (1 - k) * level;
            double target = env <= thr ? 1 : Math.pow(thr / env, 1 - 1 / 3.0), step = (target - gain) / m;
            for (int j = 0; j < m; j++) {
                double v = (ext[i + j + HALF] + (gain + j * step - 1) * band[j]) * GAIN * LOUD, a = Math.abs(v);
                if (a > lt) v = Math.signum(v) * (lt + room * Math.tanh((a - lt) / room));
                out[i + j] = (short) Math.round(v * 32767);
            }
            gain = target;
        }
        return out;
    }
}
