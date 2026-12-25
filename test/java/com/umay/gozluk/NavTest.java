package com.umay.gozluk;

import java.util.ArrayList;
import java.util.List;
import java.util.Random;

/** Sahte GPS ile rotayı yürür; söylenenleri denetler. Çalıştırma: test/java/run.sh */
public class NavTest {
    static final double LA = 39.9208, LO = 32.8541, M = 1 / 111195.0, K = Math.cos(Math.toRadians(LA));
    static int fail = 0;
    static void ok(boolean b, String m) { System.out.println((b ? "  tamam  " : "  HATA   ") + m); if (!b) fail++; }
    static String c(double e, double n) { return String.format(java.util.Locale.US, "[%.7f,%.7f]", LO + e * M / K, LA + n * M); }
    static String step(String type, String mod, String name, double... xy) {
        StringBuilder s = new StringBuilder();
        for (int i = 0; i < xy.length; i += 2) s.append(i > 0 ? "," : "").append(c(xy[i], xy[i + 1]));
        return "{\"name\":\"" + name + "\",\"distance\":1,\"maneuver\":{\"type\":\"" + type + "\",\"modifier\":\"" + mod + "\"},\"geometry\":{\"type\":\"LineString\",\"coordinates\":[" + s + "]}}";
    }
    // kuzeye 120 m, sağa 80 m, 10 m sonra (hemen) sola, kuzeye 60 m
    static String json() {
        return "{\"code\":\"Ok\",\"routes\":[{\"legs\":[{\"steps\":[" + step("depart", "straight", "Atatürk Bulvarı", 0, 0, 0, 60) + "," + step("new name", "straight", "Kızılay", 0, 60, 0, 120) + ","
            + step("turn", "right", "Ziya Gökalp Caddesi", 0, 120, 80, 120) + "," + step("turn", "left", "Ara", 80, 120, 80, 130) + "," + step("turn", "right", "Son", 80, 130, 140, 130) + "," + step("arrive", "left", "Son", 140, 130, 140, 130) + "]}]}]}";
    }
    static List<String> walk(UmayNav n, double[][] pts, double noise, double speed, double heading, boolean verbose) {
        Random r = new Random(7); List<String> said = new ArrayList<String>(); long t = 100000; double busy = 0;
        for (int i = 0; i + 1 < pts.length; i++) {
            double dx = pts[i + 1][0] - pts[i][0], dy = pts[i + 1][1] - pts[i][1], L = Math.hypot(dx, dy);
            for (double d = 0; d < L; d += speed) {
                double e = pts[i][0] + dx * d / L + r.nextGaussian() * noise, no = pts[i][1] + dy * d / L + r.nextGaussian() * noise;
                UmayNav.Out o = n.update(LA + no * M, LO + e * M / K, 5 + noise, t, heading);
                if (o != null && (t >= busy || o.urgent)) {
                    if (verbose) System.out.printf("    [%.0f,%.0f] %s%n", e, no, o.texts);
                    said.addAll(o.texts); n.said(o, t); busy = t + 1800 * o.texts.size();
                }
                t += 1000;
            }
        }
        return said;
    }
    static boolean order(List<String> l, String... w) { int i = 0; for (String s : l) if (i < w.length && s.equals(w[i])) i++; return i == w.length; }
    public static void main(String[] a) throws Exception {
        double[][] path = { { 0, 0 }, { 0, 120 }, { 80, 120 }, { 80, 130 }, { 145, 130 } };
        for (double noise : new double[] { 0, 2, 4 }) {
            System.out.println("Rota yürüyüşü, GPS hatası " + noise + " m");
            UmayNav n = new UmayNav(UmayNav.parse(json()));
            List<String> s = walk(n, path, noise, 1.3, 90, noise == 2);
            ok(s.get(0).equals("Solunuza dönün ve yürüyün."), "doğuya bakarken kuzey için sola döndürür");
            ok(s.contains("Yüz yirmi metre düz yürüyün."), "ilk düz yol 120 m");
            ok(order(s, "Elli metre sonra sağa dönün.", "Yirmi metre sonra sağa dönün.", "Şimdi sağa dönün."), "sağa dönüş 50/20/şimdi sırasıyla");
            ok(order(s, "Şimdi sola dönün.", "Ardından sağa dönün."), "peş peşe dönüşü önceden söyler");
            ok(n.arrived && order(s, "Hedefinize ulaştınız.", "Hedefiniz solunuzda."), "varış ve yönü");
            ok(!s.contains("Rotadan çıktınız, yeni yol hesaplıyorum.") && !s.contains("Ters yöne gidiyorsunuz, arkanıza dönün."), "yanlış alarm yok");
            int now = 0; for (String x : s) if (x.equals("Şimdi sağa dönün.")) now++;
            ok(now <= 2, "aynı dönüş tekrarlanmıyor (" + now + ")");
        }
        System.out.println("Dönüşü kaçırma");
        ok(walk(new UmayNav(UmayNav.parse(json())), new double[][] { { 0, 0 }, { 0, 190 } }, 2, 1.3, 0, false).contains("Rotadan çıktınız, yeni yol hesaplıyorum."), "rotadan çıkınca yeniden hesaplar");
        System.out.println("Ters yön");
        ok(walk(new UmayNav(UmayNav.parse(json())), new double[][] { { 0, 0 }, { 0, 70 }, { 0, 20 } }, 1, 1.3, 0, false).contains("Ters yöne gidiyorsunuz, arkanıza dönün."), "geri yürüyünce uyarır");
        System.out.println("Sayılar");
        ok(UmayNav.distWords(2480).equals("iki buçuk kilometre") && UmayNav.distWords(1000).equals("bin metre") && UmayNav.distWords(253).equals("iki yüz elli metre"), "uzaklık yazımı");
        List<UmayRoute.Place> pl = UmayRoute.parsePhoton("{\"features\":[{\"geometry\":{\"coordinates\":[32.90,39.95]},\"properties\":{\"name\":\"Kızılay Meydanı\",\"city\":\"Ankara\"}},{\"geometry\":{\"coordinates\":[32.8541,39.9210]},\"properties\":{\"name\":\"Güvenpark\",\"city\":\"Ankara\"}},{\"geometry\":{\"coordinates\":[32.8545,39.9215]},\"properties\":{\"name\":\"Kızılay Meydanı\",\"district\":\"Çankaya\"}}]}");
        List<UmayRoute.Place> rk = UmayRoute.rank(pl, "kizilay meydani", LA, LO, 4);
        ok(rk.size() == 2 && rk.get(0).addr.equals("Çankaya"), "yakın ve adı tutan yer önce, alakasız yer elenir");
        ok(UmayWa.intl("0532 123 45 67").equals("905321234567") && UmayWa.intl("+90 532 1234567").equals("905321234567"), "WhatsApp numarası");

        System.out.println("Konuşma algılama");
        for (double nz : new double[] { 30, 400, 1500 }) for (int lead : new int[] { 0, 1000 }) {
            UmayVad v = new UmayVad(); Random r = new Random(3); int end = -1; int sp = 16 * lead, stop = sp + 16000 * 2;
            for (int f = 0; f < 300; f++) {
                short[] b = new short[320];
                for (int i = 0; i < 320; i++) { int k = f * 320 + i; double x = r.nextGaussian() * nz; if (k >= sp && k < stop && (k / 2400) % 3 != 2) x += nz * 5 * Math.sin(k * 0.12) + 900 * Math.sin(k * 0.2); b[i] = (short) Math.max(-32768, Math.min(32767, x)); }
                v.feed(b, 320);
                if (v.speech && v.quietMs() > 750) { end = v.elapsedMs(); break; }
            }
            ok(v.speech && v.startFrame * 20 <= lead + 100 && end > 0 && Math.abs(end - (lead + 2750)) < 350, "gürültü " + nz + ", " + lead + " ms sonra konuşma: başlangıç " + v.startFrame * 20 + ", bitiş " + end);
        }
        UmayVad q = new UmayVad(); Random r = new Random(5); short[] b = new short[320];
        for (int f = 0; f < 300; f++) { for (int i = 0; i < 320; i++) b[i] = (short) (r.nextGaussian() * 1500); q.feed(b, 320); }
        ok(!q.speech, "yalnızca gürültü varken konuşma sanmaz");
        System.out.println(fail == 0 ? "\nHEPSİ TAMAM" : "\n" + fail + " HATA"); System.exit(fail == 0 ? 0 : 1);
    }
}
