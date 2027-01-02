package com.umay.gozluk;

import android.content.Context;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.NetworkRequest;

import java.io.IOException;
import java.net.HttpURLConnection;
import java.net.URL;

/** Gözlük (ESP32) Wi-Fi'ında internet yoktur. İnternet gereken istekleri o sırada mobil veriden gönderir. */
final class UmayNet {
    private static final Object L = new Object();
    private static ConnectivityManager.NetworkCallback cb;
    private static Network cell;

    private static ConnectivityManager cm(Context c) {
        return (ConnectivityManager) c.getApplicationContext().getSystemService(Context.CONNECTIVITY_SERVICE);
    }

    /** Mobil veriyi hazırda tutar; gözlük kamerası açılırken çağrılır. */
    static void warm(Context c) {
        synchronized (L) {
            if (cb != null) return;
            ConnectivityManager.NetworkCallback k = new ConnectivityManager.NetworkCallback() {
                @Override public void onAvailable(Network n) { synchronized (L) { cell = n; L.notifyAll(); } }
                @Override public void onLost(Network n) { synchronized (L) { if (n.equals(cell)) cell = null; } }
            };
            cm(c).requestNetwork(new NetworkRequest.Builder()
                .addTransportType(NetworkCapabilities.TRANSPORT_CELLULAR)
                .addCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET).build(), k);
            cb = k;
        }
    }

    static void release(Context c) {
        synchronized (L) {
            if (cb != null) try { cm(c).unregisterNetworkCallback(cb); } catch (Exception e) { }
            cb = null;
            cell = null;
        }
    }

    /** İnterneti doğrulanmış ağ üzerinden bağlantı açar; yoksa mobil veriyi en çok 5 sn bekler. */
    static HttpURLConnection open(Context c, URL url) throws IOException {
        ConnectivityManager m = cm(c);
        Network a = m.getActiveNetwork();
        NetworkCapabilities nc = a == null ? null : m.getNetworkCapabilities(a);
        if (nc != null && nc.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED)) return (HttpURLConnection) a.openConnection(url);
        warm(c);
        Network n;
        synchronized (L) {
            long end = System.currentTimeMillis() + 5000, left;
            while (cell == null && (left = end - System.currentTimeMillis()) > 0) {
                try { L.wait(left); } catch (InterruptedException e) { break; }
            }
            n = cell;
        }
        if (n == null) throw new IOException("internet yok");
        return (HttpURLConnection) n.openConnection(url);
    }

    private UmayNet() { }
}
