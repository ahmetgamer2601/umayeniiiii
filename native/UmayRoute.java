package com.umay.gozluk;

import android.content.Context;
import android.location.Address;
import android.location.Geocoder;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.Callable;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;

/** Yer arama ve yürüyüş rotası (OpenStreetMap verisi; anahtar gerekmez). Arka plan iş parçacığında çağrılmalı. */
final class UmayRoute {
    static final class Place { String name = "", addr = ""; double lat, lon, dist, match; }

    /** Bağlantıyı hangi ağdan açacağımızı Android tarafı belirler (testte doğrudan açılır). */
    interface Opener { HttpURLConnection open(URL u) throws java.io.IOException; }
    static volatile Opener opener = new Opener() { @Override public HttpURLConnection open(URL u) throws java.io.IOException { return (HttpURLConnection) u.openConnection(); } };

    private static final int MAX = 3 * 1024 * 1024;

    static String http(String url, String post, int ms) throws Exception {
        if (!url.startsWith("https://")) throw new Exception("yalnızca https");
        HttpURLConnection c = opener.open(new URL(url));
        try {
            c.setConnectTimeout(Math.min(ms, 5000));
            c.setReadTimeout(ms);
            c.setRequestProperty("User-Agent", "UMAY-Android/2.0");
            c.setRequestProperty("Accept", "application/json");
            c.setRequestProperty("Accept-Language", "tr");
            if (post != null) {
                c.setRequestMethod("POST");
                c.setDoOutput(true);
                c.setRequestProperty("Content-Type", "application/x-www-form-urlencoded");
                OutputStream o = c.getOutputStream();
                try { o.write(post.getBytes("UTF-8")); } finally { o.close(); }
            }
            int code = c.getResponseCode();
            if (code != 200) throw new Exception("HTTP " + code);
            InputStream in = c.getInputStream();
            ByteArrayOutputStream bo = new ByteArrayOutputStream();
            byte[] b = new byte[16384];
            int n;
            while ((n = in.read(b)) > 0) { bo.write(b, 0, n); if (bo.size() > MAX) throw new Exception("cevap çok büyük"); }
            return bo.toString("UTF-8");
        } finally { c.disconnect(); }
    }
    private static String enc(String s) throws Exception { return URLEncoder.encode(s, "UTF-8"); }

    static String norm(String s) {
        return s == null ? "" : s.toLowerCase(new Locale("tr", "TR")).replace('ı', 'i').replace('ş', 's').replace('ğ', 'g').replace('ü', 'u').replace('ö', 'o').replace('ç', 'c').replace('â', 'a').replaceAll("[^a-z0-9]+", " ").trim();
    }
    /** Aranan kelimelerin kaçı sonuçta geçiyor (0..1). */
    static double match(String q, String text) {
        String[] w = norm(q).split(" "), h = norm(text).split(" ");
        int n = 0, ok = 0;
        for (String a : w) {
            if (a.length() < 2) continue;
            n++;
            for (String b : h) if (b.startsWith(a) || (b.length() >= 4 && a.startsWith(b))) { ok++; break; }
        }
        return n == 0 ? 0 : (double) ok / n;
    }

    static List<Place> parsePhoton(String json) throws Exception {
        List<Place> out = new ArrayList<Place>();
        JSONArray f = new JSONObject(json).getJSONArray("features");
        for (int i = 0; i < f.length(); i++) {
            JSONObject o = f.getJSONObject(i), p = o.getJSONObject("properties");
            JSONArray c = o.getJSONObject("geometry").getJSONArray("coordinates");
            Place x = new Place();
            x.lon = c.getDouble(0); x.lat = c.getDouble(1);
            String st = p.optString("street", ""), no = p.optString("housenumber", "");
            x.name = p.optString("name", (st + " " + no).trim());
            x.addr = join(st.equals(x.name) ? "" : st, p.optString("district", ""), p.optString("city", p.optString("county", "")));
            if (!x.name.isEmpty()) out.add(x);
        }
        return out;
    }
    static List<Place> parseNominatim(String json) throws Exception {
        List<Place> out = new ArrayList<Place>();
        JSONArray f = new JSONArray(json);
        for (int i = 0; i < f.length(); i++) {
            JSONObject o = f.getJSONObject(i);
            Place x = new Place();
            x.lat = Double.parseDouble(o.getString("lat")); x.lon = Double.parseDouble(o.getString("lon"));
            String[] d = o.optString("display_name", "").split(", ");
            x.name = o.optString("name", ""); if (x.name.isEmpty()) x.name = d[0];
            x.addr = join(d.length > 1 ? d[1] : "", d.length > 2 ? d[2] : "", "");
            out.add(x);
        }
        return out;
    }
    static List<Place> parseOverpass(String json, String fallbackName) throws Exception {
        List<Place> out = new ArrayList<Place>();
        JSONArray f = new JSONObject(json).getJSONArray("elements");
        for (int i = 0; i < f.length(); i++) {
            JSONObject o = f.getJSONObject(i), g = o.has("center") ? o.getJSONObject("center") : o, t = o.optJSONObject("tags");
            if (!g.has("lat")) continue;
            Place x = new Place();
            x.lat = g.getDouble("lat"); x.lon = g.getDouble("lon"); x.match = 1;
            x.name = t == null ? fallbackName : t.optString("name", t.optString("brand", fallbackName));
            x.addr = t == null ? "" : join(t.optString("addr:street", ""), "", "");
            out.add(x);
        }
        return out;
    }
    private static String join(String a, String b, String c) {
        StringBuilder s = new StringBuilder();
        for (String x : new String[] { a, b, c }) if (x != null && !x.isEmpty() && s.indexOf(x) < 0) { if (s.length() > 0) s.append(", "); s.append(x); }
        return s.toString();
    }

    /** İyi eşleşen ve yakın olan önce; aynı yerin kopyaları atılır. */
    static List<Place> rank(List<Place> in, String q, double lat, double lon, int max) {
        for (Place p : in) {
            p.dist = UmayNav.dist(lat, lon, p.lat, p.lon);
            if (p.match < 1) p.match = match(q, p.name + " " + p.addr);
        }
        Collections.sort(in, (a, b) -> Double.compare(score(b), score(a)));
        List<Place> out = new ArrayList<Place>();
        for (Place p : in) {
            if (p.match < 0.5) continue;
            boolean dup = false;
            for (Place o : out) if (UmayNav.dist(o.lat, o.lon, p.lat, p.lon) < 60 || (norm(o.name).equals(norm(p.name)) && Math.abs(o.dist - p.dist) < 150)) { dup = true; break; }
            if (!dup) out.add(p);
            if (out.size() >= max) break;
        }
        return out;
    }
    private static double score(Place p) { return p.match * 4 - Math.log10(Math.max(50, p.dist)); }

    /** tag: "amenity=pharmacy" gibi OSM etiketi (kategori araması) ya da boş (isimle arama). */
    static List<Place> find(final Context ctx, final String q, String tag, final double lat, final double lon) throws Exception {
        List<Place> all = new ArrayList<Place>();
        Exception err = null;
        if (tag != null && tag.matches("[a-z_]+=[a-z_]+")) {
            String[] kv = tag.split("=");
            String ql = String.format(Locale.US, "[out:json][timeout:8];nwr[\"%s\"=\"%s\"](around:3000,%.6f,%.6f);out center tags 80;", kv[0], kv[1], lat, lon);
            for (String h : new String[] { "https://overpass-api.de/api/interpreter", "https://overpass.kumi.systems/api/interpreter" }) {
                try { all = parseOverpass(http(h, "data=" + enc(ql), 8000), q); break; } catch (Exception e) { err = e; }
            }
            if (!all.isEmpty()) return rank(all, q, lat, lon, 4);
        }
        ExecutorService ex = Executors.newFixedThreadPool(2);
        try {
            Future<List<Place>> ph = ex.submit(new Callable<List<Place>>() {
                @Override public List<Place> call() throws Exception {
                    return parsePhoton(http(String.format(Locale.US, "https://photon.komoot.io/api/?limit=10&lat=%.5f&lon=%.5f&q=", lat, lon) + enc(q), null, 6000));
                }
            });
            Future<List<Place>> gc = ex.submit(new Callable<List<Place>>() {
                @Override public List<Place> call() throws Exception { return geocoder(ctx, q, lat, lon); }
            });
            try { all.addAll(ph.get(7, TimeUnit.SECONDS)); } catch (Exception e) { err = e; }
            try { all.addAll(gc.get(3, TimeUnit.SECONDS)); } catch (Exception e) { }
        } finally { ex.shutdownNow(); }
        List<Place> best = rank(all, q, lat, lon, 4);
        if (best.isEmpty()) {
            try {
                best = rank(parseNominatim(http(String.format(Locale.US, "https://nominatim.openstreetmap.org/search?format=jsonv2&limit=8&accept-language=tr&viewbox=%.4f,%.4f,%.4f,%.4f&q=",
                    lon - 0.3, lat + 0.3, lon + 0.3, lat - 0.3) + enc(q), null, 6000)), q, lat, lon, 4);
                err = null;
            } catch (Exception e) { err = e; }
        }
        if (best.isEmpty() && err != null && all.isEmpty()) throw err;
        return best;
    }

    @SuppressWarnings("deprecation")
    private static List<Place> geocoder(Context ctx, String q, double lat, double lon) throws Exception {
        List<Place> out = new ArrayList<Place>();
        if (!Geocoder.isPresent()) return out;
        List<Address> l = new Geocoder(ctx, new Locale("tr", "TR")).getFromLocationName(q, 5, lat - 0.4, lon - 0.4, lat + 0.4, lon + 0.4);
        if (l != null) for (Address a : l) {
            Place p = new Place();
            p.lat = a.getLatitude(); p.lon = a.getLongitude();
            String line = a.getMaxAddressLineIndex() >= 0 ? a.getAddressLine(0) : "";
            p.name = a.getFeatureName() != null && a.getFeatureName().length() > 3 ? a.getFeatureName() : line.split(",")[0];
            p.addr = join(a.getThoroughfare(), a.getSubLocality(), a.getSubAdminArea());
            p.match = match(q, line + " " + p.name);
            out.add(p);
        }
        return out;
    }

    static UmayNav.Route walk(double la1, double lo1, double la2, double lo2) throws Exception {
        String url = String.format(Locale.US, "https://routing.openstreetmap.de/routed-foot/route/v1/foot/%.6f,%.6f;%.6f,%.6f?overview=false&steps=true&geometries=geojson", lo1, la1, lo2, la2);
        try { return UmayNav.parse(http(url, null, 9000)); }
        catch (java.io.IOException e) { return UmayNav.parse(http(url, null, 9000)); }       // bir kez daha dene
    }
}
