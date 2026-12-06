package com.umay.gozluk;

import ai.onnxruntime.OnnxTensor;
import ai.onnxruntime.OrtEnvironment;
import ai.onnxruntime.OrtSession;

import java.nio.FloatBuffer;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;

/** YOLOX-Nano (82 sınıf) için ön işleme, çözme ve NMS: app.js ve core.js'in Java karşılığı. */
final class UmayDetector {

    private final OrtEnvironment env;
    private final OrtSession session;
    private final String inName;
    final int n;
    private final int numClasses;
    private final boolean bgr, scale255, rawDecode;
    private final int[] gx, gy, st;
    private final int total;
    private final float[] input;
    private float[] outArr = new float[0];
    final UmaySpeaker.Cls[] classes;

    UmayDetector(byte[] modelBytes, int n, int numClasses, int[] strides, boolean bgr, boolean scale255, boolean rawDecode, UmaySpeaker.Cls[] classes) throws Exception {
        this.n = n;
        this.numClasses = numClasses;
        this.bgr = bgr;
        this.scale255 = scale255;
        this.rawDecode = rawDecode;
        this.classes = classes;
        int cnt = 0;
        for (int s : strides) cnt += (n / s) * (n / s);
        total = cnt;
        gx = new int[cnt];
        gy = new int[cnt];
        st = new int[cnt];
        int k = 0;
        for (int s : strides) {
            int m = n / s;
            for (int y = 0; y < m; y++) for (int x = 0; x < m; x++) { gx[k] = x; gy[k] = y; st[k] = s; k++; }
        }
        input = new float[3 * n * n];
        env = OrtEnvironment.getEnvironment();
        OrtSession.SessionOptions so = new OrtSession.SessionOptions();
        so.setIntraOpNumThreads(3);
        session = env.createSession(modelBytes, so);
        inName = session.getInputNames().iterator().next();
    }

    void close() {
        try { session.close(); } catch (Exception e) { }
    }

    /** rgba: kamera karesi (RGBA_8888), srcW×srcH; rot: kareyi dik tutmak için saat yönünde gereken derece. */
    List<UmaySpeaker.Det> detect(byte[] data, int rowStride, int pixStride, int srcW, int srcH, int rot, double thr, int[] outDims) throws Exception {
        boolean swap = (rot % 180) != 0;
        int W = swap ? srcH : srcW, H = swap ? srcW : srcH;
        outDims[0] = W;
        outDims[1] = H;
        double r = Math.min((double) n / W, (double) n / H);
        int w = (int) Math.round(W * r), h = (int) Math.round(H * r);
        Arrays.fill(input, 114f);
        int plane = n * n;
        float k = scale255 ? 1f : (1f / 255f);
        for (int y = 0; y < h; y++) {
            int v = Math.min(H - 1, (int) ((y + 0.5) / r));
            for (int x = 0; x < w; x++) {
                int u = Math.min(W - 1, (int) ((x + 0.5) / r));
                int sx, sy;
                switch (rot) {
                    case 90: sx = v; sy = srcH - 1 - u; break;
                    case 180: sx = srcW - 1 - u; sy = srcH - 1 - v; break;
                    case 270: sx = srcW - 1 - v; sy = u; break;
                    default: sx = u; sy = v;
                }
                int o = sy * rowStride + sx * pixStride;
                float R = data[o] & 0xff, G = data[o + 1] & 0xff, B = data[o + 2] & 0xff;
                int i = y * n + x;
                if (bgr) { input[i] = B * k; input[plane + i] = G * k; input[2 * plane + i] = R * k; }
                else { input[i] = R * k; input[plane + i] = G * k; input[2 * plane + i] = B * k; }
            }
        }
        OnnxTensor t = OnnxTensor.createTensor(env, FloatBuffer.wrap(input), new long[] { 1, 3, n, n });
        OrtSession.Result res = null;
        try {
            res = session.run(Collections.singletonMap(inName, t));
            OnnxTensor out = (OnnxTensor) res.get(0);
            FloatBuffer fb = out.getFloatBuffer();
            int len = fb.remaining();
            if (outArr.length < len) outArr = new float[len];
            fb.get(outArr, 0, len);
        } finally {
            t.close();
            if (res != null) res.close();
        }
        List<UmaySpeaker.Det> boxes = decode(Math.min(thr, 0.9));
        boxes = nms(boxes, 0.45, 40);
        List<UmaySpeaker.Det> out = new ArrayList<UmaySpeaker.Det>();
        for (UmaySpeaker.Det b : boxes) {
            UmaySpeaker.Det d = new UmaySpeaker.Det();
            d.x1 = Math.max(0, b.x1 / r);
            d.y1 = Math.max(0, b.y1 / r);
            d.x2 = Math.min(W, b.x2 / r);
            d.y2 = Math.min(H, b.y2 / r);
            d.score = b.score;
            d.cls = b.cls;
            if (d.x2 - d.x1 <= 2 || d.y2 - d.y1 <= 2) continue;
            out.add(d);
        }
        // trafik ışığı rengi
        for (UmaySpeaker.Det d : out) {
            UmaySpeaker.Cls cl = (d.cls >= 0 && d.cls < classes.length) ? classes[d.cls] : null;
            if (cl == null || !cl.color) continue;
            double bw = d.x2 - d.x1, bh = d.y2 - d.y1;
            if (bw < 5 || bh < 5) continue;
            double kk = Math.min(1, 64 / Math.max(bw, bh));
            int cw = Math.max(4, (int) Math.round(bw * kk)), ch = Math.max(4, (int) Math.round(bh * kk));
            int[] px = new int[cw * ch * 4];
            for (int j = 0; j < ch; j++) {
                for (int i = 0; i < cw; i++) {
                    int u = (int) Math.min(W - 1, Math.max(0, d.x1 + (i + 0.5) * bw / cw));
                    int v = (int) Math.min(H - 1, Math.max(0, d.y1 + (j + 0.5) * bh / ch));
                    int sx, sy;
                    switch (rot) {
                        case 90: sx = v; sy = srcH - 1 - u; break;
                        case 180: sx = srcW - 1 - u; sy = srcH - 1 - v; break;
                        case 270: sx = srcW - 1 - v; sy = u; break;
                        default: sx = u; sy = v;
                    }
                    int o = sy * rowStride + sx * pixStride, p = (j * cw + i) * 4;
                    px[p] = data[o] & 0xff;
                    px[p + 1] = data[o + 1] & 0xff;
                    px[p + 2] = data[o + 2] & 0xff;
                    px[p + 3] = 255;
                }
            }
            d.color = lightColor(px, cw, ch);
        }
        return out;
    }

    private List<UmaySpeaker.Det> decode(double thr) {
        int stride = 5 + numClasses;
        List<UmaySpeaker.Det> out = new ArrayList<UmaySpeaker.Det>();
        for (int i = 0; i < total; i++) {
            int o = i * stride;
            float obj = outArr[o + 4];
            if (obj < thr) continue;
            int best = -1;
            float bs = 0;
            for (int c = 0; c < numClasses; c++) {
                float v = outArr[o + 5 + c];
                if (v > bs) { bs = v; best = c; }
            }
            double score = obj * bs;
            if (score < thr) continue;
            double cx, cy, w, h;
            if (rawDecode) {
                int s = st[i];
                cx = (outArr[o] + gx[i]) * s;
                cy = (outArr[o + 1] + gy[i]) * s;
                w = Math.exp(outArr[o + 2]) * s;
                h = Math.exp(outArr[o + 3]) * s;
            } else {
                cx = outArr[o]; cy = outArr[o + 1]; w = outArr[o + 2]; h = outArr[o + 3];
            }
            UmaySpeaker.Det d = new UmaySpeaker.Det();
            d.x1 = cx - w / 2; d.y1 = cy - h / 2; d.x2 = cx + w / 2; d.y2 = cy + h / 2;
            d.score = score;
            d.cls = best;
            out.add(d);
        }
        return out;
    }

    private static double iou(UmaySpeaker.Det a, UmaySpeaker.Det b) {
        double x1 = Math.max(a.x1, b.x1), y1 = Math.max(a.y1, b.y1), x2 = Math.min(a.x2, b.x2), y2 = Math.min(a.y2, b.y2);
        double inter = Math.max(0, x2 - x1) * Math.max(0, y2 - y1);
        double ua = (a.x2 - a.x1) * (a.y2 - a.y1) + (b.x2 - b.x1) * (b.y2 - b.y1) - inter;
        return ua > 0 ? inter / ua : 0;
    }

    private static List<UmaySpeaker.Det> nms(List<UmaySpeaker.Det> boxes, double iouThr, int maxOut) {
        boxes.sort((a, b) -> Double.compare(b.score, a.score));
        List<UmaySpeaker.Det> keep = new ArrayList<UmaySpeaker.Det>();
        for (UmaySpeaker.Det b : boxes) {
            boolean ok = true;
            for (UmaySpeaker.Det k : keep) {
                if (k.cls == b.cls && iou(k, b) > iouThr) { ok = false; break; }
            }
            if (ok) {
                keep.add(b);
                if (keep.size() >= maxOut) break;
            }
        }
        return keep;
    }

    /** core.js lightColor: d = RGBA dizisi (w*h*4). Döner "kirmizi" | "sari" | "yesil" | null. */
    static String lightColor(int[] d, int w, int h) {
        if (w < 4 || h < 4) return null;
        int x0 = (int) Math.floor(w * 0.08), x1 = (int) Math.ceil(w * 0.92), y0 = (int) Math.floor(h * 0.04), y1 = (int) Math.ceil(h * 0.96);
        boolean vertical = h >= w * 1.5;
        double[] sc = new double[3];   // 0 kırmızı, 1 sarı, 2 yeşil
        for (int y = y0; y < y1; y++) {
            int band = Math.min(2, (int) Math.floor((double) (y - y0) / (y1 - y0) * 3));
            for (int x = x0; x < x1; x++) {
                int i = (y * w + x) * 4;
                int r = d[i], g = d[i + 1], b = d[i + 2];
                int mx = Math.max(r, Math.max(g, b)), mn = Math.min(r, Math.min(g, b));
                if (mx < 200 || (mx - mn) < 0.2 * mx) continue;
                double dl = mx - mn, hh;
                if (mx == r) hh = 60 * (((g - b) / dl) % 6);
                else if (mx == g) hh = 60 * ((b - r) / dl + 2);
                else hh = 60 * ((r - g) / dl + 4);
                if (hh < 0) hh += 360;
                int k = -1;
                double sat = (mx - mn) / (double) mx;
                if ((hh <= 12 || hh >= 344) && sat >= 0.45) k = 0;
                else if (hh >= 35 && hh <= 62 && sat >= 0.5) k = 1;
                else if (hh >= 90 && hh <= 190) k = 2;
                if (k < 0) continue;
                double wgt = 1;
                if (vertical) wgt = band == k ? 1.4 : (Math.abs(band - k) == 2 ? 0.5 : 0.9);
                sc[k] += wgt;
            }
        }
        int top = 0;
        for (int k = 1; k < 3; k++) if (sc[k] > sc[top]) top = k;
        double sec = 0;
        for (int k = 0; k < 3; k++) if (k != top && sc[k] > sec) sec = sc[k];
        double area = (double) (x1 - x0) * (y1 - y0);
        if (sc[top] < Math.max(3, area * 0.004) || sc[top] < 1.8 * sec) return null;
        return top == 0 ? "kirmizi" : top == 1 ? "sari" : "yesil";
    }
}
