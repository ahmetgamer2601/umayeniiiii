package com.umay.gozluk;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Iterator;
import java.util.LinkedList;
import java.util.List;
import java.util.Map;
import java.util.Set;

/** core.js'teki aday üretme, cümle kurma ve konuşma zamanlama mantığının Java karşılığı. */
final class UmaySpeaker {

    static final class Cls {
        String tr = "";
        boolean say, floorFilter, color;
        double w = 1, min = 0;
        int hits = 0;
    }

    static final class Det {
        double x1, y1, x2, y2, score;
        int cls;
        String color;
    }

    static final class Cand {
        int key, cls, hits;
        String dir, name, rawColor, color;
        double near, prio, score;
        boolean isNear, colorable, urgent, repeat;
    }

    static final class Track {
        LinkedList<Integer> hist = new LinkedList<Integer>();
        LinkedList<String> colHist = new LinkedList<String>();
        double lastSeen, lastSaid = -1e9, lastSaidNearness = 0;
        boolean said, lastSaidNear, nearOn;
        Double nearOffSince = null;
        String lastColor = null;
    }

    static String direction(Det b, double fw) {
        double c = (b.x1 + b.x2) / 2 / fw;
        return c < 0.34 ? "sol" : c > 0.66 ? "sag" : "on";
    }

    static double nearness(Det b, double fw, double fh) {
        double hr = (b.y2 - b.y1) / fh, ar = ((b.x2 - b.x1) * (b.y2 - b.y1)) / (fw * fh);
        return Math.max(hr * 0.8, Math.sqrt(ar));
    }

    static boolean floorLike(Det b, double fw, double fh) {
        double w = b.x2 - b.x1, h = b.y2 - b.y1;
        return b.y1 >= 0.40 * fh && b.y2 >= 0.85 * fh && h / w < 0.6;
    }

    static List<Cand> candidates(List<Det> dets, Cls[] classes, double fw, double fh, double nearThr) {
        Map<Integer, Cand> best = new HashMap<Integer, Cand>();
        for (Det d : dets) {
            if (d.cls < 0 || d.cls >= classes.length) continue;
            Cls cl = classes[d.cls];
            if (cl == null || !cl.say) continue;
            if (cl.min > 0 && d.score < cl.min) continue;
            if (cl.floorFilter && floorLike(d, fw, fh)) continue;
            String dir = direction(d, fw);
            double near = nearness(d, fw, fh);
            Cand c = new Cand();
            c.key = d.cls;
            c.cls = d.cls;
            c.dir = dir;
            c.near = near;
            c.isNear = near >= nearThr;
            c.prio = (cl.w > 0 ? cl.w : 1) * (near + 0.15) * (dir.equals("on") ? 1.25 : 1);
            c.name = cl.tr;
            c.score = d.score;
            c.hits = cl.hits > 0 ? cl.hits : 3;
            c.colorable = cl.color;
            c.rawColor = d.color;
            Cand o = best.get(c.key);
            if (o == null || c.prio > o.prio) best.put(c.key, c);
        }
        List<Cand> out = new ArrayList<Cand>(best.values());
        out.sort((a, b) -> Double.compare(b.prio, a.prio));
        return out;
    }

    static String where(String dir) {
        return dir.equals("sol") ? "solunuzda" : dir.equals("sag") ? "sağınızda" : "önünüzde";
    }

    static String colorTr(String c) {
        return "kirmizi".equals(c) ? "kırmızı" : "sari".equals(c) ? "sarı" : "yeşil";
    }

    static String phrase(Cand c) {
        String wh = where(c.dir);
        String nm = c.colorable ? (c.color != null ? colorTr(c.color) + " " + c.name : c.name) : c.name;
        if (c.repeat) {
            if (c.isNear) return "Dikkat, " + wh + " " + nm + ", yakın";
            return wh + " " + nm;
        }
        String tail = c.colorable && c.color == null
            ? (c.isNear ? ", rengi anlaşılmıyor" : " var, rengi anlaşılmıyor")
            : (c.isNear ? "" : " var");
        return (c.isNear ? "Dikkat, " + wh + " yakın " : wh + " ") + nm + tail;
    }

    /* ---------- konuşma zamanlayıcı ---------- */
    double repeatMs, gapMs = 2200, urgentGapMs = 1200, nearThr;
    final Map<Integer, Track> tracks = new HashMap<Integer, Track>();
    final List<Double> recent = new ArrayList<Double>();
    double lastAnyAt = -1e9;

    UmaySpeaker(double repeatMs, double nearThr) {
        this.repeatMs = repeatMs;
        this.nearThr = nearThr;
    }

    void touch(double now) {
        lastAnyAt = now;
    }

    List<Cand> update(List<Cand> cands, double now) {
        Set<Integer> seen = new HashSet<Integer>();
        for (Cand c : cands) seen.add(c.key);
        for (Cand c : cands) {
            Track t = tracks.get(c.key);
            if (t == null) {
                t = new Track();
                tracks.put(c.key, t);
            }
            t.lastSeen = now;
            t.hist.add(1);
            if (t.hist.size() > 5) t.hist.removeFirst();
            if (c.isNear) {
                t.nearOn = true;
                t.nearOffSince = null;
            } else if (t.nearOn) {
                if (c.near >= nearThr * 0.8) {
                    t.nearOffSince = null;
                } else {
                    if (t.nearOffSince == null) t.nearOffSince = now;
                    if (now - t.nearOffSince >= 1500) {
                        t.nearOn = false;
                        t.nearOffSince = null;
                    }
                }
            }
            if (c.colorable) {
                t.colHist.add(c.rawColor);
                if (t.colHist.size() > 5) t.colHist.removeFirst();
                Map<String, Integer> cnt = new HashMap<String, Integer>();
                for (String v : t.colHist) if (v != null) cnt.put(v, cnt.containsKey(v) ? cnt.get(v) + 1 : 1);
                String bestC = null;
                int bestN = 0;
                for (Map.Entry<String, Integer> e : cnt.entrySet()) if (e.getValue() > bestN) { bestN = e.getValue(); bestC = e.getKey(); }
                c.color = (bestC != null && bestN >= 3) ? bestC : null;
            }
        }
        Iterator<Map.Entry<Integer, Track>> it = tracks.entrySet().iterator();
        while (it.hasNext()) {
            Map.Entry<Integer, Track> e = it.next();
            if (seen.contains(e.getKey())) continue;
            Track t = e.getValue();
            t.hist.add(0);
            if (t.hist.size() > 5) t.hist.removeFirst();
            if (now - t.lastSeen > 3000) it.remove();
        }
        Iterator<Double> ri = recent.iterator();
        while (ri.hasNext()) if (now - ri.next() >= 10000) ri.remove();

        List<Cand> out = new ArrayList<Cand>();
        for (Cand c : cands) {
            Track t = tracks.get(c.key);
            if (t == null) continue;
            int sum = 0;
            for (int v : t.hist) sum += v;
            if (sum < c.hits) continue;
            if (c.colorable && c.color == null && t.colHist.size() < 5) continue;
            c.isNear = t.nearOn;
            double since = now - t.lastSaid;
            boolean colorChanged = c.colorable && c.color != null && t.lastColor != null && !t.lastColor.equals(c.color);
            boolean say = false, urgent = false;
            if (!t.said) {
                say = true;
                urgent = c.isNear;
            } else if (c.isNear && !t.lastSaidNear && since >= 1500) {
                say = true;
                urgent = true;
            } else if (c.isNear) {
                boolean grew = c.near >= t.lastSaidNearness * 1.25;
                double nearRepeat = Math.max(6000, repeatMs * 1.5);
                if (since >= nearRepeat || (grew && since >= 3000)) {
                    say = true;
                    urgent = true;
                }
            } else if (since >= repeatMs * 3) {
                say = true;
            }
            if (colorChanged && since >= 1500) {
                say = true;
                urgent = true;
            }
            if (!say) continue;
            double gap = urgent ? urgentGapMs : gapMs;
            if (now - lastAnyAt < gap) continue;
            if (recent.size() >= 3 && !(urgent && !t.said)) continue;
            c.urgent = urgent;
            c.repeat = t.said;
            out.add(c);
        }
        out.sort((a, b) -> {
            int u = Boolean.compare(b.urgent, a.urgent);
            return u != 0 ? u : Double.compare(b.prio, a.prio);
        });
        return out;
    }

    void markSaid(Cand c, double now) {
        Track t = tracks.get(c.key);
        if (t == null) return;
        t.said = true;
        t.lastSaid = now;
        t.lastSaidNear = c.isNear;
        t.lastSaidNearness = c.near;
        if (c.colorable) t.lastColor = c.color;
        lastAnyAt = now;
        if (recent.isEmpty() || recent.get(recent.size() - 1) != now) recent.add(now);
    }
}
