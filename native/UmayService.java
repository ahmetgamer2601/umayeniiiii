package com.umay.gozluk;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.media.AudioAttributes;
import android.media.MediaPlayer;
import android.content.BroadcastReceiver;
import android.content.IntentFilter;
import android.hardware.GeomagneticField;
import android.hardware.Sensor;
import android.hardware.SensorEvent;
import android.hardware.SensorEventListener;
import android.hardware.SensorManager;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.os.BatteryManager;
import android.os.Handler;
import android.os.Looper;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Matrix;
import android.os.Build;
import android.os.IBinder;
import android.os.PowerManager;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;
import android.util.Size;

import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import androidx.camera.core.CameraSelector;
import androidx.camera.core.ImageAnalysis;
import androidx.camera.core.ImageProxy;
import androidx.camera.lifecycle.ProcessCameraProvider;
import androidx.core.app.NotificationCompat;
import androidx.core.content.ContextCompat;
import androidx.lifecycle.LifecycleService;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.nio.ByteBuffer;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedList;
import java.util.List;
import java.util.Map;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;

/** Ekran kapalıyken de çalışan algılama servisi: kamera (CameraX) + YOLOX (ONNX Runtime) + Android Türkçe sesi. */
public class UmayService extends LifecycleService {

    static volatile boolean running = false;
    static volatile String say = "";
    static volatile String err = "";
    static volatile String info = "";
    static volatile int ms = 0;
    static volatile float fps = 0;
    static volatile float camFps = 0;                 // gözlük kamerasından gelen kare hızı
    static volatile boolean muted = false;
    /** Tehdit modu: yalnızca açıkken nesne ve engel uyarısı söylenir. */
    static volatile boolean alerts = false;
    private static volatile long mutedUntil = 0;
    static boolean isMuted() { return muted && System.currentTimeMillis() < mutedUntil; }     // arayüz çökerse servis sonsuza dek sessiz kalmasın
    static UmayService inst = null;

    private static final String CH = "umay_service";
    private static final int NOTIF_ID = 4711;
    private static final double NEAR = 0.5;

    private ExecutorService camExec, workExec, detExec, navExec;
    private final AtomicBoolean detBusy = new AtomicBoolean(false);
    private byte[] detBuf = null;
    private ProcessCameraProvider provider;
    private volatile UmayEspCam esp;                  // kaynak ESP32 ise kullanılır
    private boolean useEsp = false;
    private int espRot = 0;
    private UmayDetector detector;
    private UmaySpeaker speaker;
    private UmayDepth depth;
    private long lastDepthAt = 0, lastDepthSayAt = 0;
    private int depthHits = 0;
    private volatile String lastDepthText = "";
    static volatile String depthInfo = "";
    private final Handler mainH = new Handler(Looper.getMainLooper());
    private SensorManager sensM;
    private SensorEventListener shakeL;
    volatile boolean wantSnap = false;
    volatile byte[] snapJpeg = null;
    private volatile boolean sosPending = false;
    private Runnable sosRun;
    private BroadcastReceiver batR;
    private boolean bat15 = false, bat5 = false;
    private UmaySpeaker.Cls[] classes;
    private PowerManager.WakeLock wl;
    private TextToSpeech tts;
    private volatile boolean ttsReady = false;
    private volatile boolean speaking = false, speakingUrgent = false;
    private volatile double speakUntil = 0;
    private volatile String curUtt = "";
    private int uttSeq = 0;
    private double thr = 0.45, repSec = 10, rate = 1.0;
    private int fpsLimit = 4;
    private boolean vibrate = true;
    private long lastFrameAt = 0, fpsT0 = 0;
    private int fpsN = 0;
    private volatile boolean stopped = false;
    private final Object detLock = new Object();
    private final Map<String, String> clipMap = new HashMap<String, String>();
    private MediaPlayer mp;
    private final LinkedList<File> clipQueue = new LinkedList<File>();
    private final Object clipLock = new Object();
    private UmayEspLink.Say espSay;                   // gözlük hoparlöründen çalan söz (clipLock ile)
    private volatile String espText = "";             // gözlük için Android sesiyle üretilmekte olan cümle

    private static double nowMs() {
        return System.nanoTime() / 1e6;
    }

    @Override
    public void onCreate() {
        super.onCreate();
        inst = this;
        UmaySes.start(this);
        camExec = Executors.newSingleThreadExecutor();
        workExec = Executors.newSingleThreadExecutor();
        detExec = Executors.newSingleThreadExecutor();
        navExec = Executors.newSingleThreadExecutor();
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        super.onStartCommand(intent, flags, startId);
        if (intent != null && "SOS_CANCEL".equals(intent.getAction())) {
            cancelSos(true);
            return START_NOT_STICKY;
        }
        if (intent != null && "STOP".equals(intent.getAction())) {       // bildirimdeki "Durdur" düğmesi
            stopped = true;
            running = false;
            stopSelf();
            return START_NOT_STICKY;
        }
        if (intent != null) {
            thr = intent.getFloatExtra("thr", 0.45f);
            repSec = intent.getIntExtra("rep", 10);
            fpsLimit = Math.max(1, intent.getIntExtra("fps", 4));
            rate = intent.getFloatExtra("rate", 1.0f);
            vibrate = intent.getBooleanExtra("vibrate", true);
        }
        try {
            promote();
        } catch (Exception e) {
            err = "Servis başlatılamadı: " + e.getMessage();
            stopSelf();
            return START_NOT_STICKY;
        }
        if (running) return START_NOT_STICKY;
        useEsp = intent != null && "esp32".equals(intent.getStringExtra("src"));
        espRot = intent == null ? 0 : ((intent.getIntExtra("espRot", 0) / 90) % 4) * 90;
        running = true;
        stopped = false;
        alerts = false;
        err = "";
        say = "";
        info = "yükleniyor";
        try {
            PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
            wl = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "umay:servis");
            wl.acquire(8L * 60 * 60 * 1000);
        } catch (Exception e) { }
        initTts();
        startGuards();
        workExec.execute(new Runnable() {
            @Override
            public void run() {
                try {
                    loadModel();
                    ContextCompat.getMainExecutor(UmayService.this).execute(new Runnable() {
                        @Override
                        public void run() { if (useEsp) startEsp(); else bindCamera(); }
                    });
                } catch (Throwable e) {
                    err = "Model yüklenemedi: " + e;
                    info = "hata";
                    stopFromError();
                }
            }
        });
        return START_NOT_STICKY;
    }

    /** Ön plan servisi olur; konum izni sonradan verildiyse yeniden çağrılınca konum türünü de ekler. */
    private void promote() {
        Notification n = buildNotification();
        if (Build.VERSION.SDK_INT >= 30) {
            int ft = ServiceInfo.FOREGROUND_SERVICE_TYPE_CAMERA;
            if (UmaySos.hasLoc(this)) ft |= ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION;
            startForeground(NOTIF_ID, n, ft);
        } else startForeground(NOTIF_ID, n);
    }

    private Notification buildNotification() {
        NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (Build.VERSION.SDK_INT >= 26 && nm != null) {
            NotificationChannel ch = new NotificationChannel(CH, "UMAY algılama", NotificationManager.IMPORTANCE_LOW);
            nm.createNotificationChannel(ch);
        }
        Intent open = getPackageManager().getLaunchIntentForPackage(getPackageName());
        PendingIntent pi = PendingIntent.getActivity(this, 0, open, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        Intent stopI = new Intent(this, UmayService.class);
        stopI.setAction("STOP");
        PendingIntent stopPi = PendingIntent.getService(this, 1, stopI, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        Intent talkI = getPackageManager().getLaunchIntentForPackage(getPackageName());
        talkI.putExtra("talk", true);
        talkI.addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent talkPi = PendingIntent.getActivity(this, 2, talkI, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        return new NotificationCompat.Builder(this, CH)
            .setContentTitle("UMAY çalışıyor")
            .setContentText("Dinlemeye hazır. Ekran kapalıyken de çalışır.")
            .setSmallIcon(getApplicationInfo().icon)
            .setOngoing(true)
            .setContentIntent(pi)
            .addAction(0, "Konuş", talkPi)
            .addAction(0, "Durdur", stopPi)
            .build();
    }

    private void initTts() {
        tts = new TextToSpeech(getApplicationContext(), new TextToSpeech.OnInitListener() {
            @Override
            public void onInit(int status) {
                if (status != TextToSpeech.SUCCESS) { err = "Android sesi başlatılamadı"; return; }
                try {
                    int r = tts.setLanguage(new Locale("tr", "TR"));
                    if (r == TextToSpeech.LANG_MISSING_DATA || r == TextToSpeech.LANG_NOT_SUPPORTED)
                        err = "Android'de Türkçe ses paketi yok (Ayarlar > Dil > Metinden konuşmaya)";
                    tts.setSpeechRate((float) rate);
                    tts.setAudioAttributes(new AudioAttributes.Builder()
                        .setUsage(AudioAttributes.USAGE_ASSISTANCE_NAVIGATION_GUIDANCE)
                        .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build());
                    tts.setOnUtteranceProgressListener(new UtteranceProgressListener() {
                        @Override public void onStart(String id) { }
                        @Override public void onDone(String id) { if (id.startsWith("g")) playTts(id); else ended(id); }
                        @Override @SuppressWarnings("deprecation") public void onError(String id) { if (id.startsWith("g")) playTts(id); else ended(id); }
                        @Override public void onStop(String id, boolean interrupted) { if (!interrupted) ended(id); }
                    });
                    ttsReady = true;
                } catch (Exception e) {
                    err = "Ses ayarı hatası: " + e.getMessage();
                }
            }
        });
    }

    private void ended(String id) {
        if (id != null && id.equals(curUtt)) {
            speaking = false;
            speakingUrgent = false;
            speakUntil = 0;
            if (speaker != null) speaker.touch(nowMs());
        }
    }

    /* Önceden üretilmiş doğal ses kayıtları (Antalia ile üretildi, uygulamanın içinde: assets/public/voices). */
    private void loadClips() {
        try {
            String idx = readAsset("public/voices/index.txt");
            for (String ln : idx.split("\n")) {
                int k = ln.lastIndexOf('|');
                if (k > 0) clipMap.put(ln.substring(0, k), ln.substring(k + 1).trim());
            }
        } catch (Exception e) { }
    }

    /** Hazır doğal kayıt varsa onu, yoksa telefonun sesini kullanır. force: kullanıcı konuşurken bile söylenir (yalnızca acil durum). */
    private boolean sayAll(List<String> texts, boolean urgent, boolean force) {
        if (!force && isMuted()) return false;
        if (speakClips(texts, urgent)) { if (!force && isMuted()) { hush(); return false; } return true; }
        StringBuilder sb = new StringBuilder();
        for (String t : texts) { if (sb.length() > 0) sb.append(sb.charAt(sb.length() - 1) == '.' ? " " : ". "); sb.append(t); }
        boolean ok = speakNow(sb.toString(), urgent);
        if (ok && !force && isMuted()) { hush(); return false; }
        return ok;
    }

    private boolean speakClips(List<String> texts, boolean urgent) {
        if (clipMap.isEmpty()) return false;
        List<File> files = new ArrayList<File>();
        try {
            for (String t : texts) {
                String name = clipMap.get(t);
                if (name == null) return false;
                File f = new File(getCacheDir(), "v_" + name);
                if (!f.exists()) {
                    byte[] b = readAssetBytes("public/voices/" + name);
                    FileOutputStream o = new FileOutputStream(f);
                    try { o.write(b); } finally { o.close(); }
                }
                files.add(f);
            }
        } catch (Exception e) {
            return false;
        }
        try { if (tts != null) tts.stop(); } catch (Exception e) { }
        String id = "c" + (++uttSeq);
        synchronized (clipLock) {
            stopClipsLocked();
            curUtt = id;
            clipQueue.addAll(files);
            speaking = true;
            speakingUrgent = urgent;
            speakUntil = nowMs() + files.size() * 4500 + 1500;
            if (UmaySes.ready()) playEspLocked(id, files, urgent);
            else playNextLocked(id);
        }
        return true;
    }

    /** Dosyaları gözlük hoparlöründen çalar; hiç çalınamazsa telefona döner. */
    private void playEspLocked(final String id, final List<File> files, final boolean urgent) {
        clipQueue.clear();
        speakUntil += 3000;
        espSay = UmaySes.play(files, urgent, AudioAttributes.USAGE_ASSISTANCE_NAVIGATION_GUIDANCE, new UmaySes.Son() {
            @Override
            public void son(int r) {
                synchronized (clipLock) {
                    if (!id.equals(curUtt) || !speaking) return;
                    if (r != UmaySes.CALINAMADI) { ended(id); return; }
                    if (id.startsWith("c")) { clipQueue.addAll(files); playNextLocked(id); return; }
                }
                speakPhone(espText, urgent);
            }
        });
    }

    private File ttsFile(String id) { return new File(getCacheDir(), "ses_" + id + ".wav"); }

    /** Android sesi cümleyi dosyaya yazdı (ya da yazamadı): gözlükten çal. */
    private void playTts(String id) {
        final File f = ttsFile(id);
        synchronized (clipLock) {
            if (!id.equals(curUtt) || !speaking) { f.delete(); return; }
            List<File> one = new ArrayList<File>();
            one.add(f);
            speakUntil = nowMs() + espText.length() * 110 / Math.max(0.5, rate) + 1500;
            playEspLocked(id, one, speakingUrgent);
        }
    }

    private void cleanTts() {
        File[] l = getCacheDir().listFiles();
        if (l != null) for (File f : l) if (f.getName().startsWith("ses_g") && !f.getName().equals("ses_" + curUtt + ".wav")) f.delete();
    }

    private void stopClipsLocked() {
        clipQueue.clear();
        if (espSay != null) { espSay.cancel(); espSay = null; }
        if (mp != null) {
            try { mp.setOnCompletionListener(null); mp.setOnErrorListener(null); mp.stop(); } catch (Exception e) { }
            try { mp.release(); } catch (Exception e) { }
            mp = null;
        }
    }

    private void playNextLocked(final String id) {
        if (!id.equals(curUtt)) return;
        File f = clipQueue.poll();
        if (f == null) { ended(id); return; }
        try {
            MediaPlayer p = new MediaPlayer();
            p.setAudioAttributes(new AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_ASSISTANCE_NAVIGATION_GUIDANCE)
                .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build());
            p.setDataSource(f.getAbsolutePath());
            p.prepare();
            p.setOnCompletionListener(new MediaPlayer.OnCompletionListener() {
                @Override
                public void onCompletion(MediaPlayer m) {
                    synchronized (clipLock) {
                        try { m.release(); } catch (Exception e) { }
                        if (mp == m) mp = null;
                        playNextLocked(id);
                    }
                }
            });
            p.setOnErrorListener(new MediaPlayer.OnErrorListener() {
                @Override
                public boolean onError(MediaPlayer m, int what, int extra) {
                    synchronized (clipLock) {
                        try { m.release(); } catch (Exception e) { }
                        if (mp == m) mp = null;
                        clipQueue.clear();
                        ended(id);
                    }
                    return true;
                }
            });
            mp = p;
            p.start();
        } catch (Exception e) {
            clipQueue.clear();
            ended(id);
        }
    }

    private boolean speakNow(String text, boolean urgent) {
        if (!ttsReady || tts == null) return false;
        synchronized (clipLock) { stopClipsLocked(); }
        if (UmaySes.ready()) {
            try {
                tts.stop();
                String id = "g" + (++uttSeq);
                curUtt = id;
                espText = text;
                speaking = true;
                speakingUrgent = urgent;
                speakUntil = nowMs() + 4000 + text.length() * 30;       // önce üretim; çalma süresi playTts'te eklenir
                cleanTts();
                if (tts.synthesizeToFile(text, null, ttsFile(id), id) == TextToSpeech.SUCCESS) return true;
            } catch (Exception e) { }
        }
        return speakPhone(text, urgent);
    }

    private boolean speakPhone(String text, boolean urgent) {
        try {
            String id = "u" + (++uttSeq);
            curUtt = id;
            speaking = true;
            speakingUrgent = urgent;
            speakUntil = nowMs() + Math.max(1500, (text.length() * 95) / Math.max(0.5, rate) + 900);
            int r = tts.speak(text, TextToSpeech.QUEUE_FLUSH, null, id);
            if (r != TextToSpeech.SUCCESS) { speaking = false; speakingUrgent = false; return false; }
            return true;
        } catch (Exception e) {
            speaking = false;
            return false;
        }
    }

    boolean speakingNow() { return isSpeaking(); }

    private boolean isSpeaking() {
        if (speaking && nowMs() > speakUntil) { speaking = false; speakingUrgent = false; }
        return speaking;
    }

    /** Kullanıcı konuşurken servis susar. Süre 90 sn'dir; arayüz konuşma sürdükçe yeniler. */
    static void setMuted(boolean m) {
        boolean was = isMuted();
        mutedUntil = System.currentTimeMillis() + 90000;
        muted = m;
        UmayService s = inst;
        if (s == null) return;
        if (m && !was && !s.sosPending) s.hush();
        if (!m && s.speaker != null) s.speaker.touch(nowMs());          // komut biter bitmez söze girme
    }

    private void hush() {
        try { if (tts != null) tts.stop(); } catch (Exception e) { }
        synchronized (clipLock) { stopClipsLocked(); }
        speaking = false;
        speakingUrgent = false;
    }

    /** Tehdit modunu açar/kapatır. Açılınca o an görünen nesneler yeniden söylenir. */
    void setAlerts(final boolean on) {
        alerts = on;
        if (on && detExec != null) detExec.execute(new Runnable() {
            @Override public void run() { if (speaker != null) speaker.tracks.clear(); depthHits = 0; lastDepthText = ""; }
        });
        else if (!on && !isMuted()) hush();
    }

    private String readAsset(String path) throws Exception {
        return new String(readAssetBytes(path), "UTF-8");
    }

    private byte[] readAssetBytes(String path) throws Exception {
        InputStream in = getAssets().open(path);
        try {
            ByteArrayOutputStream bo = new ByteArrayOutputStream(1 << 20);
            byte[] buf = new byte[65536];
            int k;
            while ((k = in.read(buf)) > 0) bo.write(buf, 0, k);
            return bo.toByteArray();
        } finally {
            in.close();
        }
    }

    private void loadModel() throws Exception {
        JSONObject cfg = new JSONObject(readAsset("public/config.json"));
        JSONArray ca = cfg.getJSONArray("classes");
        classes = new UmaySpeaker.Cls[ca.length()];
        for (int i = 0; i < ca.length(); i++) {
            JSONObject o = ca.getJSONObject(i);
            UmaySpeaker.Cls c = new UmaySpeaker.Cls();
            c.tr = o.optString("tr", "");
            c.say = o.optBoolean("say", false);
            c.w = o.optDouble("w", 1);
            c.min = o.optDouble("min", 0);
            c.hits = o.optInt("hits", 0);
            c.floorFilter = o.optBoolean("floorFilter", false);
            c.color = o.optBoolean("color", false);
            classes[i] = c;
        }
        JSONArray sa = cfg.optJSONArray("strides");
        int[] strides = sa == null ? new int[] { 8, 16, 32 } : new int[sa.length()];
        if (sa != null) for (int i = 0; i < sa.length(); i++) strides[i] = sa.getInt(i);
        byte[] model = readAssetBytes("public/" + cfg.optString("model", "yolox_umay82.onnx"));
        detector = new UmayDetector(model, cfg.optInt("input", 416), classes.length, strides,
            cfg.optBoolean("bgr", true), cfg.optBoolean("scale255", true), cfg.optBoolean("rawDecode", true), classes);
        speaker = new UmaySpeaker(repSec * 1000, NEAR);
        try {            // derinlik modeli isteğe bağlı: dosya yoksa ya da açılamazsa yalnızca nesne algılama çalışır
            depth = new UmayDepth(readAssetBytes("public/depth_small.onnx"));
            depthInfo = "derinlik açık";
        } catch (Throwable e) { depth = null; depthInfo = "derinlik yok: " + e.getClass().getSimpleName(); }
        loadClips();
    }

    private void bindCamera() {
        if (stopped) return;
        try {
            final com.google.common.util.concurrent.ListenableFuture<ProcessCameraProvider> f = ProcessCameraProvider.getInstance(this);
            f.addListener(new Runnable() {
                @Override
                public void run() {
                    try {
                        provider = f.get();
                        provider.unbindAll();
                        ImageAnalysis analysis = new ImageAnalysis.Builder()
                            .setTargetResolution(new Size(640, 480))
                            .setBackpressureStrategy(ImageAnalysis.STRATEGY_KEEP_ONLY_LATEST)
                            .setOutputImageFormat(ImageAnalysis.OUTPUT_IMAGE_FORMAT_RGBA_8888)
                            .build();
                        analysis.setAnalyzer(camExec, new ImageAnalysis.Analyzer() {
                            @Override
                            public void analyze(@NonNull ImageProxy image) {
                                try { onFrame(image); }
                                catch (Throwable e) { err = "Algılama hatası: " + e; }
                                finally { image.close(); }
                            }
                        });
                        provider.bindToLifecycle(UmayService.this, CameraSelector.DEFAULT_BACK_CAMERA, analysis);
                        info = "çalışıyor";
                    } catch (Throwable e) {
                        err = "Kamera açılamadı: " + e;
                        info = "hata";
                        stopFromError();
                    }
                }
            }, ContextCompat.getMainExecutor(this));
        } catch (Throwable e) {
            err = "Kamera hatası: " + e;
            stopFromError();
        }
    }

    /** Görüntü kaynağı olarak gözlükteki ESP32-S3 kamerasını açar. */
    private void startEsp() {
        if (stopped) return;
        try {
            final UmayEspCam c = new UmayEspCam(this);
            esp = c;
            c.start();
            UmayNet.warm(this);
            info = "ESP32 bekleniyor";
            camExec.execute(new Runnable() {
                @Override
                public void run() { espLoop(c); }
            });
        } catch (Throwable e) {
            err = "ESP32 kamerası açılamadı: " + e;
            info = "hata";
            stopFromError();
        }
    }

    private void espLoop(UmayEspCam c) {
        boolean up = false, ever = false;
        double last = nowMs(), warnAt = nowMs() - 20000;      // ilk uyarı 10 sn sonra; tehdit modunda 30 sn'de bir
        boolean warned = false;
        long decodedAt = 0, cT0 = System.currentTimeMillis();
        int cN = 0;
        String pending = null;
        while (!stopped) {
            try {
                byte[] j = c.take(400);
                double now = nowMs();
                if (j != null) {
                    last = now;
                    if (!up) {
                        up = true;
                        err = "";
                        info = "çalışıyor (ESP32)";
                        pending = ever ? "Gözlük kamerası yeniden bağlandı." : "Gözlük kamerası bağlandı.";
                        ever = true;
                    }
                } else if (up && now - last > 3000) {         // görüntü yokken kullanıcı "engel yok" sanmasın
                    up = false;
                    warnAt = now;
                    fps = 0;
                    camFps = 0;
                    previewBoxes = "[]";
                    pending = "Dikkat, gözlük kamerasının bağlantısı koptu.";
                } else if (!up && now - warnAt > 30000 && (alerts || !warned)) {
                    warnAt = now;
                    warned = true;
                    pending = "Gözlük kamerasına bağlanılamıyor.";
                }
                if (!up) { info = "ESP32 bekleniyor"; err = c.state; }
                if (pending != null && !isMuted() && !sosPending) { speakInfo(pending); pending = null; }
                if (j == null) continue;
                long t = System.currentTimeMillis();
                cN++;
                if (t - cT0 >= 2000) { camFps = cN * 1000f / (t - cT0); cN = 0; cT0 = t; }
                boolean ui = t - previewWant < 1500;
                if (espRot == 0) {                            // ESP32'nin JPEG'i zaten hazır: küçültmeden, yeniden sıkıştırmadan kullan
                    if (ui) { previewJpeg = j; previewSeq++; }
                    if (wantSnap) { snapJpeg = j; wantSnap = false; }
                }
                boolean det = (ui || (alerts && !isMuted())) && !detBusy.get() && t - lastFrameAt >= 1000L / fpsLimit;
                if (!wantSnap && !det && !(ui && espRot != 0 && t - decodedAt >= 45)) continue;      // gereksiz kareyi çözme (pil)
                decodedAt = t;
                BitmapFactory.Options o = new BitmapFactory.Options();
                o.inPreferredConfig = Bitmap.Config.ARGB_8888;
                Bitmap b = BitmapFactory.decodeByteArray(j, 0, j.length, o);
                if (b == null) continue;                      // bozuk kare: atla
                int w = b.getWidth(), h = b.getHeight(), rb = b.getRowBytes();
                ByteBuffer px = ByteBuffer.allocate(rb * h);
                b.copyPixelsToBuffer(px);                     // ARGB_8888 bellekte R,G,B,A sırasındadır (CameraX çıktısıyla aynı)
                b.recycle();
                px.rewind();
                feed(px, rb, 4, w, h, espRot);
            } catch (InterruptedException e) {
                return;
            } catch (Throwable e) {
                err = "Algılama hatası: " + e;
            }
        }
    }

    private void stopFromError() {
        stopped = true;
        running = false;
        stopSelf();
    }

    /* ---------- ekrandaki canlı görüntü (yalnızca arayüz isterken üretilir) ---------- */
    static volatile long previewWant = 0;
    static volatile byte[] previewJpeg = null;
    static volatile int previewSeq = 0;
    static volatile String previewBoxes = "[]";
    private long lastPreview = 0;

    private void onFrame(ImageProxy image) throws Exception {
        ImageProxy.PlaneProxy p = image.getPlanes()[0];
        feed(p.getBuffer(), p.getRowStride(), p.getPixelStride(), image.getWidth(), image.getHeight(), image.getImageInfo().getRotationDegrees());
    }

    /** Ortak giriş: telefon kamerası ya da ESP32'den gelen RGBA kare. */
    private void feed(ByteBuffer buf, final int rs, final int ps, final int w, final int h, final int rot) throws Exception {
        final long now = System.currentTimeMillis();
        if (stopped) return;
        boolean ui = now - previewWant < 1500, prev = ui && !(useEsp && espRot == 0) && now - lastPreview >= (useEsp ? 45 : 80);
        boolean need = (alerts && !isMuted()) || ui;                    // kimse bakmıyor ve tehdit modu kapalıysa model çalışmaz (pil)
        boolean det = need && !(UmayTts.busy && (!alerts || isMuted())) && detector != null && speaker != null && now - lastFrameAt >= 1000L / fpsLimit && detBusy.compareAndSet(false, true);
        if (!wantSnap && !prev && !det) return;
        byte[] data;
        try {
            int len = buf.remaining();
            if (det) { if (detBuf == null || detBuf.length != len) detBuf = new byte[len]; data = detBuf; } else data = new byte[len];
            buf.get(data);
        } catch (RuntimeException e) { if (det) detBusy.set(false); throw e; }
        if (det) {
            lastFrameAt = now;
            final byte[] d = data;
            try {
                detExec.execute(new Runnable() {
                    @Override public void run() {
                        try { infer(d, rs, ps, w, h, rot); }
                        catch (Throwable e) { err = "Algılama hatası: " + e; }
                        finally { detBusy.set(false); }
                    }
                });
            } catch (RuntimeException e) { detBusy.set(false); }
        }
        if (wantSnap) {
            try { makeSnap(data, rs, ps, w, h, rot); } catch (Throwable e) { snapJpeg = new byte[0]; }
            wantSnap = false;
        }
        if (prev) {
            lastPreview = now;
            previewJpeg = small(data, rs, ps, w, h, rot, useEsp ? 640 : 360, useEsp ? 80 : 62);
            previewSeq++;
        }
    }

    private void infer(byte[] data, int rs, int ps, int w, int h, int rot) throws Exception {
        long now = System.currentTimeMillis(), t0 = System.nanoTime();
        int[] dims = new int[2];
        List<UmaySpeaker.Det> dets;
        synchronized (detLock) {                       // servis kapanırken model, çalışan bir çıkarım bitmeden kapatılmasın
            if (stopped || detector == null) return;
            dets = detector.detect(data, rs, ps, w, h, rot, thr, dims);
        }
        boxes(dets, dims[0], dims[1]);
        if (depth != null && alerts && !isMuted() && now - lastDepthAt >= 450) {
            lastDepthAt = now;
            try {
                synchronized (detLock) { if (!stopped && depth != null) depth.analyze(data, rs, ps, w, h, rot); }
                depthAdvice();
            } catch (Throwable e) { depthInfo = "derinlik hata: " + e.getClass().getSimpleName(); depth = null; }
        }
        ms = (int) ((System.nanoTime() - t0) / 1000000L);
        fpsN++;
        long tn = System.currentTimeMillis();
        if (fpsT0 == 0) fpsT0 = tn;
        if (tn - fpsT0 >= 2000) { fps = fpsN * 1000f / (tn - fpsT0); fpsN = 0; fpsT0 = tn; }
        handle(dets, dims[0], dims[1]);
    }

    private void boxes(List<UmaySpeaker.Det> dets, int fw, int fh) {
        try {
            JSONArray a = new JSONArray();
            for (UmaySpeaker.Det d : dets) {
                if (d.cls < 0 || d.cls >= classes.length || !classes[d.cls].say) continue;
                JSONObject o = new JSONObject();
                o.put("x", d.x1 / fw); o.put("y", d.y1 / fh); o.put("w", (d.x2 - d.x1) / fw); o.put("h", (d.y2 - d.y1) / fh);
                o.put("n", classes[d.cls].tr); o.put("s", Math.round(d.score * 100));
                o.put("near", UmaySpeaker.nearness(d, fw, fh) >= NEAR);
                a.put(o);
            }
            previewBoxes = a.toString();
        } catch (Exception e) { previewBoxes = "[]"; }
    }

    /** Dik duran, en çok maxW piksel genişliğinde küçük JPEG. */
    private byte[] small(byte[] d, int rowStride, int pix, int srcW, int srcH, int rot, int maxW, int q) {
        boolean swap = (rot % 180) != 0;
        int W = swap ? srcH : srcW, H = swap ? srcW : srcH, ow = Math.min(maxW, W), oh = Math.round(H * (float) ow / W);
        int[] px = new int[ow * oh];
        for (int y = 0; y < oh; y++) {
            int v = Math.min(H - 1, y * H / oh);
            for (int x = 0; x < ow; x++) {
                int u = Math.min(W - 1, x * W / ow), sx, sy;
                switch (rot) {
                    case 90: sx = v; sy = srcH - 1 - u; break;
                    case 180: sx = srcW - 1 - u; sy = srcH - 1 - v; break;
                    case 270: sx = srcW - 1 - v; sy = u; break;
                    default: sx = u; sy = v;
                }
                int o = sy * rowStride + sx * pix;
                px[y * ow + x] = 0xff000000 | ((d[o] & 0xff) << 16) | ((d[o + 1] & 0xff) << 8) | (d[o + 2] & 0xff);
            }
        }
        Bitmap b = Bitmap.createBitmap(px, ow, oh, Bitmap.Config.ARGB_8888);
        ByteArrayOutputStream bo = new ByteArrayOutputStream(32768);
        b.compress(Bitmap.CompressFormat.JPEG, q, bo);
        b.recycle();
        return bo.toByteArray();
    }

    private void handle(List<UmaySpeaker.Det> dets, int fw, int fh) {
        if (!alerts || isMuted()) return;
        double now = nowMs();
        List<UmaySpeaker.Cand> cands = UmaySpeaker.candidates(dets, classes, fw, fh, NEAR);
        speaker.repeatMs = repSec * 1000;
        List<UmaySpeaker.Cand> ready = speaker.update(cands, now);
        if (ready.isEmpty()) {
            if (cands.isEmpty() && !isSpeaking()) say = "Yol açık görünüyor";
            return;
        }
        boolean urgent = ready.get(0).urgent;
        if (isSpeaking() && !(urgent && !speakingUrgent)) return;
        int cnt = urgent ? 1 : Math.min(2, ready.size());
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < cnt; i++) {
            if (i > 0) sb.append(". ");
            sb.append(UmaySpeaker.phrase(ready.get(i)));
        }
        String text = sb.toString();
        say = text;
        List<String> list = new ArrayList<String>();
        for (int i = 0; i < cnt; i++) list.add(UmaySpeaker.phrase(ready.get(i)));
        String adv = sideAdvice(ready.get(0), cands);
        if (adv != null) { list.add(adv); text = text + ". " + adv; say = text; }
        if (sayAll(list, urgent, false)) {
            for (int i = 0; i < cnt; i++) speaker.markSaid(ready.get(i), now);
            if (urgent && vibrate) buzz();
        }
    }

    /** Önde yakın engel varsa hangi yanın boş olduğunu söyler (yalnızca yakın ve tam önde olanlar için). */
    private String sideAdvice(UmaySpeaker.Cand top, List<UmaySpeaker.Cand> cands) {
        if (top == null || !top.isNear || !"on".equals(top.dir)) return null;
        boolean left = false, right = false;
        for (UmaySpeaker.Cand c : cands) {
            if (!c.isNear) continue;
            if ("sol".equals(c.dir)) left = true;
            else if ("sag".equals(c.dir)) right = true;
        }
        if (!left && !right) return "Sağınız ve solunuz boş.";
        if (!left) return "Solunuz boş.";
        if (!right) return "Sağınız boş.";
        return "Her yan kapalı, durun.";
    }

    /** Derinlikten yön önerisi: önde yakın engel/duvar varsa hangi taraf açık söyler. */
    private void depthAdvice() {
        if (!alerts || isMuted() || depth == null || depth.lastMs <= 0) return;
        float l = depth.lane[0], c = depth.lane[1], r = depth.lane[2];
        final float NEARD = 0.80f, FAR = 0.60f;
        boolean blocked = c >= NEARD || depth.wall;
        depthHits = blocked ? depthHits + 1 : 0;
        depthInfo = String.format(java.util.Locale.US, "derinlik %dms  S%.2f O%.2f S%.2f%s", depth.lastMs, l, c, r, depth.wall ? " duvar" : "");
        if (depthHits < 2) return;
        long now = System.currentTimeMillis();
        if (now - lastDepthSayAt < 3500 || isSpeaking()) return;
        String text;
        boolean urgent = c >= 0.95f;
        float side = Math.min(l, r);
        if (side < FAR) text = (l < r ? "Sol" : "Sağ") + " tarafınız daha açık, o yöne kayın.";
        else text = depth.wall ? "Önünüzde duvar olabilir, durun." : "Önünüzde engel var, durun.";
        if (urgent && side >= FAR) text = "Durun, önünüz kapalı.";
        if (text.equals(lastDepthText) && now - lastDepthSayAt < 9000) return;        // aynı cümleyi art arda tekrarlama
        lastDepthText = text;
        lastDepthSayAt = now;
        say = text;
        List<String> one = new ArrayList<String>(); one.add(text);
        if (sayAll(one, urgent, false)) { if (urgent && vibrate) buzz(); }
    }

    /* ---------- acil durum (sallama), düşme algılama, pil uyarısı, konum paylaşımı ---------- */
    private boolean fallMode = false;
    private volatile boolean fallOn = true;
    private volatile boolean shakeOn = true;
    private final UmayShake shake = new UmayShake();
    private long fallPrefAt = 0;
    private long ffStart = 0, ffEnd = 0, impactAt = 0;
    private boolean freeFall = false;
    private double stillDev = 0;
    private Runnable shareRun;
    private long shareUntil = 0;
    private String shareNumber = "";

    private void startGuards() {
        try {
            sensM = (SensorManager) getSystemService(Context.SENSOR_SERVICE);
            Sensor acc = sensM == null ? null : sensM.getDefaultSensor(Sensor.TYPE_ACCELEROMETER);
            if (acc != null) {
                shakeL = new SensorEventListener() {
                    @Override public void onSensorChanged(SensorEvent e) {
                        double g = Math.sqrt(e.values[0] * e.values[0] + e.values[1] * e.values[1] + e.values[2] * e.values[2]);
                        long t = System.currentTimeMillis();
                        fallStep(g, t);
                        if (!shake.add(e.values[0], e.values[1], e.values[2], t)) return;
                        if (sosPending) cancelSos(true);
                        else if (shakeOn) startSosCountdown("Acil durum mesajı sekiz saniye içinde gönderilecek. İptal etmek için ekrandaki büyük düğmeye ya da bildirime dokunun.", 8000, false);
                    }
                    @Override public void onAccuracyChanged(Sensor s, int a) { }
                };
                sensM.registerListener(shakeL, acc, SensorManager.SENSOR_DELAY_GAME);
            }
        } catch (Throwable e) { }
        try {
            batR = new BroadcastReceiver() {
                @Override public void onReceive(Context c, Intent i) {
                    int level = i.getIntExtra(BatteryManager.EXTRA_LEVEL, -1), scale = i.getIntExtra(BatteryManager.EXTRA_SCALE, 100);
                    int st = i.getIntExtra(BatteryManager.EXTRA_STATUS, -1);
                    boolean ch = st == BatteryManager.BATTERY_STATUS_CHARGING || st == BatteryManager.BATTERY_STATUS_FULL;
                    int pct = scale > 0 ? level * 100 / scale : level;
                    if (ch || pct > 20) { bat15 = false; bat5 = false; return; }
                    if (pct <= 5 && !bat5) { bat5 = true; bat15 = true; speakLater("Pil yüzde beş. Hemen şarj edin."); }
                    else if (pct <= 15 && !bat15) { bat15 = true; speakLater("Pil yüzde on beş. Şarja takmanız önerilir."); }
                }
            };
            registerReceiver(batR, new IntentFilter(Intent.ACTION_BATTERY_CHANGED));
        } catch (Throwable e) { }
    }

    /** Düşme: serbest düşüş (g az) -> sert çarpma -> hareketsizlik. Sonra 15 sn içinde yanıt yoksa acil mesaj. */
    private void fallStep(double g, long t) {
        if (t - fallPrefAt > 5000) {
            fallPrefAt = t;
            android.content.SharedPreferences sp = getSharedPreferences("umay", Context.MODE_PRIVATE);
            fallOn = sp.getBoolean("fall", true);
            shakeOn = sp.getBoolean("shake", true);
        }
        if (sosPending || (impactAt == 0 && shake.isQuiet(t))) return;
        if (impactAt == 0 && !fallOn) return;
        if (impactAt != 0) {                                               // çarpma sonrası hareketsizlik izleme
            if (t - impactAt > 1500) stillDev = Math.max(stillDev, Math.abs(g - 9.81));
            if (t - impactAt > 4500) {
                boolean still = stillDev < 2.2;
                impactAt = 0; freeFall = false;
                if (still) startSosCountdown("Düşme algılandı. İyiyseniz telefonu sallayın ya da bildirime dokunun. On beş saniye sonra acil mesaj gönderilecek.", 15000, true);
            }
            return;
        }
        if (g < 3.0) {
            if (ffStart == 0) ffStart = t;
            if (t - ffStart >= 180) { freeFall = true; ffEnd = t; }
        } else {
            ffStart = 0;
            if (freeFall && t - ffEnd < 1000 && g > 24.0) { impactAt = t; stillDev = 0; }
            if (t - ffEnd > 1000) freeFall = false;
        }
    }

    private void speakInfo(String text) {
        say = text;
        List<String> one = new ArrayList<String>(); one.add(text);
        sayAll(one, true, true);
    }

    /** Pil uyarısı gibi bekleyebilecek bilgiler: kullanıcı konuşuyorsa sonra söylenir. */
    private void speakLater(final String text) {
        if (stopped) return;
        if (isMuted() || isSpeaking()) { mainH.postDelayed(new Runnable() { @Override public void run() { speakLater(text); } }, 3000); return; }
        speakInfo(text);
    }

    private void startSosCountdown(String prompt, long delayMs, boolean fall) {
        if (sosPending) return;
        if (UmaySos.contactNumber(this).isEmpty()) {
            long now = System.currentTimeMillis();
            shake.quiet(now, 20000);
            if (!isMuted() && shake.noContactDue(now)) speakInfo("Acil durum kişisi ayarlı değil. Belirlemek için, acil durum kişisini belirle deyin.");      // takılıp durmasın: on dakikada en çok bir kez
            return;
        }
        sosPending = true;
        shake.quiet(System.currentTimeMillis(), 2500);               // hâlâ süren aynı sallama iptal sayılmasın
        fallMode = fall;
        buzz();
        speakInfo(prompt);
        try {
            Intent ci = new Intent(this, UmayService.class);
            ci.setAction("SOS_CANCEL");
            PendingIntent cp = PendingIntent.getService(this, 3, ci, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
            Notification n = new NotificationCompat.Builder(this, CH)
                .setContentTitle(fall ? "Düşme algılandı" : "Acil durum mesajı gönderiliyor")
                .setContentText((delayMs / 1000) + " saniye içinde gidecek. İyiyseniz dokunun.")
                .setSmallIcon(getApplicationInfo().icon)
                .setPriority(NotificationCompat.PRIORITY_HIGH)
                .setContentIntent(cp)
                .addAction(0, fall ? "İyiyim" : "İptal", cp)
                .setAutoCancel(true)
                .build();
            NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null) nm.notify(NOTIF_ID + 1, n);
        } catch (Throwable e) { }
        sosRun = new Runnable() {
            @Override public void run() {
                sosPending = false;
                shake.quiet(System.currentTimeMillis(), 60000);
                final boolean wasFall = fallMode;
                try { NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE); if (nm != null) nm.cancel(NOTIF_ID + 1); } catch (Throwable e) { }
                workExec.execute(new Runnable() {
                    @Override public void run() {
                        final int code = UmaySos.send(UmayService.this, wasFall ? "UMAY ACİL DURUM: Düşme algılandı ve yanıt alınamadı. Yardıma ihtiyacım olabilir." : "UMAY ACİL DURUM: Yardıma ihtiyacım var.");
                        mainH.post(new Runnable() {
                            @Override public void run() {
                                if (code == 0) speakInfo("Acil durum mesajı gönderildi.");
                                else speakInfo("Acil durum mesajı gönderilemedi. Lütfen telefonu kontrol edin.");
                            }
                        });
                    }
                });
            }
        };
        mainH.postDelayed(sosRun, delayMs);
    }

    /** Arayüzdeki büyük düğme ya da "iptal" sözü. Geri sayım yoksa false. */
    static boolean cancelPendingSos() {
        final UmayService s = inst;
        if (s == null || !s.sosPending) return false;
        s.mainH.post(new Runnable() { @Override public void run() { s.cancelSos(true); } });
        return true;
    }

    private void cancelSos(boolean speak) {
        if (!sosPending) return;
        sosPending = false;
        shake.quiet(System.currentTimeMillis(), 20000);
        if (sosRun != null) mainH.removeCallbacks(sosRun);
        try { NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE); if (nm != null) nm.cancel(NOTIF_ID + 1); } catch (Throwable e) { }
        if (speak) speakInfo("Acil durum iptal edildi.");
    }

    /** Konum paylaşımı. channel "wa": WhatsApp ile 10 dakikada bir (en çok minutes dakika). "sms": tek seferlik SMS (ücretli olduğu için tekrarlanmaz). */
    void startShare(String number, int minutes, String channel) {
        stopShare();
        shareNumber = number;
        if ("sms".equals(channel)) {
            workExec.execute(new Runnable() { @Override public void run() { UmaySos.sendShare(UmayService.this, shareNumber); } });
            return;
        }
        shareUntil = System.currentTimeMillis() + minutes * 60000L;
        shareRun = new Runnable() {
            @Override public void run() {
                if (System.currentTimeMillis() > shareUntil || stopped) { stopShare(); return; }
                workExec.execute(new Runnable() {
                    @Override public void run() { UmayWa.send(UmayService.this, shareNumber, UmaySos.shareText(UmayService.this)); }
                });
                mainH.postDelayed(this, 10 * 60000L);
            }
        };
        mainH.post(shareRun);
    }

    void stopShare() {
        if (shareRun != null) mainH.removeCallbacks(shareRun);
        shareRun = null; shareUntil = 0;
    }

    /* ---------- adım adım yürüyüş navigasyonu ---------- */
    private volatile UmayNav nav = null;
    private UmayRoute.Place navTo = null;
    private LocationListener navL;
    private SensorEventListener navS;
    private volatile double camHeading = Double.NaN;
    private volatile float navAcc = -1;
    private volatile long navFixAt = 0;
    private long gpsAt = 0;
    private double decl = 0;
    private boolean declSet = false;

    /** Rota hazırsa rehberliği başlatır. Ana iş parçacığında çağrılmalı. */
    void navStart(UmayNav.Route r, UmayRoute.Place to) {
        navStop();
        navTo = to;
        nav = new UmayNav(r);
        navFixAt = 0; navAcc = -1; gpsAt = 0;
        try { promote(); } catch (Exception e) { }
        final LocationManager lm = (LocationManager) getSystemService(Context.LOCATION_SERVICE);
        navL = new LocationListener() {
            @Override public void onLocationChanged(Location l) { navFix(l); }
            @Override public void onStatusChanged(String s, int i, android.os.Bundle b) { }
            @Override public void onProviderEnabled(String s) { }
            @Override public void onProviderDisabled(String s) { }
        };
        try {
            for (String pr : new String[] { LocationManager.GPS_PROVIDER, LocationManager.NETWORK_PROVIDER })
                if (lm.getAllProviders().contains(pr)) lm.requestLocationUpdates(pr, 1000, 0, navL, Looper.getMainLooper());
        } catch (SecurityException e) { err = "Konum izni yok"; }
        Sensor rv = sensM == null ? null : sensM.getDefaultSensor(Sensor.TYPE_ROTATION_VECTOR);
        if (rv != null) {
            navS = new SensorEventListener() {
                final float[] m = new float[9], q = new float[9], o = new float[3];
                @Override public void onSensorChanged(SensorEvent e) {
                    SensorManager.getRotationMatrixFromVector(m, e.values);
                    if (Math.abs(m[8]) > 0.8) { camHeading = Double.NaN; return; }          // telefon yatay: kameranın yönü anlamsız
                    SensorManager.remapCoordinateSystem(m, SensorManager.AXIS_X, SensorManager.AXIS_Z, q);
                    SensorManager.getOrientation(q, o);
                    camHeading = (Math.toDegrees(o[0]) + decl + 720) % 360;
                }
                @Override public void onAccuracyChanged(Sensor s, int a) { }
            };
            sensM.registerListener(navS, rv, SensorManager.SENSOR_DELAY_UI);
        }
    }

    void navStop() {
        nav = null; navTo = null;
        try { if (navL != null) ((LocationManager) getSystemService(Context.LOCATION_SERVICE)).removeUpdates(navL); } catch (Exception e) { }
        try { if (navS != null && sensM != null) sensM.unregisterListener(navS); } catch (Exception e) { }
        navL = null; navS = null; camHeading = Double.NaN; declSet = false;
    }

    private void navFix(final Location l) {
        final UmayNav n = nav;
        if (n == null || stopped) return;
        long now = System.currentTimeMillis();
        if (LocationManager.GPS_PROVIDER.equals(l.getProvider())) gpsAt = now;
        else if (now - gpsAt < 10000) return;                               // GPS varken ağ konumuyla zıplama
        if (!declSet) { declSet = true; decl = new GeomagneticField((float) l.getLatitude(), (float) l.getLongitude(), (float) l.getAltitude(), now).getDeclination(); }
        navAcc = l.hasAccuracy() ? l.getAccuracy() : 25;
        navFixAt = now;
        double hd = l.hasSpeed() && l.getSpeed() > 0.9 && l.hasBearing() ? l.getBearing() : camHeading;
        UmayNav.Out o = n.update(l.getLatitude(), l.getLongitude(), navAcc, now, hd);
        if (o == null) return;
        if ("reroute".equals(o.kind)) { reroute(n, o, l); return; }
        if (isMuted() || (isSpeaking() && !(o.urgent && !speakingUrgent))) return;      // sonraki konumda güncel haliyle yeniden denenir
        if (!sayAll(o.texts, o.urgent, false)) return;
        say = join(o.texts);
        n.said(o, now);
        if (o.urgent && vibrate) buzz();
        if ("arrive".equals(o.kind)) navStop();
    }

    private static String join(List<String> l) {
        StringBuilder sb = new StringBuilder();
        for (String t : l) { if (sb.length() > 0) sb.append(' '); sb.append(t); }
        return sb.toString();
    }

    private void reroute(final UmayNav n, UmayNav.Out o, final Location l) {
        final UmayRoute.Place to = navTo;
        if (to == null) return;
        n.said(o, System.currentTimeMillis());
        sayAll(o.texts, false, false);
        say = join(o.texts);
        navExec.execute(new Runnable() {
            @Override public void run() {
                UmayNav.Route r = null;
                try { r = UmayRoute.walk(l.getLatitude(), l.getLongitude(), to.lat, to.lon); } catch (Exception e) { }
                final UmayNav.Route rr = r;
                mainH.post(new Runnable() {
                    @Override public void run() {
                        if (nav != n) return;                              // bu arada kapatıldı ya da değişti
                        if (rr != null) nav = new UmayNav(rr);
                        else { n.rerouteFailed(); List<String> t = new ArrayList<String>(); t.add("Yeni yol bulamadım, geldiğiniz yöne dönün."); sayAll(t, false, false); }
                    }
                });
            }
        });
    }

    /** Arayüz için durum; navigasyon kapalıysa null. */
    static JSONObject navStatus() {
        UmayService s = inst;
        UmayNav n = s == null ? null : s.nav;
        if (n == null) return null;
        try {
            JSONObject o = new JSONObject();
            UmayRoute.Place t = s.navTo;
            o.put("name", t == null ? "" : t.name);
            o.put("remain", Math.round(n.remain)); o.put("toNext", Math.round(Math.max(0, n.toNext))); o.put("total", Math.round(n.r.total));
            o.put("eta", Math.round(n.remain / 1.1)); o.put("mod", n.nextMod()); o.put("action", n.nextAction()); o.put("street", n.nextStreet());
            o.put("acc", s.navFixAt == 0 ? -1 : Math.round(s.navAcc)); o.put("fixAge", s.navFixAt == 0 ? -1 : System.currentTimeMillis() - s.navFixAt);
            return o;
        } catch (Exception e) { return null; }
    }
    static List<String> navSummary() {
        UmayService s = inst;
        UmayNav n = s == null ? null : s.nav;
        return n == null ? null : n.summary();
    }

    boolean sharing() { return shareRun != null && System.currentTimeMillis() < shareUntil; }

    /** Çalışırken ayar değişikliği (sesle "daha yavaş konuş" vb.). */
    void tune(float t, int rep, int fps, float r, boolean vib) {
        thr = t; repSec = rep; fpsLimit = Math.max(1, fps); rate = r; vibrate = vib;
        try { if (tts != null) tts.setSpeechRate(r); } catch (Exception e) { }
    }

    /** Anlık kare -> JPEG (en uzun kenar 960 px). Yapay zekaya görüntü göndermek için. */
    private void makeSnap(byte[] d, int rowStride, int pix, int w, int h, int rot) {
        int[] px = new int[w * h];
        for (int y = 0; y < h; y++) {
            int ro = y * rowStride;
            for (int x = 0; x < w; x++) {
                int o = ro + x * pix;
                px[y * w + x] = 0xff000000 | ((d[o] & 0xff) << 16) | ((d[o + 1] & 0xff) << 8) | (d[o + 2] & 0xff);
            }
        }
        Bitmap b = Bitmap.createBitmap(px, w, h, Bitmap.Config.ARGB_8888);
        float sc = Math.min(1f, 960f / Math.max(w, h));
        Matrix m = new Matrix();
        m.postRotate(rot);
        m.postScale(sc, sc);
        Bitmap r = Bitmap.createBitmap(b, 0, 0, w, h, m, true);
        java.io.ByteArrayOutputStream bo = new java.io.ByteArrayOutputStream();
        r.compress(Bitmap.CompressFormat.JPEG, 78, bo);
        snapJpeg = bo.toByteArray();
        if (r != b) r.recycle();
        b.recycle();
    }

    private void buzz() {
        try {
            Vibrator v = (Vibrator) getSystemService(Context.VIBRATOR_SERVICE);
            if (v == null) return;
            if (Build.VERSION.SDK_INT >= 26) v.vibrate(VibrationEffect.createWaveform(new long[] { 0, 120, 60, 120 }, -1));
            else v.vibrate(new long[] { 0, 120, 60, 120 }, -1);
        } catch (Exception e) { }
    }

    @Override
    public void onDestroy() {
        stopped = true;
        running = false;
        info = "durdu";
        alerts = false;
        previewJpeg = null;
        navStop();
        try { if (sensM != null && shakeL != null) sensM.unregisterListener(shakeL); } catch (Throwable e) { }
        try { if (batR != null) unregisterReceiver(batR); } catch (Throwable e) { }
        if (sosRun != null) mainH.removeCallbacks(sosRun);
        stopShare();
        inst = null;
        try { if (provider != null) provider.unbindAll(); } catch (Exception e) { }
        try { if (esp != null) esp.close(); } catch (Exception e) { }
        UmayNet.release(this);
        camFps = 0;
        try { if (tts != null) { tts.stop(); tts.shutdown(); } } catch (Exception e) { }
        synchronized (clipLock) { stopClipsLocked(); }
        synchronized (detLock) {
            try { if (depth != null) depth.close(); } catch (Exception e) { }
            depth = null;
            try { if (detector != null) detector.close(); } catch (Exception e) { }
            detector = null;
        }
        try { if (wl != null && wl.isHeld()) wl.release(); } catch (Exception e) { }
        if (camExec != null) camExec.shutdown();
        if (workExec != null) workExec.shutdown();
        if (detExec != null) detExec.shutdown();
        if (navExec != null) navExec.shutdown();
        super.onDestroy();
    }

    @Nullable
    @Override
    public IBinder onBind(@NonNull Intent intent) {
        return super.onBind(intent);
    }
}
