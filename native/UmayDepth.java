package com.umay.gozluk;

import ai.onnxruntime.OnnxTensor;
import ai.onnxruntime.OrtEnvironment;
import ai.onnxruntime.OrtSession;

import java.nio.FloatBuffer;
import java.util.Arrays;
import java.util.Collections;

/** UMAY: tek kameradan göreli derinlik (Depth Anything V2 Small). Önde engel/duvar ve hangi şeridin açık olduğunu verir. */
class UmayDepth {
    static final int IW = 252, IH = 336;              // 14'ün katları, dikey kare
    private final OrtEnvironment env;
    private final OrtSession session;
    private final String inName;
    private final float[] input = new float[3 * IW * IH];
    private float[] out = new float[IW * IH];
    private double ref = 0;                           // yavaş değişen "en yakın" referansı (ölçek yok, göreli)
    float[] lane = new float[3];                      // sol, orta, sağ yakınlık (0..~1.2)
    boolean wall = false;                             // orta şeritte düz ve yakın yüzey
    int lastMs = 0;

    UmayDepth(byte[] modelBytes) throws Exception {
        env = OrtEnvironment.getEnvironment();
        OrtSession.SessionOptions so = new OrtSession.SessionOptions();
        so.setIntraOpNumThreads(2);
        session = env.createSession(modelBytes, so);
        inName = session.getInputNames().iterator().next();
    }

    void close() { try { session.close(); } catch (Exception e) { } }

    void analyze(byte[] data, int rowStride, int pixStride, int srcW, int srcH, int rot) throws Exception {
        long t0 = System.nanoTime();
        boolean swap = (rot % 180) != 0;
        int W = swap ? srcH : srcW, H = swap ? srcW : srcH;
        int plane = IW * IH;
        final float[] mean = { 0.485f, 0.456f, 0.406f }, std = { 0.229f, 0.224f, 0.225f };
        for (int y = 0; y < IH; y++) {
            int v = Math.min(H - 1, (int) ((y + 0.5) * H / IH));
            for (int x = 0; x < IW; x++) {
                int u = Math.min(W - 1, (int) ((x + 0.5) * W / IW));
                int sx, sy;
                switch (rot) {
                    case 90: sx = v; sy = srcH - 1 - u; break;
                    case 180: sx = srcW - 1 - u; sy = srcH - 1 - v; break;
                    case 270: sx = srcW - 1 - v; sy = u; break;
                    default: sx = u; sy = v;
                }
                int o = sy * rowStride + sx * pixStride;
                int i = y * IW + x;
                input[i] = ((data[o] & 0xff) / 255f - mean[0]) / std[0];
                input[plane + i] = ((data[o + 1] & 0xff) / 255f - mean[1]) / std[1];
                input[2 * plane + i] = ((data[o + 2] & 0xff) / 255f - mean[2]) / std[2];
            }
        }
        OnnxTensor t = OnnxTensor.createTensor(env, FloatBuffer.wrap(input), new long[] { 1, 3, IH, IW });
        OrtSession.Result res = null;
        int len;
        try {
            res = session.run(Collections.singletonMap(inName, t));
            OnnxTensor o = (OnnxTensor) res.get(0);
            FloatBuffer fb = o.getFloatBuffer();
            len = fb.remaining();
            if (out.length < len) out = new float[len];
            fb.get(out, 0, len);
        } finally {
            t.close();
            if (res != null) res.close();
        }
        if (len != IW * IH) { lastMs = -1; return; }                   // beklenmeyen çıktı boyutu
        // Şerit analizi: yürüyüş bandı = görüntünün alt-orta kısmı (satır %40-%90)
        int y0 = (int) (IH * 0.40), y1 = (int) (IH * 0.90);
        // kare başına yüzde 98'lik en yakın değeri referansa yedir (ani değişimi önlemek için yavaş)
        float[] all = new float[(IW * IH) / 16];
        int k = 0;
        for (int i = 0; i < IW * IH && k < all.length; i += 16) all[k++] = out[i];
        Arrays.sort(all, 0, k);
        double p98 = all[(int) (k * 0.98)];
        ref = ref == 0 ? p98 : Math.max(p98, ref * 0.97 + p98 * 0.03);   // yukarı hızlı, aşağı yavaş
        double refSafe = Math.max(ref, 1e-3);
        for (int l = 0; l < 3; l++) {
            int x0 = l * IW / 3, x1 = (l + 1) * IW / 3;
            int n = (y1 - y0) * (x1 - x0);
            float[] vals = new float[n];
            int q = 0;
            for (int y = y0; y < y1; y++) for (int x = x0; x < x1; x++) vals[q++] = out[y * IW + x];
            Arrays.sort(vals);
            double top = 0;
            int from = (int) (n * 0.75);
            for (int i = from; i < n; i++) top += vals[i];
            top /= Math.max(1, n - from);
            lane[l] = (float) (top / refSafe);
            if (l == 1) {
                double mean2 = 0, var = 0;
                for (int i = 0; i < n; i++) mean2 += vals[i];
                mean2 /= n;
                for (int i = 0; i < n; i++) var += (vals[i] - mean2) * (vals[i] - mean2);
                double sd = Math.sqrt(var / n);
                wall = mean2 / refSafe > 0.70 && sd / Math.max(mean2, 1e-6) < 0.18;   // yakın ve düz yüzey
            }
        }
        lastMs = (int) ((System.nanoTime() - t0) / 1000000L);
    }
}
