package com.umay.gozluk;

import android.accessibilityservice.AccessibilityService;
import android.os.Bundle;
import android.view.accessibility.AccessibilityEvent;
import android.view.accessibility.AccessibilityNodeInfo;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

/** UMAY: başka uygulamaların ekranını okuyup dokunma/yazma/kaydırma yapar (erişilebilirlik servisi). */
public class UmayAccessService extends AccessibilityService {
    public static volatile UmayAccessService inst;

    @Override protected void onServiceConnected() { inst = this; }
    @Override public void onAccessibilityEvent(AccessibilityEvent e) { }
    @Override public void onInterrupt() { }

    private long lastVolUp = 0;
    /** Ses artırma tuşuna 0,5 sn içinde iki kez basınca UMAY dinlemeye başlar (ayrıca sesle kapatılabilir). */
    @Override
    protected boolean onKeyEvent(android.view.KeyEvent e) {
        try {
            if (e.getKeyCode() != android.view.KeyEvent.KEYCODE_VOLUME_UP) return false;
            if (!getSharedPreferences("umay", MODE_PRIVATE).getBoolean("volkey", true)) return false;
            if (e.getAction() != android.view.KeyEvent.ACTION_DOWN || e.getRepeatCount() > 0) return false;
            long t = System.currentTimeMillis();
            if (t - lastVolUp < 500) {
                lastVolUp = 0;
                android.content.Intent i = getPackageManager().getLaunchIntentForPackage(getPackageName());
                i.putExtra("talk", true);
                i.addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK | android.content.Intent.FLAG_ACTIVITY_SINGLE_TOP | android.content.Intent.FLAG_ACTIVITY_CLEAR_TOP);
                startActivity(i);
                return true;
            }
            lastVolUp = t;
        } catch (Throwable x) { }
        return false;
    }
    @Override public boolean onUnbind(android.content.Intent i) { inst = null; return super.onUnbind(i); }
    @Override public void onDestroy() { inst = null; super.onDestroy(); }

    private static String low(CharSequence s) { return s == null ? "" : s.toString().toLowerCase(new Locale("tr", "TR")); }

    private void collect(AccessibilityNodeInfo n, List<AccessibilityNodeInfo> out, int depth) {
        if (n == null || depth > 40) return;
        out.add(n);
        for (int i = 0; i < n.getChildCount(); i++) collect(n.getChild(i), out, depth + 1);
    }

    private List<AccessibilityNodeInfo> all() {
        List<AccessibilityNodeInfo> out = new ArrayList<AccessibilityNodeInfo>();
        collect(getRootInActiveWindow(), out, 0);
        return out;
    }

    /** Ekrandaki okunabilir yazılar (en fazla max adet). */
    public String readScreen(int max) {
        StringBuilder sb = new StringBuilder();
        int c = 0;
        for (AccessibilityNodeInfo n : all()) {
            if (n.isPassword()) continue;
            String t = n.getText() != null ? n.getText().toString() : (n.getContentDescription() != null ? n.getContentDescription().toString() : "");
            t = t.trim();
            if (t.isEmpty()) continue;
            if (sb.length() > 0) sb.append(". ");
            sb.append(t);
            if (++c >= max) break;
        }
        return sb.toString();
    }

    /** Ajan için ekran dökümü: her satır "[tür] yazı". */
    public String dump(int max) {
        StringBuilder sb = new StringBuilder();
        int c = 0;
        java.util.HashSet<String> seen = new java.util.HashSet<String>();
        for (AccessibilityNodeInfo n : all()) {
            if (n.isPassword()) { sb.append("[şifre alanı]\n"); continue; }
            String t = n.getText() != null ? n.getText().toString() : (n.getContentDescription() != null ? n.getContentDescription().toString() : "");
            t = t.trim().replace("\n", " ");
            if (t.length() > 80) t = t.substring(0, 80);
            String kind = n.isEditable() ? "alan" : (n.isClickable() ? "düğme" : "yazı");
            if (t.isEmpty()) { if (n.isEditable()) t = n.getHintText() != null ? n.getHintText().toString() : "boş alan"; else continue; }
            String line = "[" + kind + "] " + t;
            if (!seen.add(line)) continue;
            sb.append(line).append("\n");
            if (++c >= max) break;
        }
        return sb.toString();
    }

    private boolean clickNode(AccessibilityNodeInfo n) {
        AccessibilityNodeInfo x = n;
        for (int k = 0; x != null && k < 6; k++) {
            if (x.isClickable() && x.isEnabled()) return x.performAction(AccessibilityNodeInfo.ACTION_CLICK);
            x = x.getParent();
        }
        return false;
    }

    /** Yazısı ya da açıklaması text'i içeren ilk öğeye dokunur (tam eşleşme önce). */
    public boolean clickText(String text) {
        String q = low(text);
        if (q.isEmpty()) return false;
        List<AccessibilityNodeInfo> l = all();
        for (AccessibilityNodeInfo n : l) {
            if (low(n.getText()).equals(q) || low(n.getContentDescription()).equals(q)) { if (clickNode(n)) return true; }
        }
        for (AccessibilityNodeInfo n : l) {
            if (low(n.getText()).contains(q) || low(n.getContentDescription()).contains(q)) { if (clickNode(n)) return true; }
        }
        return false;
    }

    public boolean clickAny(String[] texts) {
        for (String t : texts) if (clickText(t)) return true;
        return false;
    }

    /** Odaktaki (yoksa ilk) yazı alanına yazar. Şifre alanlarına asla yazmaz. */
    public boolean typeText(String text) {
        AccessibilityNodeInfo target = null;
        for (AccessibilityNodeInfo n : all()) {
            if (!n.isEditable() || n.isPassword()) continue;
            if (n.isFocused()) { target = n; break; }
            if (target == null) target = n;
        }
        if (target == null) return false;
        target.performAction(AccessibilityNodeInfo.ACTION_FOCUS);
        Bundle b = new Bundle();
        b.putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, text);
        return target.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, b);
    }

    public boolean scroll(boolean forward) {
        for (AccessibilityNodeInfo n : all()) {
            if (n.isScrollable()) return n.performAction(forward ? AccessibilityNodeInfo.ACTION_SCROLL_FORWARD : AccessibilityNodeInfo.ACTION_SCROLL_BACKWARD);
        }
        return false;
    }

    public boolean global(String what) {
        if ("back".equals(what)) return performGlobalAction(GLOBAL_ACTION_BACK);
        if ("home".equals(what)) return performGlobalAction(GLOBAL_ACTION_HOME);
        if ("recents".equals(what)) return performGlobalAction(GLOBAL_ACTION_RECENTS);
        if ("notifications".equals(what)) return performGlobalAction(GLOBAL_ACTION_NOTIFICATIONS);
        return false;
    }

    /** Klavyedeki arama/enter karşılığı: "Ara", "Search" düğmesine basar. */
    public boolean pressSearch() {
        return clickAny(new String[] { "Ara", "Search", "Arama", "Git", "Go" });
    }

    /** WhatsApp'ta mesaj kutusu açıkken Gönder düğmesine basar. */
    public boolean pressSend() {
        return clickAny(new String[] { "Gönder", "Send" });
    }
}
