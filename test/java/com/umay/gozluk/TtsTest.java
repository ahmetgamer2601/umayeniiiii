package com.umay.gozluk;

import java.io.File;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.List;

/** Yerel ses motorunu tarayıcı motorunun çıktısıyla karşılaştırır ve süresini ölçer. test/java/tts.sh çalıştırır. */
public class TtsTest {
    public static void main(String[] a) throws Exception {
        File m = new File("antalia/models"), d = new File(a[0]);
        int th = Integer.parseInt(a[1]);
        UmayTts t = new UmayTts(r(m, "text.int8.onnx"), r(m, "cond.int8.onnx"), r(m, "flow.int8.onnx"), r(m, "vocoder.int8.onnx"), th);
        List<String> lines = Files.readAllLines(new File(d, "metin.txt").toPath(), StandardCharsets.UTF_8);
        for (int k = 0; k < 3; k++) t.synth("merhaba, ısınma " + "abc".charAt(k) + ".", 4, 1, () -> false);
        int bad = 0;
        for (int i = 0; i < lines.size(); i++) {
            long t0 = System.nanoTime();
            short[] x = t.synth(lines.get(i), 4, 1, () -> false);
            double ms = (System.nanoTime() - t0) / 1e6;
            ByteBuffer b = ByteBuffer.wrap(Files.readAllBytes(new File(d, i + ".f32").toPath())).order(ByteOrder.LITTLE_ENDIAN);
            int n = b.remaining() / 4;
            double xy = 0, xx = 0, yy = 0;                      // 20 ms'lik ses yüksekliği eğrileri karşılaştırılır (dalga biçimi motor sürümüne göre oynar)
            for (int j = 0; j + 960 <= Math.min(n, x.length); j += 960) {
                double u = 0, v = 0;
                for (int k = j; k < j + 960; k++) { u += (double) x[k] * x[k]; double f = b.getFloat(k * 4); v += f * f; }
                u = Math.sqrt(u); v = Math.sqrt(v); xy += u * v; xx += u * u; yy += v * v;
            }
            double c = xy / Math.sqrt(xx * yy);
            boolean ok = Math.abs(n - x.length) <= 4800 && x.length > 9600 && c > 0.95;
            if (!ok) bad++;
            System.out.printf("%s  %.2f sn ses, %.0f ms, benzerlik %.3f, uzunluk farkı %d  %s%n", ok ? "tamam" : "HATA ", x.length / 48000.0, ms, c, n - x.length, lines.get(i));
        }
        long t0 = System.nanoTime();
        t.synth(lines.get(0), 4, 1, () -> false);
        if ((System.nanoTime() - t0) / 1e6 > 5) { bad++; System.out.println("HATA önbellek"); }
        if (t.synth("iptal edilecek cümle.", 4, 1, () -> true) != null) { bad++; System.out.println("HATA iptal"); }
        t.close();
        System.out.println(bad == 0 ? "SES: hepsi tamam" : bad + " hata");
        System.exit(bad == 0 ? 0 : 1);
    }
    static byte[] r(File d, String n) throws Exception { return Files.readAllBytes(new File(d, n).toPath()); }
}
