package com.umay.gozluk;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;

/** Adım adım yürüyüş yönlendirmesi: konumu rotaya oturtur, ne zaman ne söyleneceğine karar verir. Android'e bağımlı değildir (test edilebilir).
    Cümleler voices/ klasöründeki hazır doğal kayıtlarla birebir aynıdır (scripts/voice-lines.mjs). */
final class UmayNav {

    static final class Man { double at; String mod; String street = ""; }
    static final class Route {
        double[] lat, lon, cum;
        final List<Man> mans = new ArrayList<Man>();
        double total, seconds;
        String arriveSide = "";
        String firstStreet = "";
    }
    static final class Out {
        final List<String> texts = new ArrayList<String>();
        String kind; boolean urgent; int man, stage;
        Out(String kind, boolean urgent) { this.kind = kind; this.urgent = urgent; }
        Out add(String t) { texts.add(t); return this; }
    }

    /* ---------- metin ---------- */
    private static final String[] ONE = { "", "bir", "iki", "üç", "dört", "beş", "altı", "yedi", "sekiz", "dokuz" };
    private static final String[] TEN = { "", "on", "yirmi", "otuz", "kırk", "elli", "altmış", "yetmiş", "seksen", "doksan" };
    static String num(int n) {
        if (n <= 0) return "sıfır";
        StringBuilder s = new StringBuilder();
        if (n >= 1000) { if (n / 1000 > 1) s.append(num(n / 1000)).append(' '); s.append("bin "); n %= 1000; }
        if (n >= 100) { if (n / 100 > 1) s.append(ONE[n / 100]).append(' '); s.append("yüz "); n %= 100; }
        if (n >= 10) { s.append(TEN[n / 10]).append(' '); n %= 10; }
        if (n > 0) s.append(ONE[n]);
        return s.toString().trim();
    }
    static String cap(String s) { return s.isEmpty() ? s : (s.charAt(0) == 'i' ? "İ" : s.substring(0, 1).toUpperCase()) + s.substring(1); }
    /** Söylenecek uzaklık: 300 m'ye kadar onar, sonrası ellişer metre. */
    static int snap(double d) {
        if (d < 300) return Math.max(10, (int) Math.round(d / 10) * 10);
        return Math.min(1000, (int) Math.round(d / 50) * 50);
    }
    static String distWords(double d) {
        if (d > 1025) {
            int half = (int) Math.round(d / 500);
            return half % 2 == 0 ? num(half / 2) + " kilometre" : num(half / 2) + " buçuk kilometre";
        }
        return num(snap(d)) + " metre";
    }
    static String action(String mod) {
        if ("right".equals(mod)) return "sağa dönün";
        if ("left".equals(mod)) return "sola dönün";
        if ("slight right".equals(mod)) return "hafif sağa dönün";
        if ("slight left".equals(mod)) return "hafif sola dönün";
        if ("sharp right".equals(mod)) return "keskin sağa dönün";
        if ("sharp left".equals(mod)) return "keskin sola dönün";
        if ("uturn".equals(mod)) return "geri dönün";
        return "düz devam edin";
    }

    /* ---------- geometri ---------- */
    static double dist(double la1, double lo1, double la2, double lo2) {
        double k = Math.PI / 180, x = (lo2 - lo1) * k * Math.cos((la1 + la2) / 2 * k), y = (la2 - la1) * k;
        return Math.sqrt(x * x + y * y) * 6371000;
    }
    static double bearing(double la1, double lo1, double la2, double lo2) {
        double k = Math.PI / 180, x = (lo2 - lo1) * Math.cos((la1 + la2) / 2 * k), y = la2 - la1;
        return (Math.toDegrees(Math.atan2(x, y)) + 360) % 360;
    }
    static double angle(double a, double b) { double d = (a - b) % 360; if (d > 180) d -= 360; if (d <= -180) d += 360; return d; }

    /** OSRM cevabını (steps=true, geometries=geojson) rotaya çevirir. */
    static Route parse(String json) throws Exception {
        JSONObject o = new JSONObject(json);
        if (!"Ok".equals(o.optString("code"))) throw new Exception("rota yok: " + o.optString("code"));
        JSONObject rt = o.getJSONArray("routes").getJSONObject(0);
        Route r = new Route();
        List<double[]> pts = new ArrayList<double[]>();
        double run = 0;
        JSONArray legs = rt.getJSONArray("legs");
        for (int l = 0; l < legs.length(); l++) {
            JSONArray steps = legs.getJSONObject(l).getJSONArray("steps");
            for (int i = 0; i < steps.length(); i++) {
                JSONObject s = steps.getJSONObject(i), m = s.getJSONObject("maneuver");
                String type = m.optString("type"), mod = m.optString("modifier", "straight"), name = s.optString("name", "");
                if ("depart".equals(type)) r.firstStreet = name;
                else if ("arrive".equals(type)) r.arriveSide = mod;
                else {
                    boolean minor = "straight".equals(mod) || (("new name".equals(type) || "continue".equals(type)) && mod.startsWith("slight"));
                    if (!minor) { Man x = new Man(); x.at = run; x.mod = mod; x.street = name; r.mans.add(x); }
                }
                JSONArray c = s.getJSONObject("geometry").getJSONArray("coordinates");
                for (int k = 0; k < c.length(); k++) {
                    double lo = c.getJSONArray(k).getDouble(0), la = c.getJSONArray(k).getDouble(1);
                    if (!pts.isEmpty()) {
                        double[] p = pts.get(pts.size() - 1);
                        double d = dist(p[0], p[1], la, lo);
                        if (d < 0.05) continue;
                        run += d;
                    }
                    pts.add(new double[] { la, lo, run });
                }
            }
        }
        if (pts.size() < 2) throw new Exception("rota çok kısa");
        int n = pts.size();
        r.lat = new double[n]; r.lon = new double[n]; r.cum = new double[n];
        for (int i = 0; i < n; i++) { r.lat[i] = pts.get(i)[0]; r.lon[i] = pts.get(i)[1]; r.cum[i] = pts.get(i)[2]; }
        r.total = run;
        r.seconds = run / 1.1;                                          // görme engelli yayalar için temkinli hız
        return r;
    }

    /* ---------- yönlendirme ---------- */
    final Route r;
    double along = 0, lateral = 0, remain, toNext;
    int next = 0;
    boolean arrived = false;
    private double maxAlong = 0;
    private int stage = -1, off = 0, back = 0, weak = 0;
    private boolean started = false, rerouteAsked = false;
    private long lastSay = 0, lastWeak = -60000, lastBack = -60000;

    UmayNav(Route r) { this.r = r; remain = r.total; toNext = r.mans.isEmpty() ? r.total : r.mans.get(0).at; }

    private double[] project(double la, double lo, double from, double to) {
        double bestD = 1e18, bestA = 0, k = Math.PI / 180 * 6371000, c = Math.cos(la * Math.PI / 180);
        for (int i = 0; i + 1 < r.lat.length; i++) {
            if (r.cum[i + 1] < from || r.cum[i] > to) continue;
            double ax = (r.lon[i] - lo) * k * c, ay = (r.lat[i] - la) * k, bx = (r.lon[i + 1] - lo) * k * c, by = (r.lat[i + 1] - la) * k;
            double dx = bx - ax, dy = by - ay, L = dx * dx + dy * dy, t = L > 0 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / L)) : 0;
            double px = ax + t * dx, py = ay + t * dy, d = Math.sqrt(px * px + py * py);
            if (d < bestD - 0.01) { bestD = d; bestA = r.cum[i] + t * (r.cum[i + 1] - r.cum[i]); }
        }
        return new double[] { bestD, bestA };
    }
    double segBearing(double a) {
        for (int i = 0; i + 1 < r.lat.length; i++) if (r.cum[i + 1] > a + 0.5 || i + 2 == r.lat.length) return bearing(r.lat[i], r.lon[i], r.lat[i + 1], r.lon[i + 1]);
        return 0;
    }

    /** Yeni konum. heading: kameranın baktığı yön (derece) ya da NaN. Söylenecek bir şey varsa döner; gerçekten söylenince said() çağrılmalı. */
    Out update(double la, double lo, double acc, long t, double heading) {
        if (arrived) return null;
        if (acc > 40) {
            if (++weak >= 4 && t - lastWeak > 60000) return new Out("weak", false).add("Konum sinyali zayıf, lütfen yavaş yürüyün.");
            return null;
        }
        weak = 0;
        double[] p = project(la, lo, along - 40, along + 80);
        if (p[0] > 20) { double[] g = project(la, lo, -1, 1e12); if (g[0] < 12) p = g; }
        lateral = p[0];
        if (lateral > Math.max(20, Math.min(acc, 30) * 1.3)) {
            if (++off >= 4 && !rerouteAsked) return new Out("reroute", false).add("Rotadan çıktınız, yeni yol hesaplıyorum.");
            return null;
        }
        off = 0;
        along = p[1];
        remain = Math.max(0, r.total - along);
        while (next < r.mans.size() && along > r.mans.get(next).at + 3) { next++; stage = -1; }
        toNext = (next < r.mans.size() ? r.mans.get(next).at : r.total) - along;

        if (remain <= 12) {
            Out o = new Out("arrive", true).add("Hedefinize ulaştınız.");
            if (r.arriveSide.contains("right")) o.add("Hedefiniz sağınızda.");
            else if (r.arriveSide.contains("left")) o.add("Hedefiniz solunuzda.");
            return o;
        }
        if (along > maxAlong) { maxAlong = along; back = 0; }
        else if (maxAlong - along > 12 && acc < 20) {
            if (++back >= 3 && t - lastBack > 20000) return new Out("back", true).add("Ters yöne gidiyorsunuz, arkanıza dönün.");
        }
        if (!started) {
            Out o = new Out("start", false);
            if (!Double.isNaN(heading)) {
                double d = angle(segBearing(along), heading), a = Math.abs(d);
                o.add(a < 40 ? "Önünüze doğru yürüyün." : a > 140 ? "Arkanıza dönün ve yürüyün." : d > 0 ? "Sağınıza dönün ve yürüyün." : "Solunuza dönün ve yürüyün.");
            }
            return leg(o);
        }
        boolean last = next >= r.mans.size();
        int want = last ? (toNext <= 32 ? 1 : 0) : toNext <= 10 ? 3 : toNext <= 22 ? 2 : toNext <= 52 ? 1 : 0;
        if (want > stage) {
            Out o = new Out("turn", want == 3);
            if (want == 0) return leg(o);
            o.man = next; o.stage = want;
            if (last) return o.add("Hedefe " + distWords(toNext) + " kaldı.");
            String a = action(r.mans.get(next).mod);
            if (want == 3) o.add("Şimdi " + a + ".");
            else o.add(cap(num(Math.min(50, snap(toNext)))) + " metre sonra " + a + ".");
            if (want == 3 && next + 1 < r.mans.size() && r.mans.get(next + 1).at - r.mans.get(next).at < 14) o.add("Ardından " + action(r.mans.get(next + 1).mod) + ".");
            return o;
        }
        if (t - lastSay > 60000 && remain > 60 && toNext > 60) return new Out("progress", false).add("Hedefe " + distWords(remain) + " kaldı.");
        return null;
    }

    /** "120 metre düz yürüyün. Ardından sağa dönün." */
    private Out leg(Out o) {
        o.man = next;
        o.stage = toNext <= 10 ? 3 : toNext <= 22 ? 2 : toNext <= 52 ? 1 : 0;
        boolean last = next >= r.mans.size();
        if (last) o.stage = toNext <= 32 ? 1 : 0;
        if (toNext > 10 || last) o.add(cap(distWords(toNext)) + " düz yürüyün.");
        if (!last) o.add((toNext > 10 ? "Ardından " : "Şimdi ") + action(r.mans.get(next).mod) + ".");
        return o;
    }

    void said(Out o, long t) {
        lastSay = t;
        if ("weak".equals(o.kind)) lastWeak = t;
        else if ("back".equals(o.kind)) { lastBack = t; maxAlong = along; back = 0; }
        else if ("reroute".equals(o.kind)) rerouteAsked = true;
        else if ("arrive".equals(o.kind)) arrived = true;
        else if ("start".equals(o.kind) || "turn".equals(o.kind)) { started = true; if (o.man == next) stage = Math.max(stage, o.stage); }
    }
    void rerouteFailed() { rerouteAsked = false; off = -10; }

    /** "Tekrar söyle" / "ne kadar kaldı": o anki durumun tamamı. */
    List<String> summary() {
        List<String> l = new ArrayList<String>();
        l.add("Hedefe " + distWords(remain) + " kaldı.");
        l.addAll(leg(new Out("sum", false)).texts);
        return l;
    }
    String nextAction() { return next < r.mans.size() ? action(r.mans.get(next).mod) : "hedefiniz"; }
    String nextMod() { return next < r.mans.size() ? r.mans.get(next).mod : "arrive"; }
    String nextStreet() { return next < r.mans.size() ? r.mans.get(next).street : ""; }
}
