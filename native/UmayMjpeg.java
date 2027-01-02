package com.umay.gozluk;

import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.EOFException;
import java.io.IOException;
import java.io.InputStream;
import java.net.Socket;

/** ESP32 CameraWebServer'ın MJPEG yayınını (/stream, HTTP "chunked") okur ve tek tek JPEG karelerine ayırır. */
final class UmayMjpeg {

    interface Sink { void onJpeg(byte[] jpeg); }

    private static final int MAX_JPEG = 4 * 1024 * 1024;

    /** Bağlı soket üzerinden yayını başlatır; bağlantı kopana kadar dönmez, koptuğunda IOException atar. */
    static void read(Socket s, String host, String path, int firstTimeoutMs, int frameTimeoutMs, Sink sink) throws IOException {
        s.setSoTimeout(firstTimeoutMs);
        s.setTcpNoDelay(true);
        s.getOutputStream().write(("GET " + path + " HTTP/1.1\r\nHost: " + host + "\r\nConnection: close\r\n\r\n").getBytes("US-ASCII"));
        s.getOutputStream().flush();
        InputStream in = new BufferedInputStream(s.getInputStream(), 32768);
        String status = line(in);
        if (!status.startsWith("HTTP/1.") || !status.contains(" 200")) throw new IOException("beklenmeyen cevap: " + status);
        boolean chunked = false;
        for (String h = line(in); !h.isEmpty(); h = line(in)) {
            String l = h.toLowerCase(java.util.Locale.ROOT);
            if (l.startsWith("transfer-encoding:") && l.contains("chunked")) chunked = true;
        }
        if (chunked) in = new Chunked(in);
        while (true) {
            int len = -1;
            // Parça başlığı: sınır satırı, Content-Type, Content-Length, ..., boş satır
            while (true) {
                String h = line(in);
                if (h.isEmpty()) { if (len >= 0) break; else continue; }
                if (h.toLowerCase(java.util.Locale.ROOT).startsWith("content-length:")) {
                    try { len = Integer.parseInt(h.substring(15).trim()); }
                    catch (NumberFormatException e) { throw new IOException("bozuk kare boyu"); }
                }
            }
            if (len <= 0 || len > MAX_JPEG) throw new IOException("geçersiz kare boyu: " + len);
            byte[] j = new byte[len];
            for (int o = 0; o < len; ) {
                int k = in.read(j, o, len - o);
                if (k < 0) throw new EOFException("yayın kesildi");
                o += k;
            }
            s.setSoTimeout(frameTimeoutMs);
            if (len > 3 && (j[0] & 0xff) == 0xff && (j[1] & 0xff) == 0xd8) sink.onJpeg(j);
        }
    }

    private static String line(InputStream in) throws IOException {
        ByteArrayOutputStream b = new ByteArrayOutputStream(64);
        while (true) {
            int c = in.read();
            if (c < 0) throw new EOFException("yayın kesildi");
            if (c == '\n') break;
            if (c != '\r') b.write(c);
            if (b.size() > 4096) throw new IOException("satır çok uzun");
        }
        return b.toString("US-ASCII");
    }

    /** HTTP "Transfer-Encoding: chunked" çözücü. */
    private static final class Chunked extends InputStream {
        private final InputStream in;
        private int left = 0;
        private boolean first = true, end = false;

        Chunked(InputStream in) { this.in = in; }

        private boolean next() throws IOException {
            if (end) return false;
            if (left > 0) return true;
            if (!first) line(in);                     // önceki parçanın sonundaki CRLF
            first = false;
            String h = line(in);
            int sc = h.indexOf(';');
            try { left = Integer.parseInt((sc >= 0 ? h.substring(0, sc) : h).trim(), 16); }
            catch (NumberFormatException e) { throw new IOException("bozuk yayın"); }
            if (left < 0) throw new IOException("bozuk yayın");
            if (left == 0) end = true;
            return !end;
        }

        @Override public int read() throws IOException {
            if (!next()) return -1;
            int c = in.read();
            if (c >= 0) left--;
            return c;
        }

        @Override public int read(byte[] b, int off, int len) throws IOException {
            if (len == 0) return 0;
            if (!next()) return -1;
            int k = in.read(b, off, Math.min(len, left));
            if (k > 0) left -= k;
            return k;
        }
    }

    private UmayMjpeg() { }
}
