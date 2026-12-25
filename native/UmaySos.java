package com.umay.gozluk;

import android.Manifest;
import android.content.Context;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.location.Address;
import android.location.Geocoder;
import android.location.Location;
import android.location.LocationManager;
import android.telephony.SmsManager;

import androidx.core.content.ContextCompat;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

/** UMAY: konum bulma ve acil durum mesajı (servis ve eklenti ortak kullanır). */
class UmaySos {
    static final String PREF = "umay";

    static boolean hasLoc(Context c) {
        return ContextCompat.checkSelfPermission(c, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED
            || ContextCompat.checkSelfPermission(c, Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED;
    }

    static void setContact(Context c, String name, String number) {
        c.getSharedPreferences(PREF, Context.MODE_PRIVATE).edit().putString("sos_name", name).putString("sos_number", number).apply();
    }
    static String contactName(Context c) { return c.getSharedPreferences(PREF, Context.MODE_PRIVATE).getString("sos_name", ""); }
    static String contactNumber(Context c) { return c.getSharedPreferences(PREF, Context.MODE_PRIVATE).getString("sos_number", ""); }

    /** En taze bilinen konum (GPS, ağ, pasif). Yoksa null. */
    static Location best(Context c) {
        if (!hasLoc(c)) return null;
        Location b = null;
        try {
            LocationManager lm = (LocationManager) c.getSystemService(Context.LOCATION_SERVICE);
            for (String p : lm.getProviders(true)) {
                Location l = lm.getLastKnownLocation(p);
                if (l == null) continue;
                if (b == null || l.getTime() > b.getTime() + 60000 || (Math.abs(l.getTime() - b.getTime()) <= 60000 && l.getAccuracy() < b.getAccuracy())) b = l;
            }
        } catch (SecurityException e) { } catch (Exception e) { }
        return b;
    }

    /** Taze konum için kısa süre bekler (en çok ms). */
    static Location fresh(Context c, int ms) { return fresh(c, ms, 120000); }

    /** maxAge: bundan yeni bir konum zaten varsa beklemeden onu döner. */
    static Location fresh(final Context c, int ms, long maxAge) {
        Location b = best(c);
        if (b != null && System.currentTimeMillis() - b.getTime() < maxAge && b.getAccuracy() < 50) return b;
        if (!hasLoc(c)) return b;
        final Location[] got = new Location[1];
        try {
            final LocationManager lm = (LocationManager) c.getSystemService(Context.LOCATION_SERVICE);
            final Object lock = new Object();
            android.location.LocationListener ll = new android.location.LocationListener() {
                @Override public void onLocationChanged(Location l) { synchronized (lock) { got[0] = l; lock.notifyAll(); } }
                @Override public void onStatusChanged(String s, int i, android.os.Bundle b) { }
                @Override public void onProviderEnabled(String s) { }
                @Override public void onProviderDisabled(String s) { }
            };
            for (String prov : new String[] { LocationManager.GPS_PROVIDER, LocationManager.NETWORK_PROVIDER })   // hangisi önce gelirse
                if (lm.getAllProviders().contains(prov)) lm.requestLocationUpdates(prov, 0, 0, ll, android.os.Looper.getMainLooper());
            synchronized (lock) { if (got[0] == null) lock.wait(ms); }
            lm.removeUpdates(ll);
        } catch (Throwable e) { }
        return got[0] != null ? got[0] : b;
    }

    /** Rota başlangıcı için: 5 dakikadan eski konum yanlış yere yönlendirir, kabul edilmez. */
    static Location forNav(Context c, long maxAge) {
        Location l = fresh(c, 9000, maxAge);
        return l == null || System.currentTimeMillis() - l.getTime() > 300000 ? null : l;
    }

    /** "Mahalle, sokak, ilçe" biçiminde adres (internet gerekir); bulunamazsa boş. */
    static String address(Context c, Location l) {
        if (l == null) return "";
        try {
            Geocoder g = new Geocoder(c, new Locale("tr", "TR"));
            @SuppressWarnings("deprecation")
            List<Address> a = g.getFromLocation(l.getLatitude(), l.getLongitude(), 1);
            if (a == null || a.isEmpty()) return "";
            Address x = a.get(0);
            StringBuilder sb = new StringBuilder();
            String[] parts = { x.getThoroughfare(), x.getSubThoroughfare(), x.getSubLocality(), x.getSubAdminArea() != null ? x.getSubAdminArea() : x.getLocality(), x.getAdminArea() };
            for (String p : parts) { if (p != null && !p.isEmpty() && sb.indexOf(p) < 0) { if (sb.length() > 0) sb.append(", "); sb.append(p); } }
            return sb.toString();
        } catch (Throwable e) { return ""; }
    }

    /** 0: gönderildi, 1: kişi ayarlı değil, 2: gönderilemedi. Konum varsa mesaja eklenir. */
    static int send(Context c) { return send(c, "UMAY ACİL DURUM: Yardıma ihtiyacım var."); }

    static int batteryPct(Context c) {
        try {
            android.content.Intent b = c.registerReceiver(null, new android.content.IntentFilter(android.content.Intent.ACTION_BATTERY_CHANGED));
            int lv = b.getIntExtra(android.os.BatteryManager.EXTRA_LEVEL, -1), sc = b.getIntExtra(android.os.BatteryManager.EXTRA_SCALE, 100);
            return sc > 0 ? lv * 100 / sc : lv;
        } catch (Throwable e) { return -1; }
    }

    /** Konum paylaşım metni (bağlantı, adres, pil). */
    static String shareText(Context c) {
        Location l = fresh(c, 6000);
        String text = "UMAY konum paylaşımı:";
        if (l != null) {
            text += " https://maps.google.com/?q=" + String.format(Locale.US, "%.6f,%.6f", l.getLatitude(), l.getLongitude());
            String ad = address(c, l);
            if (!ad.isEmpty()) text += " (" + ad + ")";
        } else text += " konum alınamadı.";
        int pc = batteryPct(c);
        if (pc >= 0) text += " Pil %" + pc + ".";
        return text;
    }

    /** Konum paylaşımı SMS'i (belirli numaraya, tek seferlik). 0: gitti. */
    static int sendShare(Context c, String num) {
        String text = shareText(c);
        try {
            SmsManager sm = SmsManager.getDefault();
            sm.sendMultipartTextMessage(num, null, sm.divideMessage(text), null, null);
            return 0;
        } catch (Throwable e) { return 2; }
    }

    static int send(Context c, String lead) {
        String num = contactNumber(c);
        if (num == null || num.isEmpty()) return 1;
        Location l = fresh(c, 6000);
        String text = lead;
        if (l != null) {
            text += " Konumum: https://maps.google.com/?q=" + String.format(Locale.US, "%.6f,%.6f", l.getLatitude(), l.getLongitude());
            String ad = address(c, l);
            if (!ad.isEmpty()) text += " (" + ad + ")";
        } else text += " Konum alınamadı.";
        try {
            SmsManager sm = SmsManager.getDefault();
            ArrayList<String> parts = sm.divideMessage(text);
            sm.sendMultipartTextMessage(num, null, parts, null, null);
            return 0;
        } catch (Throwable e) { return 2; }
    }
}
