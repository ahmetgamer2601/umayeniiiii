package com.umay.gozluk;

import android.content.Context;
import android.content.Intent;
import android.net.Uri;

/** UMAY: WhatsApp'ta sohbeti açıp mesajı gönderir (erişilebilirlik servisi gerekir). Engelleyici: arka plan iş parçacığında çağrılmalı. */
class UmayWa {
    static String pkg(Context c) {
        String[] pk = { "com.whatsapp", "com.whatsapp.w4b" };
        for (String p : pk) { try { c.getPackageManager().getPackageInfo(p, 0); return p; } catch (Exception e) { } }
        return null;
    }

    /** wa.me ülke kodu ister: "0532…" ve "532…" Türkiye numarası sayılır. */
    static String intl(String number) {
        String n = number == null ? "" : number.replaceAll("[^0-9]", "");
        if (n.startsWith("00")) return n.substring(2);
        if (n.length() == 11 && n.startsWith("0")) return "90" + n.substring(1);
        if (n.length() == 10 && n.startsWith("5")) return "90" + n;
        return n;
    }

    /** true: Gönder'e basıldı. Sonra önceki uygulamaya dönmek için bir kez geri basar. */
    static boolean send(Context c, String number, String text) {
        String num = intl(number);
        if (num.isEmpty() || UmayAccessService.inst == null) return false;
        String p = pkg(c);
        if (p == null) return false;
        try {
            Intent i = new Intent(Intent.ACTION_VIEW, Uri.parse("https://wa.me/" + num + "?text=" + Uri.encode(text)));
            i.setPackage(p);
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            c.startActivity(i);
        } catch (Exception e) { return false; }
        boolean ok = false;
        for (int k = 0; k < 14 && !ok; k++) {
            try { Thread.sleep(k == 0 ? 2500 : 700); } catch (InterruptedException e) { }
            UmayAccessService s = UmayAccessService.inst;
            if (s != null) ok = s.pressSend();
        }
        if (ok) {
            try { Thread.sleep(900); } catch (InterruptedException e) { }
            UmayAccessService s = UmayAccessService.inst;
            if (s != null) s.global("back");
        }
        return ok;
    }
}
