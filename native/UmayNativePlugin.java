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
        if (recCall != call) return;                      // zaten sonuçlandı
        recCall = null;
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
        final long quiet = Math.max(500, Math.min(3000, call.getInt("silenceMs", 900)));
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
                    recCall = call;
                    final boolean[] done = { false };
                    rec.setRecognitionListener(new RecognitionListener() {
                        @Override public void onReadyForSpeech(Bundle params) { }
                        @Override public void onBeginningOfSpeech() { }
                        @Override public void onRmsChanged(float rmsdB) { level(Math.max(0, Math.min(1, (rmsdB + 1) / 10))); }
                        @Override public void onBufferReceived(byte[] buffer) { }
                        @Override public void onEndOfSpeech() { }
                        @Override public void onPartialResults(Bundle b) {
                            ArrayList<String> m = b.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION);
                            if (done[0] || m == null || m.isEmpty() || m.get(0).isEmpty()) return;
                            JSObject o = new JSObject(); o.put("text", m.get(0)); notifyListeners("heard", o);
                        }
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
                    i.putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 6);
                    i.putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true);
                    i.putExtra(RecognizerIntent.EXTRA_PREFER_OFFLINE, offline);
                    i.putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_COMPLETE_SILENCE_LENGTH_MILLIS, quiet);
                    i.putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_POSSIBLY_COMPLETE_SILENCE_LENGTH_MILLIS, quiet);
                    // Android 13+: rehberdeki isimleri tanıyıcıya ipucu olarak ver (isim doğruluğunu artırır)
                    if (Build.VERSION.SDK_INT >= 33 && !bias.isEmpty()) i.putStringArrayListExtra("android.speech.extra.BIASING_STRINGS", bias);
                    rec.startListening(i);
                } catch (Exception e) {
                    recCall = null;
                    call.reject("Dinleme başlatılamadı: " + e.getMessage());
                }
            }
        });
    }

    private long levelAt = 0;
    private void level(double v) {
        long t = System.currentTimeMillis();
        if (t - levelAt < 80) return;
        levelAt = t;
        JSObject o = new JSObject(); o.put("v", v); notifyListeners("level", o);
    }

    /** Komut çoktan anlaşıldı: sessizlik beklemeden sonucu iste. */
    @PluginMethod
    public void endListen(final PluginCall call) {
        getActivity().runOnUiThread(new Runnable() {
            @Override public void run() { try { if (rec != null) rec.stopListening(); } catch (Exception e) { } call.resolve(); }
        });
    }

    private volatile boolean recCancel = false;
    private PluginCall recCall = null;

    /** Dinlemeyi iptal eder; bekleyen dinleme boş sonuçla biter. */
    @PluginMethod
    public void stopListen(final PluginCall call) {
        recCancel = true;
        getActivity().runOnUiThread(new Runnable() {
            @Override
            public void run() {
                if (rec != null) {
                    try { rec.cancel(); } catch (Exception e) { }
                    PluginCall c = recCall;
                    if (c != null) finish(c, "", null, null); else { try { rec.destroy(); } catch (Exception e) { } rec = null; }
                }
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
            i.putExtra("src", call.getString("src", "phone"));
            i.putExtra("espRot", call.getInt("espRot", 0));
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
        r.put("camFps", UmayService.camFps);
        r.put("depth", UmayService.depthInfo);
        r.put("alerts", UmayService.alerts);
        r.put("speaking", UmayService.inst != null && UmayService.inst.speakingNow());
        org.json.JSONObject nv = UmayService.navStatus();
        if (nv != null) r.put("nav", nv);
        call.resolve(r);
    }

    @PluginMethod
    public void setMuted(PluginCall call) {
        boolean m = Boolean.TRUE.equals(call.getBoolean("muted", false));
        UmayService.setMuted(m);
        call.resolve();
    }

    /** Tehdit modu: açıkken önünüzdeki nesneler söylenir. */
    @PluginMethod
    public void setAlerts(PluginCall call) {
        UmayService s = UmayService.inst;
        if (s == null || !UmayService.running) { call.reject("Servis kapalı"); return; }
        s.setAlerts(Boolean.TRUE.equals(call.getBoolean("on", false)));
        call.resolve();
    }

    /** Ekrandaki canlı görüntü: seq'ten yeni kare varsa döner. Sormayı bırakınca servis kare üretmeyi de bırakır. */
    @PluginMethod
    public void frame(PluginCall call) {
        UmayService.previewWant = System.currentTimeMillis();
        JSObject r = new JSObject();
        int seq = UmayService.previewSeq;
        byte[] j = UmayService.previewJpeg;
        r.put("seq", seq);
        r.put("boxes", UmayService.previewBoxes);
        if (j != null && seq != call.getInt("seq", -1)) r.put("b64", android.util.Base64.encodeToString(j, android.util.Base64.NO_WRAP));
        call.resolve(r);
    }

    @Override
    public void load() {
        UmaySes.start(getContext());
        final Context app = getContext().getApplicationContext();
        UmayRoute.opener = new UmayRoute.Opener() {
            @Override public java.net.HttpURLConnection open(java.net.URL u) throws java.io.IOException { return UmayNet.open(app, u); }
        };
    }

    /** Yapay zeka isteği. Telefon gözlüğün internetsiz Wi-Fi'ındayken tarayıcı internete çıkamaz; buradan mobil veriyle gider. */
    @PluginMethod
    public void http(final PluginCall call) {
        final String url = call.getString("url", "");
        if (!url.startsWith("https://generativelanguage.googleapis.com/") && !url.startsWith("https://api.groq.com/") && !url.startsWith("https://api.open-meteo.com/")) { call.reject("izin verilmeyen adres"); return; }
        final JSObject headers = call.getObject("headers", new JSObject());
        final String b64 = call.getString("b64", ""), method = call.getString("method", "GET");
        final int ms = call.getInt("timeout", 15000);
        new Thread(new Runnable() {
            @Override public void run() {
                java.net.HttpURLConnection c = null;
                try {
                    c = UmayNet.open(getContext(), new java.net.URL(url));
                    c.setConnectTimeout(6000);
                    c.setReadTimeout(ms);
                    c.setRequestMethod(method);
                    java.util.Iterator<String> it = headers.keys();
                    while (it.hasNext()) { String k = it.next(); c.setRequestProperty(k, headers.optString(k)); }
                    if (!b64.isEmpty()) {
                        byte[] body = android.util.Base64.decode(b64, android.util.Base64.DEFAULT);
                        c.setDoOutput(true);
                        c.setFixedLengthStreamingMode(body.length);
                        java.io.OutputStream o = c.getOutputStream();
                        try { o.write(body); } finally { o.close(); }
                    }
                    int code = c.getResponseCode();
                    java.io.InputStream in = code >= 400 ? c.getErrorStream() : c.getInputStream();
                    java.io.ByteArrayOutputStream bo = new java.io.ByteArrayOutputStream();
                    if (in != null) { byte[] b = new byte[16384]; int n; while ((n = in.read(b)) > 0) bo.write(b, 0, n); }
                    JSObject r = new JSObject();
                    r.put("status", code);
                    r.put("body", bo.toString("UTF-8"));
                    call.resolve(r);
                } catch (Exception e) {
                    call.reject("internet: " + e.getMessage());
                } finally { if (c != null) c.disconnect(); }
            }
        }).start();
    }

    /* ---------- navigasyon ---------- */
    @PluginMethod
    public void navFind(PluginCall call) {
        if (need(call, "loc", "navFindCb")) return;
        doNavFind(call);
    }

    @PermissionCallback
    private void navFindCb(PluginCall call) {
        if (getPermissionState("loc") != PermissionState.GRANTED) { call.reject("Konum izni verilmedi"); return; }
        doNavFind(call);
    }

    /** Hedef adayları: {found, list:[{name, addr, lat, lon, dist}]} */
    private void doNavFind(final PluginCall call) {
        final String q = call.getString("q", ""), tag = call.getString("tag", "");
        new Thread(new Runnable() {
            @Override public void run() {
                try {
                    android.location.Location l = UmaySos.forNav(getContext(), 20000);
                    JSObject r = new JSObject();
                    if (l == null) { r.put("found", false); call.resolve(r); return; }
                    JSArray a = new JSArray();
                    for (UmayRoute.Place p : UmayRoute.find(getContext(), q, tag, l.getLatitude(), l.getLongitude())) {
                        JSObject o = new JSObject();
                        o.put("name", p.name); o.put("addr", p.addr); o.put("lat", p.lat); o.put("lon", p.lon); o.put("dist", Math.round(p.dist));
                        a.put(o);
                    }
                    r.put("found", true);
                    r.put("list", a);
                    call.resolve(r);
                } catch (Throwable e) { call.reject("Yer aranamadı: " + e.getMessage()); }
            }
        }).start();
    }

    @PluginMethod
    public void navStart(final PluginCall call) {
        if (need(call, "loc", "navStartCb")) return;
        doNavStart(call);
    }

    @PermissionCallback
    private void navStartCb(PluginCall call) {
        if (getPermissionState("loc") != PermissionState.GRANTED) { call.reject("Konum izni verilmedi"); return; }
        doNavStart(call);
    }

    private void doNavStart(final PluginCall call) {
        final UmayService sv = UmayService.inst;
        if (sv == null || !UmayService.running) { call.reject("Servis kapalı"); return; }
        final UmayRoute.Place to = new UmayRoute.Place();
        to.name = call.getString("name", "");
        to.lat = call.getDouble("lat", 0.0);
        to.lon = call.getDouble("lon", 0.0);
        new Thread(new Runnable() {
            @Override public void run() {
                try {
                    android.location.Location l = UmaySos.forNav(getContext(), 15000);
                    if (l == null) { call.reject("Konum bulunamadı"); return; }
                    final UmayNav.Route rt = UmayRoute.walk(l.getLatitude(), l.getLongitude(), to.lat, to.lon);
                    H.post(new Runnable() {
                        @Override public void run() {
                            sv.navStart(rt, to);
                            JSObject r = new JSObject();
                            r.put("total", Math.round(rt.total));
                            r.put("seconds", Math.round(rt.seconds));
                            r.put("turns", rt.mans.size());
                            r.put("street", rt.firstStreet);
                            call.resolve(r);
                        }
                    });
                } catch (Throwable e) { call.reject("Rota bulunamadı: " + e.getMessage()); }
            }
        }).start();
    }

    @PluginMethod
    public void navStop(final PluginCall call) {
        H.post(new Runnable() {
            @Override public void run() {
                boolean was = UmayService.navStatus() != null;
                UmayService s = UmayService.inst;
                if (s != null) s.navStop();
                JSObject r = new JSObject(); r.put("was", was); call.resolve(r);
            }
        });
    }

    @PluginMethod
    public void navSummary(PluginCall call) {
        java.util.List<String> l = UmayService.navSummary();
        JSObject r = new JSObject();
        JSArray a = new JSArray();
        if (l != null) for (String t : l) a.put(t);
        r.put("on", l != null);
        r.put("texts", a);
        call.resolve(r);
    }

    /* ---------- yabancı dilde konuşma (çeviri) ve yol tarifi ---------- */
    private TextToSpeech xtts;
    private boolean xttsReady = false;
    private int xseq = 0;
    private volatile int xgen = 0;                      // gözlük için üretilen sözün voiceGen değeri
    private final Map<String, PluginCall> xpending = new ConcurrentHashMap<String, PluginCall>();

    private java.util.HashMap<String, String> clipIdx = null;
    private android.media.MediaPlayer mp = null;
    private PluginCall mpCall = null;

    private void loadClipIdx() {
        if (clipIdx != null) return;
        clipIdx = new java.util.HashMap<String, String>();
        try {
            java.io.InputStream in = getContext().getAssets().open("public/voices/index.txt");
            java.io.ByteArrayOutputStream bo = new java.io.ByteArrayOutputStream();
            byte[] b = new byte[4096]; int n;
            while ((n = in.read(b)) > 0) bo.write(b, 0, n);
            in.close();
            for (String ln : bo.toString("UTF-8").split("\n")) {
                int k = ln.lastIndexOf('|');
                if (k > 0) clipIdx.put(ln.substring(0, k), ln.substring(k + 1).trim());
            }
        } catch (Exception e) { }
    }

    /** Önceden üretilmiş doğal ses kaydı varsa çalar (anında), yoksa false. */
    private boolean playClip(final PluginCall call, String text) {
        try {
            loadClipIdx();
            String name = clipIdx.get(text);
            if (name == null) return false;
            java.io.File f = new java.io.File(getContext().getCacheDir(), "v_" + name);
            if (!f.exists()) {
                java.io.InputStream in = getContext().getAssets().open("public/voices/" + name);
                java.io.FileOutputStream o = new java.io.FileOutputStream(f);
                byte[] b = new byte[8192]; int n;
                while ((n = in.read(b)) > 0) o.write(b, 0, n);
                o.close(); in.close();
            }
            stopSpeakNow();
            if (UmaySes.ready()) { playEsp(call, f); return true; }
            return playPhone(call, f);
        } catch (Exception e) { mp = null; mpCall = null; return false; }
    }

    /** Dosyayı gözlük hoparlöründen çalar; hiç çalınamazsa telefondan. */
    private void playEsp(final PluginCall call, final java.io.File f) {
        final int gen = voiceGen.get();
        espSay = UmaySes.play(java.util.Collections.singletonList(f), false, android.media.AudioAttributes.USAGE_MEDIA, new UmaySes.Son() {
            @Override public void son(int r) {
                boolean wav = f.getName().endsWith(".wav");
                if (wav) f.delete();
                if (r != UmaySes.CALINAMADI || gen != voiceGen.get()) call.resolve();
                else if (wav) speakPhone(call);
                else if (!playPhone(call, f)) call.resolve();
            }
        });
    }

    private boolean playPhone(final PluginCall call, java.io.File f) {
        try {
            final android.media.MediaPlayer m = new android.media.MediaPlayer();
            mp = m;
            mpCall = call;
            m.setDataSource(f.getPath());
            m.setOnCompletionListener(new android.media.MediaPlayer.OnCompletionListener() {
                @Override public void onCompletion(android.media.MediaPlayer x) { try { x.release(); } catch (Exception e) { } if (mp == x) { mp = null; mpCall = null; } call.resolve(); }
            });
            m.setOnErrorListener(new android.media.MediaPlayer.OnErrorListener() {
                @Override public boolean onError(android.media.MediaPlayer x, int w, int e) { try { x.release(); } catch (Exception ex) { } if (mp == x) { mp = null; mpCall = null; } call.resolve(); return true; }
            });
            m.prepare();
            m.start();
            return true;
        } catch (Exception e) { mp = null; mpCall = null; return false; }
    }

    /** Çalan sesi keser; onu bekleyen çağrı da hemen biter (yoksa arayüz 25 sn takılırdı). */
    private synchronized void stopSpeakNow() {
        voiceGen.incrementAndGet();
        android.media.AudioTrack tr = voiceTrack;
        if (tr != null) try { tr.pause(); tr.flush(); } catch (Exception e) { }
        UmayEspLink.Say g = espSay;
        espSay = null;
        if (g != null) g.cancel();
        android.media.MediaPlayer m = mp;
        PluginCall c = mpCall;
        mp = null; mpCall = null;
        try { if (m != null) { m.setOnCompletionListener(null); m.setOnErrorListener(null); m.stop(); } } catch (Exception e) { }
        try { if (m != null) m.release(); } catch (Exception e) { }
        if (c != null) c.resolve();
        try { if (xtts != null) xtts.stop(); } catch (Exception e) { }
    }

    /* ---------- Antalia: yerel motorda doğal ses ---------- */
    private final java.util.concurrent.ExecutorService voiceExec = java.util.concurrent.Executors.newSingleThreadExecutor();
    private final java.util.concurrent.atomic.AtomicInteger voiceGen = new java.util.concurrent.atomic.AtomicInteger();      // her yeni söz ya da kesme artırır
    private volatile android.media.AudioTrack voiceTrack = null;
    private volatile UmayEspLink.Say espSay = null;     // gözlük hoparlöründen çalan söz
    private UmayTts voice = null;                       // yalnızca voiceExec içinde kullanılır
    private static final UmayTts.Stop NEVER = new UmayTts.Stop() { @Override public boolean now() { return false; } };

    private byte[] asset(String path) throws Exception {
        java.io.InputStream in = getContext().getAssets().open(path);
        try {
            java.io.ByteArrayOutputStream o = new java.io.ByteArrayOutputStream(1 << 20);
            byte[] b = new byte[65536]; int n;
            while ((n = in.read(b)) > 0) o.write(b, 0, n);
            return o.toByteArray();
        } finally { in.close(); }
    }

    private UmayTts openVoice(int threads) throws Exception {
        String d = "public/antalia/models/";
        return new UmayTts(asset(d + "text.int8.onnx"), asset(d + "cond.int8.onnx"), asset(d + "flow.int8.onnx"), asset(d + "vocoder.int8.onnx"), threads);
    }

    private static long time(UmayTts t) throws Exception {
        long best = Long.MAX_VALUE;
        for (String s : new String[] { "merhaba, sizi dinliyorum.", "tamam, hemen bakıyorum.", "ses hazır, başlayabiliriz." }) {
            long t0 = System.nanoTime();
            t.synth(s, 4, 1, NEVER);
            best = Math.min(best, System.nanoTime() - t0);
        }
        return best / 1000000L;
    }

    /** Modeli açar. İlk açılışta bu telefonda kaç çekirdeğin en hızlı olduğunu ölçer ve hatırlar. */
    @PluginMethod
    public void voiceLoad(final PluginCall call) {
        voiceExec.execute(new Runnable() {
            @Override public void run() {
                try {
                    if (voice == null) {
                        android.os.Process.setThreadPriority(android.os.Process.THREAD_PRIORITY_DISPLAY);
                        android.content.SharedPreferences sp = getContext().getSharedPreferences("umay_voice", Context.MODE_PRIVATE);
                        int cores = Runtime.getRuntime().availableProcessors(), best = sp.getInt("threads", 0);
                        if (best > 0) { voice = openVoice(best); time(voice); }
                        else {
                            long ms = Long.MAX_VALUE;
                            for (int n : new int[] { 1, 2, 4 }) {
                                if (n > cores) break;
                                UmayTts t = openVoice(n);
                                long k;
                                try { k = time(t); } catch (Exception e) { t.close(); throw e; }
                                if (k < ms * 0.92) { if (voice != null) voice.close(); voice = t; ms = k; best = n; } else t.close();
                            }
                            sp.edit().putInt("threads", best).apply();
                        }
                    }
                    call.resolve();
                } catch (Throwable e) { call.reject("Yerel ses açılamadı: " + e); }
            }
        });
    }

    /** chunks: okunuşa çevrilmiş metin parçaları. İlk parça hazır olur olmaz çalar, sonrakiler o sırada üretilir. */
    @PluginMethod
    public void voiceSay(final PluginCall call) {
        JSArray arr = call.getArray("chunks");
        final ArrayList<String> chunks = new ArrayList<String>();
        for (int k = 0; arr != null && k < arr.length() && k < 60; k++) { String s = arr.optString(k, ""); if (!s.isEmpty() && s.length() <= 400) chunks.add(s); }
        if (chunks.isEmpty()) { call.reject("Metin yok"); return; }
        final int steps = Math.max(2, Math.min(8, call.getInt("steps", 4)));
        final double rate = Math.max(0.7, Math.min(1.5, call.getDouble("rate", 1.0)));
        stopSpeakNow();
        final int gen = voiceGen.get();
        final long t0 = System.nanoTime();
        final short[] end = new short[0];
        final java.util.concurrent.LinkedBlockingQueue<short[]> q = new java.util.concurrent.LinkedBlockingQueue<short[]>();
        final String[] err = { null };
        voiceExec.execute(new Runnable() {
            @Override public void run() {
                try {
                    if (voice == null) throw new IllegalStateException("model açık değil");
                    UmayTts.Stop stop = new UmayTts.Stop() { @Override public boolean now() { return gen != voiceGen.get(); } };
                    UmayTts.busy = true;
                    for (int k = 0; k < chunks.size() && !stop.now(); k++) {
                        short[] a = voice.synth(chunks.get(k), steps, rate, stop);
                        if (a == null) break;
                        q.add(a);
                        if (k < chunks.size() - 1) q.add(new short[(int) (UmayTts.SR * (chunks.get(k).matches(".*[.?!]$") ? 0.12 : 0.06))]);
                    }
                } catch (Throwable e) { err[0] = String.valueOf(e); }
                finally { UmayTts.busy = false; q.add(end); }
            }
        });
        final boolean esp = UmaySes.ready();
        new Thread(new Runnable() { @Override public void run() { if (esp) playVoiceEsp(call, q, end, gen, t0, err); else playVoice(call, q, end, gen, t0, err); } }, "umay-ses").start();
    }

    /** playVoice'un gözlük hoparlörü karşılığı; bağlantı koparsa söz telefondan sürer. */
    private void playVoiceEsp(PluginCall call, java.util.concurrent.LinkedBlockingQueue<short[]> q, short[] end, int gen, long t0, String[] err) {
        UmayEspLink.Say s = UmaySes.say(false, android.media.AudioAttributes.USAGE_MEDIA);
        int first = -1;
        try {
            synchronized (this) { if (gen != voiceGen.get()) s.cancel(); else espSay = s; }      // kesme isteği tam bu arada gelmiş olabilir
            boolean go = true;
            for (short[] a; go && (a = q.take()) != end && gen == voiceGen.get();) {
                if (first < 0) first = (int) ((System.nanoTime() - t0) / 1000000L);
                go = s.write(a, 0, a.length, UmayTts.SR);
            }
            if (go && gen == voiceGen.get()) s.finish();
        } catch (Throwable e) { err[0] = String.valueOf(e); }
        finally {
            s.close();
            synchronized (this) { if (espSay == s) espSay = null; }
        }
        if (first < 0 && err[0] != null) { call.reject(err[0]); return; }
        JSObject r = new JSObject(); r.put("first", first); call.resolve(r);
    }

    /** Ses şu an nereden çıkıyor? Ayar ekranı gösterir. */
    @PluginMethod
    public void audioOut(PluginCall call) { JSObject r = new JSObject(); r.put("glasses", UmaySes.ready()); call.resolve(r); }

    private void playVoice(PluginCall call, java.util.concurrent.LinkedBlockingQueue<short[]> q, short[] end, int gen, long t0, String[] err) {
        android.media.AudioTrack tr = null;
        int first = -1;
        long written = 0;
        try {
            for (short[] a; (a = q.take()) != end && gen == voiceGen.get();) {
                if (tr == null) {
                    int min = android.media.AudioTrack.getMinBufferSize(UmayTts.SR, android.media.AudioFormat.CHANNEL_OUT_MONO, android.media.AudioFormat.ENCODING_PCM_16BIT);
                    tr = new android.media.AudioTrack(
                        new android.media.AudioAttributes.Builder().setUsage(android.media.AudioAttributes.USAGE_MEDIA).setContentType(android.media.AudioAttributes.CONTENT_TYPE_SPEECH).build(),
                        new android.media.AudioFormat.Builder().setSampleRate(UmayTts.SR).setChannelMask(android.media.AudioFormat.CHANNEL_OUT_MONO).setEncoding(android.media.AudioFormat.ENCODING_PCM_16BIT).build(),
                        Math.max(min, UmayTts.SR / 5), android.media.AudioTrack.MODE_STREAM, android.media.AudioManager.AUDIO_SESSION_ID_GENERATE);
                    synchronized (this) {                       // kesme isteği tam bu arada gelmiş olabilir
                        if (gen != voiceGen.get()) break;
                        voiceTrack = tr;
                        tr.play();
                    }
                    first = (int) ((System.nanoTime() - t0) / 1000000L);
                }
                for (int o = 0; o < a.length && gen == voiceGen.get();) {
                    int n = tr.write(a, o, Math.min(4800, a.length - o));
                    if (n < 0) throw new IllegalStateException("AudioTrack " + n);
                    if (n == 0) Thread.sleep(10);
                    o += n; written += n;
                }
            }
            if (tr != null && gen == voiceGen.get()) {
                tr.stop();                                     // kalan ses sonuna kadar çalar
                long until = System.nanoTime() + 1500000000L;
                while (gen == voiceGen.get() && (tr.getPlaybackHeadPosition() & 0xffffffffL) < written && System.nanoTime() < until) Thread.sleep(15);
            }
        } catch (Throwable e) { err[0] = String.valueOf(e); }
        finally {
            synchronized (this) { if (voiceTrack == tr) voiceTrack = null; }
            if (tr != null) try { tr.release(); } catch (Exception e) { }
        }
        if (first < 0 && err[0] != null) { call.reject(err[0]); return; }
        JSObject r = new JSObject(); r.put("first", first); call.resolve(r);
    }

    @PluginMethod
    public void stopSpeak(PluginCall call) { stopSpeakNow(); call.resolve(); }

    @PluginMethod
    public void speak(final PluginCall call) {
        String tx0 = call.getString("text", "");
        String lg0 = call.getString("lang", "tr");
        if (tx0 != null && !tx0.isEmpty() && lg0.toLowerCase().startsWith("tr") && playClip(call, tx0)) return;
        if (Boolean.TRUE.equals(call.getBoolean("clipOnly", false))) { call.reject("klip yok"); return; }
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
        if (id.startsWith("g")) {                          // gözlük için dosyaya üretildi
            java.io.File f = ttsFile(id);
            if (xgen != voiceGen.get()) { f.delete(); c.resolve(); return; }      // üretilirken kesildi
            if (err == null && f.length() > 44) playEsp(c, f);
            else { f.delete(); speakPhone(c); }
            return;
        }
        if (err != null) c.reject(err); else c.resolve();
    }

    private java.io.File ttsFile(String id) { return new java.io.File(getContext().getCacheDir(), "sesx_" + id + ".wav"); }

    private void doSpeak(PluginCall call) {
        String text = call.getString("text", "");
        String lang = call.getString("lang", "tr");
        if (text == null || text.isEmpty()) { call.resolve(); return; }
        try { xtts.setSpeechRate((float) call.getDouble("rate", 1.0).doubleValue()); } catch (Exception e) { }
        int r = xtts.setLanguage(Locale.forLanguageTag(lang));
        if (r == TextToSpeech.LANG_MISSING_DATA || r == TextToSpeech.LANG_NOT_SUPPORTED) {
            call.reject("Bu dilde Android sesi yok: " + lang);
            return;
        }
        if (UmaySes.ready()) {
            stopSpeakNow();
            xgen = voiceGen.get();
            String g = "g" + (++xseq);
            xpending.put(g, call);
            if (xtts.synthesizeToFile(text, null, ttsFile(g), g) == TextToSpeech.SUCCESS) return;
            xpending.remove(g);
        }
        speakPhone(call);
    }

    private synchronized void speakPhone(PluginCall call) {
        String text = call.getString("text", "");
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
        if (url == null || !url.matches("(?s)(https://|geo:|spotify:).*")) { call.reject("İzin verilmeyen bağlantı"); return; }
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
        final String num = call.getString("number", "");
        final String text = call.getString("text", "");
        if (num.replaceAll("[^0-9]", "").isEmpty()) { call.reject("Numara yok"); return; }
        if (UmayAccessService.inst == null) { call.reject("Erişilebilirlik kapalı"); return; }
        if (UmayWa.pkg(getContext()) == null) { call.reject("WhatsApp yüklü değil"); return; }
        new Thread(new Runnable() {
            @Override public void run() {
                boolean ok = UmayWa.send(getContext(), num, text);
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
                android.location.Location l = UmaySos.fresh(getContext(), 7000, 30000);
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

    /** Süren acil durum geri sayımını durdurur. was: geri sayım var mıydı. */
    @PluginMethod
    public void sosCancel(PluginCall call) {
        JSObject r = new JSObject();
        r.put("was", UmayService.cancelPendingSos());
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
        if (UmaySes.PREF.equals(call.getString("key"))) UmaySes.changed();
        call.resolve();
    }

    /* ---------- konum paylaşımı, bildirim okuma ---------- */
    @PluginMethod
    public void shareStart(PluginCall call) {
        UmayService sv = UmayService.inst;
        if (sv == null || !UmayService.running) { call.reject("Servis kapalı"); return; }
        sv.startShare(call.getString("number", ""), call.getInt("minutes", 60), call.getString("channel", "wa"));
        call.resolve();
    }

    @PluginMethod
    public void shareStop(PluginCall call) {
        UmayService sv = UmayService.inst;
        boolean was = sv != null && sv.sharing();
        if (sv != null) sv.stopShare();
        JSObject r = new JSObject(); r.put("was", was); call.resolve(r);
    }

    @PluginMethod
    public void notifAccess(PluginCall call) {
        boolean on = false;
        try { on = androidx.core.app.NotificationManagerCompat.getEnabledListenerPackages(getContext()).contains(getContext().getPackageName()); } catch (Exception e) { }
        JSObject r = new JSObject(); r.put("enabled", on); call.resolve(r);
    }

    @PluginMethod
    public void openNotifSettings(PluginCall call) {
        try {
            Intent i = new Intent("android.settings.ACTION_NOTIFICATION_LISTENER_SETTINGS");
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(i);
            call.resolve();
        } catch (Exception e) { call.reject("Ayarlar açılamadı"); }
    }

    @PluginMethod
    public void notifs(PluginCall call) {
        JSArray arr = new JSArray();
        synchronized (UmayNotifService.LAST) {
            for (UmayNotifService.Item i : UmayNotifService.LAST) {
                JSObject o = new JSObject();
                o.put("pkg", i.pkg); o.put("title", i.title); o.put("text", i.text); o.put("at", i.at);
                arr.put(o);
            }
        }
        JSObject r = new JSObject(); r.put("list", arr); call.resolve(r);
    }

    /* ---------- ham ses kaydı (Gemini'ye gönderilmek üzere): konuşma bitince kendiliğinden durur ---------- */
    @PluginMethod
    public void recordUtterance(PluginCall call) {
        if (need(call, "mic", "recCb")) return;
        doRecord(call);
    }

    @PermissionCallback
    private void recCb(PluginCall call) {
        if (getPermissionState("mic") == PermissionState.GRANTED) doRecord(call);
        else call.reject("Mikrofon izni verilmedi");
    }

    private void doRecord(final PluginCall call) {
        final int maxMs = call.getInt("maxMs", 12000), startMs = call.getInt("startTimeoutMs", 6000), silMs = call.getInt("silenceMs", 900);
        new Thread(new Runnable() {
            @Override public void run() {
                final int sr = 16000;
                android.media.AudioRecord ar = null;
                android.media.audiofx.NoiseSuppressor fx = null;
                try {
                    int min = android.media.AudioRecord.getMinBufferSize(sr, android.media.AudioFormat.CHANNEL_IN_MONO, android.media.AudioFormat.ENCODING_PCM_16BIT);
                    ar = new android.media.AudioRecord(android.media.MediaRecorder.AudioSource.VOICE_RECOGNITION, sr, android.media.AudioFormat.CHANNEL_IN_MONO, android.media.AudioFormat.ENCODING_PCM_16BIT, Math.max(min, sr / 2) * 2);
                    if (ar.getState() != android.media.AudioRecord.STATE_INITIALIZED) { call.reject("Mikrofon açılamadı"); return; }
                    java.io.ByteArrayOutputStream pcm = new java.io.ByteArrayOutputStream();
                    try { if (android.media.audiofx.NoiseSuppressor.isAvailable()) fx = android.media.audiofx.NoiseSuppressor.create(ar.getAudioSessionId()); if (fx != null) fx.setEnabled(true); } catch (Throwable e) { }
                    short[] buf = new short[UmayVad.FRAME];
                    byte[] bb = new byte[UmayVad.FRAME * 2];
                    UmayVad vad = new UmayVad();
                    recCancel = false;
                    ar.startRecording();
                    while (!recCancel) {
                        int n = 0;
                        while (n < buf.length) { int k = ar.read(buf, n, buf.length - n); if (k <= 0) break; n += k; }
                        if (n < buf.length) break;
                        for (int i = 0; i < n; i++) { bb[2 * i] = (byte) buf[i]; bb[2 * i + 1] = (byte) (buf[i] >> 8); }
                        pcm.write(bb, 0, bb.length);
                        vad.feed(buf, n);
                        level(vad.level);
                        if (vad.speech && vad.quietMs() > silMs) break;
                        if (!vad.speech && vad.elapsedMs() > startMs) break;
                        if (vad.elapsedMs() > maxMs) break;
                    }
                    ar.stop();
                    JSObject r = new JSObject();
                    boolean ok = vad.speech && !recCancel;
                    r.put("speech", ok);
                    if (ok) {
                        byte[] all = pcm.toByteArray();
                        int fb = UmayVad.FRAME * 2, from = Math.max(0, vad.startFrame - 20) * fb, to = Math.min(all.length, (vad.lastVoiceFrame + 16) * fb), len = to - from;   // önde 0,4 sn, sonda 0,3 sn pay
                        UmayVad.normalize(all, from, len);
                        java.nio.ByteBuffer h = java.nio.ByteBuffer.allocate(44 + len).order(java.nio.ByteOrder.LITTLE_ENDIAN);
                        h.put("RIFF".getBytes()).putInt(36 + len).put("WAVE".getBytes()).put("fmt ".getBytes()).putInt(16).putShort((short) 1).putShort((short) 1).putInt(sr).putInt(sr * 2).putShort((short) 2).putShort((short) 16).put("data".getBytes()).putInt(len);
                        h.put(all, from, len);
                        r.put("b64", android.util.Base64.encodeToString(h.array(), android.util.Base64.NO_WRAP));
                        r.put("ms", len / 32);
                    }
                    call.resolve(r);
                } catch (Throwable e) {
                    call.reject("Ses kaydı hatası: " + e.getMessage());
                } finally {
                    try { if (fx != null) fx.release(); } catch (Throwable e) { }
                    try { if (ar != null) ar.release(); } catch (Throwable e) { }
                }
            }
        }).start();
    }
}
