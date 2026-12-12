package com.umay.gozluk;

import android.Manifest;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.database.Cursor;
import android.media.AudioManager;
import android.net.Uri;
import android.os.BatteryManager;
import android.os.Build;
import android.os.Bundle;
import android.provider.AlarmClock;
import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;
import android.provider.ContactsContract;
import android.speech.RecognitionListener;
import android.speech.RecognizerIntent;
import android.speech.SpeechRecognizer;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;
import android.telephony.SmsManager;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

/** UMAY: telefonu sesle yönetmek için küçük yerel köprü (rehber, arama, SMS, ses, alarm, uygulama açma, konuşma tanıma). */
@CapacitorPlugin(
    name = "UmayNative",
    permissions = {
        @Permission(alias = "mic", strings = { Manifest.permission.RECORD_AUDIO }),
        @Permission(alias = "contacts", strings = { Manifest.permission.READ_CONTACTS }),
        @Permission(alias = "call", strings = { Manifest.permission.CALL_PHONE }),
        @Permission(alias = "sms", strings = { Manifest.permission.SEND_SMS }),
        @Permission(alias = "camera", strings = { Manifest.permission.CAMERA }),
        @Permission(alias = "loc", strings = { Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION })
    }
)
public class UmayNativePlugin extends Plugin {

    private SpeechRecognizer rec;

    private boolean need(PluginCall call, String alias, String cb) {
        if (getPermissionState(alias) == PermissionState.GRANTED) return false;
        requestPermissionForAlias(alias, call, cb);
        return true;
    }

    /* ---------- konuşma tanıma ---------- */
    @PluginMethod
    public void listen(PluginCall call) {
        if (need(call, "mic", "micCb")) return;
        doListen(call);
    }

    @PermissionCallback
    private void micCb(PluginCall call) {
        if (getPermissionState("mic") == PermissionState.GRANTED) doListen(call);
        else call.reject("Mikrofon izni verilmedi");
    }

    private void finish(PluginCall call, String text, ArrayList<String> alts, String err) {
        try { if (rec != null) { rec.destroy(); rec = null; } } catch (Exception e) { rec = null; }
        if (err != null) { call.reject(err); return; }
        JSObject r = new JSObject();
        r.put("text", text == null ? "" : text);
        JSArray a = new JSArray();
        if (alts != null) for (String s : alts) a.put(s);
        r.put("alternatives", a);
        call.resolve(r);
    }

    private void doListen(final PluginCall call) {
        final Context ctx = getContext();
        final String lang = call.getString("lang", "tr-TR");
        final boolean offline = Boolean.TRUE.equals(call.getBoolean("offline", false));
        final ArrayList<String> bias = new ArrayList<String>();
        JSArray biasArr = call.getArray("bias");
        if (biasArr != null) {
            for (int k = 0; k < biasArr.length() && k < 200; k++) {
                String b = biasArr.optString(k, "");
                if (b != null && !b.isEmpty()) bias.add(b);
            }
        }
        getActivity().runOnUiThread(new Runnable() {
            @Override
            public void run() {
                try {
                    if (!SpeechRecognizer.isRecognitionAvailable(ctx)) {
                        call.reject("Konuşma tanıma servisi yok (Google uygulaması gerekli)");
                        return;
                    }
                    if (rec != null) { try { rec.destroy(); } catch (Exception e) { } rec = null; }
                    rec = SpeechRecognizer.createSpeechRecognizer(ctx);
                    final boolean[] done = { false };
                    rec.setRecognitionListener(new RecognitionListener() {
                        @Override public void onReadyForSpeech(Bundle params) { }
                        @Override public void onBeginningOfSpeech() { }
                        @Override public void onRmsChanged(float rmsdB) { }
                        @Override public void onBufferReceived(byte[] buffer) { }
                        @Override public void onEndOfSpeech() { }
                        @Override public void onPartialResults(Bundle partialResults) { }
                        @Override public void onEvent(int eventType, Bundle params) { }
                        @Override public void onError(int error) {
                            if (done[0]) return;
                            done[0] = true;
                            if (error == SpeechRecognizer.ERROR_NO_MATCH || error == SpeechRecognizer.ERROR_SPEECH_TIMEOUT) finish(call, "", null, null);
                            else finish(call, null, null, "Hata kodu " + error);
                        }
                        @Override public void onResults(Bundle results) {
                            if (done[0]) return;
                            done[0] = true;
                            ArrayList<String> m = results.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION);
                            String t = (m != null && !m.isEmpty()) ? m.get(0) : "";
                            finish(call, t, m, null);
                        }
                    });
                    Intent i = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
                    i.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
                    i.putExtra(RecognizerIntent.EXTRA_LANGUAGE, lang);
                    i.putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 3);
                    i.putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, false);
                    i.putExtra(RecognizerIntent.EXTRA_PREFER_OFFLINE, offline);
                    i.putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_COMPLETE_SILENCE_LENGTH_MILLIS, 900L);
                    i.putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_POSSIBLY_COMPLETE_SILENCE_LENGTH_MILLIS, 900L);
                    // Android 13+: rehberdeki isimleri tanıyıcıya ipucu olarak ver (isim doğruluğunu artırır)
                    if (Build.VERSION.SDK_INT >= 33 && !bias.isEmpty()) i.putStringArrayListExtra("android.speech.extra.BIASING_STRINGS", bias);
                    rec.startListening(i);
                } catch (Exception e) {
                    call.reject("Dinleme başlatılamadı: " + e.getMessage());
                }
            }
        });
    }

    @PluginMethod
    public void stopListen(final PluginCall call) {
        getActivity().runOnUiThread(new Runnable() {
            @Override
            public void run() {
                try { if (rec != null) { rec.cancel(); rec.destroy(); rec = null; } } catch (Exception e) { rec = null; }
                call.resolve();
            }
        });
    }

    /* ---------- rehber ---------- */
    @PluginMethod
    public void contacts(PluginCall call) {
        if (need(call, "contacts", "contactsCb")) return;
        doContacts(call);
    }

    @PermissionCallback
    private void contactsCb(PluginCall call) {
        if (getPermissionState("contacts") == PermissionState.GRANTED) doContacts(call);
        else call.reject("Rehber izni verilmedi");
    }

    private void doContacts(PluginCall call) {
        JSArray arr = new JSArray();
        Cursor c = null;
        try {
            c = getContext().getContentResolver().query(
                ContactsContract.CommonDataKinds.Phone.CONTENT_URI,
                new String[] { ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME, ContactsContract.CommonDataKinds.Phone.NUMBER },
                null, null, null);
            int n = 0;
            while (c != null && c.moveToNext() && n < 4000) {
                JSObject o = new JSObject();
                o.put("name", c.getString(0));
                o.put("number", c.getString(1));
                arr.put(o);
                n++;
            }
        } catch (Exception e) {
            call.reject("Rehber okunamadı: " + e.getMessage());
            return;
        } finally {
            if (c != null) c.close();
        }
        JSObject r = new JSObject();
        r.put("list", arr);
        call.resolve(r);
    }

    /* ---------- arama ---------- */
    @PluginMethod
    public void call(PluginCall call) {
        if (need(call, "call", "callCb")) return;
        doCall(call);
    }

    @PermissionCallback
    private void callCb(PluginCall call) {
        if (getPermissionState("call") == PermissionState.GRANTED) doCall(call);
        else call.reject("Arama izni verilmedi");
    }

    private void doCall(PluginCall call) {
        String number = call.getString("number", "");
        if (number == null || number.isEmpty()) { call.reject("Numara yok"); return; }
        try {
            Intent i = new Intent(Intent.ACTION_CALL, Uri.parse("tel:" + Uri.encode(number)));
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(i);
            call.resolve();
        } catch (Exception e) {
            call.reject("Arama başlatılamadı: " + e.getMessage());
        }
    }

    /* ---------- SMS ---------- */
    @PluginMethod
    public void sms(PluginCall call) {
        if (need(call, "sms", "smsCb")) return;
        doSms(call);
    }

    @PermissionCallback
    private void smsCb(PluginCall call) {
        if (getPermissionState("sms") == PermissionState.GRANTED) doSms(call);
        else call.reject("SMS izni verilmedi");
    }

    private void doSms(PluginCall call) {
        String number = call.getString("number", "");
        String text = call.getString("text", "");
        if (number == null || number.isEmpty() || text == null || text.isEmpty()) { call.reject("Numara ya da metin yok"); return; }
        try {
            SmsManager sm;
            if (Build.VERSION.SDK_INT >= 31) sm = getContext().getSystemService(SmsManager.class);
            else sm = SmsManager.getDefault();
            ArrayList<String> parts = sm.divideMessage(text);
            sm.sendMultipartTextMessage(number, null, parts, null, null);
            call.resolve();
        } catch (Exception e) {
            call.reject("SMS gönderilemedi: " + e.getMessage());
        }
    }

    /* ---------- ses, pil, alarm ---------- */
    @PluginMethod
    public void volume(PluginCall call) {
        try {
            AudioManager am = (AudioManager) getContext().getSystemService(Context.AUDIO_SERVICE);
            int dir = call.getInt("dir", 1);
            int steps = call.getInt("steps", 2);
            for (int k = 0; k < steps; k++) {
                am.adjustStreamVolume(AudioManager.STREAM_MUSIC, dir > 0 ? AudioManager.ADJUST_RAISE : AudioManager.ADJUST_LOWER, k == steps - 1 ? AudioManager.FLAG_SHOW_UI : 0);
            }
            JSObject r = new JSObject();
            r.put("level", am.getStreamVolume(AudioManager.STREAM_MUSIC));
            r.put("max", am.getStreamMaxVolume(AudioManager.STREAM_MUSIC));
            call.resolve(r);
        } catch (Exception e) {
            call.reject("Ses ayarlanamadı: " + e.getMessage());
        }
    }

    @PluginMethod
    public void battery(PluginCall call) {
        try {
            Intent b = getContext().registerReceiver(null, new IntentFilter(Intent.ACTION_BATTERY_CHANGED));
            int level = b.getIntExtra(BatteryManager.EXTRA_LEVEL, -1);
            int scale = b.getIntExtra(BatteryManager.EXTRA_SCALE, 100);
            int status = b.getIntExtra(BatteryManager.EXTRA_STATUS, -1);
            boolean charging = status == BatteryManager.BATTERY_STATUS_CHARGING || status == BatteryManager.BATTERY_STATUS_FULL;
            JSObject r = new JSObject();
            r.put("percent", scale > 0 ? Math.round(level * 100f / scale) : level);
            r.put("charging", charging);
            call.resolve(r);
        } catch (Exception e) {
            call.reject("Pil okunamadı: " + e.getMessage());
        }
    }

    @PluginMethod
    public void alarm(PluginCall call) {
        try {
            Intent i = new Intent(AlarmClock.ACTION_SET_ALARM);
            i.putExtra(AlarmClock.EXTRA_HOUR, call.getInt("hour", 7));
            i.putExtra(AlarmClock.EXTRA_MINUTES, call.getInt("minute", 0));
            i.putExtra(AlarmClock.EXTRA_SKIP_UI, true);
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(i);
            call.resolve();
        } catch (Exception e) {
            call.reject("Alarm kurulamadı: " + e.getMessage());
        }
    }

    /* ---------- uygulama aç ---------- */
    @PluginMethod
    public void apps(PluginCall call) {
        try {
            PackageManager pm = getContext().getPackageManager();
            Intent main = new Intent(Intent.ACTION_MAIN, null);
            main.addCategory(Intent.CATEGORY_LAUNCHER);
            List<ResolveInfo> list = pm.queryIntentActivities(main, 0);
            JSArray arr = new JSArray();
            for (ResolveInfo ri : list) {
                JSObject o = new JSObject();
                o.put("label", ri.loadLabel(pm).toString());
                o.put("pkg", ri.activityInfo.packageName);
                arr.put(o);
            }
            JSObject r = new JSObject();
            r.put("list", arr);
            call.resolve(r);
        } catch (Exception e) {
            call.reject("Uygulamalar okunamadı: " + e.getMessage());
        }
    }

    @PluginMethod
    public void launch(PluginCall call) {
        try {
            String pkg = call.getString("pkg", "");
            Intent i = getContext().getPackageManager().getLaunchIntentForPackage(pkg);
            if (i == null) { call.reject("Uygulama açılamadı"); return; }
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(i);
            call.resolve();
        } catch (Exception e) {
            call.reject("Uygulama açılamadı: " + e.getMessage());
        }
    }

    /* ---------- arka plan algılama servisi (ekran kapalıyken de çalışır) ---------- */
    @PluginMethod
    public void startService(PluginCall call) {
        if (need(call, "camera", "camSvcCb")) return;
        doStartService(call);
    }

    @PermissionCallback
    private void camSvcCb(PluginCall call) {
        if (getPermissionState("camera") == PermissionState.GRANTED) doStartService(call);
        else call.reject("Kamera izni verilmedi");
    }

    private void doStartService(PluginCall call) {
        try {
            if (Build.VERSION.SDK_INT >= 33
                && ContextCompat.checkSelfPermission(getContext(), "android.permission.POST_NOTIFICATIONS") != PackageManager.PERMISSION_GRANTED) {
                ActivityCompat.requestPermissions(getActivity(), new String[] { "android.permission.POST_NOTIFICATIONS" }, 4711);
            }
            Intent i = new Intent(getContext(), UmayService.class);
            i.putExtra("thr", (float) call.getDouble("thr", 0.45).doubleValue());
            i.putExtra("rep", call.getInt("rep", 10));
            i.putExtra("fps", call.getInt("fps", 4));
            i.putExtra("rate", (float) call.getDouble("rate", 1.0).doubleValue());
            i.putExtra("vibrate", Boolean.TRUE.equals(call.getBoolean("vibrate", true)));
            ContextCompat.startForegroundService(getContext(), i);
            call.resolve();
        } catch (Exception e) {
            call.reject("Servis başlatılamadı: " + e.getMessage());
        }
    }

    @PluginMethod
    public void stopService(PluginCall call) {
        try {
            getContext().stopService(new Intent(getContext(), UmayService.class));
            call.resolve();
        } catch (Exception e) {
            call.reject("Servis durdurulamadı: " + e.getMessage());
        }
    }

    @PluginMethod
    public void serviceStatus(PluginCall call) {
        JSObject r = new JSObject();
        r.put("running", UmayService.running);
        r.put("say", UmayService.say);
        r.put("err", UmayService.err);
        r.put("info", UmayService.info);
        r.put("ms", UmayService.ms);
        r.put("fps", UmayService.fps);
        r.put("depth", UmayService.depthInfo);
        call.resolve(r);
    }

    @PluginMethod
    public void setMuted(PluginCall call) {
        boolean m = Boolean.TRUE.equals(call.getBoolean("muted", false));
        UmayService s = UmayService.inst;
        if (s != null) s.onMute(m); else UmayService.muted = m;
        call.resolve();
    }

    /* ---------- yabancı dilde konuşma (çeviri) ve yol tarifi ---------- */
    private TextToSpeech xtts;
    private boolean xttsReady = false;
    private int xseq = 0;
    private final Map<String, PluginCall> xpending = new ConcurrentHashMap<String, PluginCall>();

    @PluginMethod
    public void speak(final PluginCall call) {
        if (xtts == null) {
            xtts = new TextToSpeech(getContext().getApplicationContext(), new TextToSpeech.OnInitListener() {
                @Override
                public void onInit(int status) {
                    xttsReady = status == TextToSpeech.SUCCESS;
                    if (!xttsReady) { call.reject("Android sesi başlatılamadı"); return; }
                    xtts.setOnUtteranceProgressListener(new UtteranceProgressListener() {
                        @Override public void onStart(String id) { }
                        @Override public void onDone(String id) { finishX(id, null); }
                        @Override @SuppressWarnings("deprecation") public void onError(String id) { finishX(id, "Ses çalınamadı"); }
                        @Override public void onStop(String id, boolean interrupted) { finishX(id, null); }
                    });
                    doSpeak(call);
                }
            });
            return;
        }
        if (!xttsReady) { call.reject("Android sesi hazır değil"); return; }
        doSpeak(call);
    }

    private void finishX(String id, String err) {
        PluginCall c = xpending.remove(id);
        if (c == null) return;
        if (err != null) c.reject(err); else c.resolve();
    }

    private void doSpeak(PluginCall call) {
        String text = call.getString("text", "");
        String lang = call.getString("lang", "tr");
        if (text == null || text.isEmpty()) { call.resolve(); return; }
        int r = xtts.setLanguage(Locale.forLanguageTag(lang));
        if (r == TextToSpeech.LANG_MISSING_DATA || r == TextToSpeech.LANG_NOT_SUPPORTED) {
            call.reject("Bu dilde Android sesi yok: " + lang);
            return;
        }
        String id = "x" + (++xseq);
        xpending.put(id, call);
        int rr = xtts.speak(text, TextToSpeech.QUEUE_FLUSH, null, id);
        if (rr != TextToSpeech.SUCCESS) finishX(id, "Ses çalınamadı");
    }

    @PluginMethod
    public void navigate(PluginCall call) {
        String dest = call.getString("dest", "");
        if (dest == null || dest.isEmpty()) { call.reject("Hedef yok"); return; }
        try {
            Intent i = new Intent(Intent.ACTION_VIEW, Uri.parse("google.navigation:q=" + Uri.encode(dest) + "&mode=w"));
            i.setPackage("com.google.android.apps.maps");
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(i);
            call.resolve();
        } catch (Exception e) {
            try {
                Intent i2 = new Intent(Intent.ACTION_VIEW, Uri.parse("geo:0,0?q=" + Uri.encode(dest)));
                i2.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                getContext().startActivity(i2);
                call.resolve();
            } catch (Exception e2) {
                call.reject("Harita açılamadı: " + e2.getMessage());
            }
        }
    }

    /* ---------- başka uygulamaları yönetme (erişilebilirlik) ---------- */
    private static final android.os.Handler H = new android.os.Handler(android.os.Looper.getMainLooper());

    @PluginMethod
    public void accessStatus(PluginCall call) {
        JSObject r = new JSObject();
        r.put("enabled", UmayAccessService.inst != null);
        call.resolve(r);
    }

    @PluginMethod
    public void openAccessSettings(PluginCall call) {
        try {
            Intent i = new Intent(android.provider.Settings.ACTION_ACCESSIBILITY_SETTINGS);
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(i);
            call.resolve();
        } catch (Exception e) { call.reject("Ayarlar açılamadı: " + e.getMessage()); }
    }

    @PluginMethod
    public void openUrl(PluginCall call) {
        String url = call.getString("url", "");
        String pkg = call.getString("pkg", null);
        try {
            Intent i = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
            if (pkg != null && !pkg.isEmpty()) {
                try { getContext().getPackageManager().getPackageInfo(pkg, 0); i.setPackage(pkg); } catch (Exception e) { }
            }
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(i);
            call.resolve();
        } catch (Exception e) { call.reject("Açılamadı: " + e.getMessage()); }
    }

    /** UMAY'ı arka plana alır; böylece açılan uygulama öne gelir. */
    @PluginMethod
    public void hideApp(PluginCall call) {
        try { if (getActivity() != null) getActivity().moveTaskToBack(true); } catch (Exception e) { }
        call.resolve();
    }

    @PluginMethod
    public void showApp(PluginCall call) {
        try {
            Intent i = getContext().getPackageManager().getLaunchIntentForPackage(getContext().getPackageName());
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_REORDER_TO_FRONT);
            getContext().startActivity(i);
        } catch (Exception e) { }
        call.resolve();
    }

    @PluginMethod
    public void takeLaunchTalk(PluginCall call) {
        boolean t = false;
        try {
            if (getActivity() != null) {
                Intent i = getActivity().getIntent();
                if (i != null && i.getBooleanExtra("talk", false)) { t = true; i.removeExtra("talk"); }
            }
        } catch (Exception e) { }
        JSObject r = new JSObject(); r.put("talk", t); call.resolve(r);
    }

    /** WhatsApp: sohbeti açar, mesajı yazar ve Gönder'e basar (onay JS tarafında alınmıştır). */
    @PluginMethod
    public void whatsappSend(final PluginCall call) {
        final String num = call.getString("number", "").replaceAll("[^0-9+]", "").replace("+", "");
        final String text = call.getString("text", "");
        if (num.isEmpty()) { call.reject("Numara yok"); return; }
        if (UmayAccessService.inst == null) { call.reject("Erişilebilirlik kapalı"); return; }
        String pkg = null;
        String[] pk = { "com.whatsapp", "com.whatsapp.w4b" };
        for (String p : pk) { try { getContext().getPackageManager().getPackageInfo(p, 0); pkg = p; break; } catch (Exception e) { } }
        if (pkg == null) { call.reject("WhatsApp yüklü değil"); return; }
        try {
            Intent i = new Intent(Intent.ACTION_VIEW, Uri.parse("https://wa.me/" + num + "?text=" + Uri.encode(text)));
            i.setPackage(pkg);
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(i);
        } catch (Exception e) { call.reject("WhatsApp açılamadı"); return; }
        new Thread(new Runnable() {
            @Override public void run() {
                boolean ok = false;
                for (int k = 0; k < 12 && !ok; k++) {
                    try { Thread.sleep(k == 0 ? 2500 : 700); } catch (InterruptedException e) { }
                    UmayAccessService s = UmayAccessService.inst;
                    if (s != null) ok = s.pressSend();
                }
                JSObject r = new JSObject(); r.put("sent", ok);
                call.resolve(r);
            }
        }).start();
    }

    /** Genel ekran işlemleri: tap, type, search, scroll_down, scroll_up, back, home, read, notifications */
    @PluginMethod
    public void uiAction(final PluginCall call) {
        final String op = call.getString("op", "");
        final String text = call.getString("text", "");
        final int delay = call.getInt("delay", 0);
        if (UmayAccessService.inst == null) { call.reject("Erişilebilirlik kapalı"); return; }
        new Thread(new Runnable() {
            @Override public void run() {
                try { if (delay > 0) Thread.sleep(delay); } catch (InterruptedException e) { }
                UmayAccessService s = UmayAccessService.inst;
                JSObject r = new JSObject();
                boolean ok = false;
                if (s == null) { call.reject("Erişilebilirlik kapalı"); return; }
                if ("tap".equals(op)) ok = s.clickText(text);
                else if ("type".equals(op)) ok = s.typeText(text);
                else if ("search".equals(op)) { ok = s.typeText(text); if (ok) { try { Thread.sleep(500); } catch (InterruptedException e) { } s.pressSearch(); } }
                else if ("scroll_down".equals(op)) ok = s.scroll(true);
                else if ("scroll_up".equals(op)) ok = s.scroll(false);
                else if ("dump".equals(op)) { r.put("text", s.dump(60)); ok = true; }
                else if ("read".equals(op)) { r.put("text", s.readScreen(40)); ok = true; }
                else ok = s.global(op);
                r.put("ok", ok);
                call.resolve(r);
            }
        }).start();
    }

    /* ---------- konum ve acil durum ---------- */
    @PluginMethod
    public void requestAll(PluginCall call) {
        requestPermissionForAliases(new String[] { "mic", "contacts", "call", "sms", "camera", "loc" }, call, "allCb");
    }

    @PermissionCallback
    private void allCb(PluginCall call) {
        JSObject r = new JSObject();
        r.put("camera", getPermissionState("camera") == PermissionState.GRANTED);
        r.put("mic", getPermissionState("mic") == PermissionState.GRANTED);
        r.put("contacts", getPermissionState("contacts") == PermissionState.GRANTED);
        r.put("sms", getPermissionState("sms") == PermissionState.GRANTED);
        r.put("call", getPermissionState("call") == PermissionState.GRANTED);
        r.put("loc", getPermissionState("loc") == PermissionState.GRANTED);
        call.resolve(r);
    }

    @PluginMethod
    public void location(PluginCall call) {
        if (need(call, "loc", "locCb")) return;
        doLocation(call);
    }

    @PermissionCallback
    private void locCb(PluginCall call) {
        if (getPermissionState("loc") != PermissionState.GRANTED) { call.reject("Konum izni verilmedi"); return; }
        doLocation(call);
    }

    private void doLocation(final PluginCall call) {
        new Thread(new Runnable() {
            @Override public void run() {
                android.location.Location l = UmaySos.fresh(getContext(), 7000);
                JSObject r = new JSObject();
                if (l == null) { r.put("found", false); call.resolve(r); return; }
                r.put("found", true);
                r.put("lat", l.getLatitude());
                r.put("lng", l.getLongitude());
                r.put("address", UmaySos.address(getContext(), l));
                call.resolve(r);
            }
        }).start();
    }

    @PluginMethod
    public void setSos(PluginCall call) {
        UmaySos.setContact(getContext(), call.getString("name", ""), call.getString("number", ""));
        call.resolve();
    }

    @PluginMethod
    public void getSos(PluginCall call) {
        JSObject r = new JSObject();
        r.put("name", UmaySos.contactName(getContext()));
        r.put("number", UmaySos.contactNumber(getContext()));
        call.resolve(r);
    }

    /** Acil durum mesajını hemen gönderir (sesle komut ya da ekrandaki düğme). */
    @PluginMethod
    public void sosNow(final PluginCall call) {
        if (getPermissionState("sms") != PermissionState.GRANTED) { requestPermissionForAlias("sms", call, "sosCb"); return; }
        runSos(call);
    }

    @PermissionCallback
    private void sosCb(PluginCall call) {
        if (getPermissionState("sms") != PermissionState.GRANTED) { call.reject("SMS izni verilmedi"); return; }
        runSos(call);
    }

    private void runSos(final PluginCall call) {
        new Thread(new Runnable() {
            @Override public void run() {
                int code = UmaySos.send(getContext());
                JSObject r = new JSObject();
                r.put("code", code);
                r.put("name", UmaySos.contactName(getContext()));
                call.resolve(r);
            }
        }).start();
    }

    /** Çalışan servisten anlık kamera karesi (JPEG, base64). */
    @PluginMethod
    public void snapshot(final PluginCall call) {
        final UmayService sv = UmayService.inst;
        if (sv == null || !UmayService.running) { call.reject("Kamera kapalı"); return; }
        sv.snapJpeg = null;
        sv.wantSnap = true;
        new Thread(new Runnable() {
            @Override public void run() {
                long t0 = System.currentTimeMillis();
                while (sv.snapJpeg == null && System.currentTimeMillis() - t0 < 4000) {
                    try { Thread.sleep(40); } catch (InterruptedException e) { }
                }
                byte[] j = sv.snapJpeg;
                sv.wantSnap = false;
                if (j == null || j.length == 0) { call.reject("Kare alınamadı"); return; }
                JSObject r = new JSObject();
                r.put("b64", android.util.Base64.encodeToString(j, android.util.Base64.NO_WRAP));
                call.resolve(r);
            }
        }).start();
    }

    @PluginMethod
    public void tuneService(PluginCall call) {
        UmayService sv = UmayService.inst;
        if (sv != null) sv.tune((float) call.getDouble("thr", 0.45).doubleValue(), call.getInt("rep", 10), call.getInt("fps", 4),
            (float) call.getDouble("rate", 1.0).doubleValue(), Boolean.TRUE.equals(call.getBoolean("vibrate", true)));
        call.resolve();
    }

    @PluginMethod
    public void setPref(PluginCall call) {
        getContext().getSharedPreferences("umay", Context.MODE_PRIVATE).edit().putBoolean(call.getString("key", "x"), Boolean.TRUE.equals(call.getBoolean("value", false))).apply();
        call.resolve();
    }
}
