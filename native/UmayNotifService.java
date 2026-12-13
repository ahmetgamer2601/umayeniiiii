package com.umay.gozluk;

import android.app.Notification;
import android.os.Bundle;
import android.service.notification.NotificationListenerService;
import android.service.notification.StatusBarNotification;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

/** UMAY: gelen mesaj bildirimlerini (WhatsApp, SMS, Telegram vb.) saklar; "yeni mesajım var mı" için. */
public class UmayNotifService extends NotificationListenerService {
    static final class Item { String pkg, title, text; long at; }
    static final List<Item> LAST = new ArrayList<Item>();
    static volatile boolean connected = false;
    private static final Set<String> PK = new HashSet<String>(Arrays.asList(
        "com.whatsapp", "com.whatsapp.w4b", "org.telegram.messenger", "com.google.android.apps.messaging",
        "com.samsung.android.messaging", "com.android.mms", "com.facebook.orca", "com.instagram.android"));

    @Override public void onListenerConnected() { connected = true; }
    @Override public void onListenerDisconnected() { connected = false; }

    @Override
    public void onNotificationPosted(StatusBarNotification sbn) {
        try {
            Notification n = sbn.getNotification();
            if ((n.flags & Notification.FLAG_GROUP_SUMMARY) != 0) return;
            boolean msg = PK.contains(sbn.getPackageName()) || Notification.CATEGORY_MESSAGE.equals(n.category);
            if (!msg) return;
            Bundle e = n.extras;
            CharSequence t = e.getCharSequence(Notification.EXTRA_TITLE);
            CharSequence x = e.getCharSequence(Notification.EXTRA_BIG_TEXT);
            if (x == null) x = e.getCharSequence(Notification.EXTRA_TEXT);
            if (t == null || x == null) return;
            String ts = t.toString(), xs = x.toString();
            if (xs.matches("(?i).*\\d+ (yeni )?(mesaj|messages?).*") && xs.length() < 30) return;   // "3 yeni mesaj" özetleri
            synchronized (LAST) {
                for (Item i : LAST) if (i.title.equals(ts) && i.text.equals(xs)) return;
                Item it = new Item();
                it.pkg = sbn.getPackageName(); it.title = ts; it.text = xs; it.at = System.currentTimeMillis();
                LAST.add(0, it);
                while (LAST.size() > 15) LAST.remove(LAST.size() - 1);
            }
        } catch (Throwable ex) { }
    }
}
