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
import android.hardware.Sensor;
import android.hardware.SensorEvent;
import android.hardware.SensorEventListener;
import android.hardware.SensorManager;
import android.os.BatteryManager;
import android.os.Handler;
import android.os.Looper;
import android.graphics.Bitmap;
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
import java.util.Arrays;
import java.util.HashMap;
import java.util.LinkedList;
import java.util.List;
import java.util.Map;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** Ekran kapalıyken de çalışan algılama servisi: kamera (CameraX) + YOLOX (ONNX Runtime) + Android Türkçe sesi. */
public class UmayService extends LifecycleService {

    static volatile boolean running = false;
    static volatile String say = "";
    static volatile String err = "";
    static volatile String info = "";
    static volatile int ms = 0;
    static volatile float fps = 0;
    static volatile boolean muted = false;
    static UmayService inst = null;

    private static final String CH = "umay_service";
    private static final int NOTIF_ID = 4711;
    private static final double NEAR = 0.5;

    private ExecutorService camExec, workExec;
    private ProcessCameraProvider provider;
    private UmayDetector detector;
    private UmaySpeaker speaker;
    private UmayDepth depth;
    private long lastDepthAt = 0, lastDepthSayAt = 0;
    private int depthHits = 0;
    static volatile String depthInfo = "";
    private final Handler mainH = new Handler(Looper.getMainLooper());
    private SensorManager sensM;
    private SensorEventListener shakeL;
    private int shakeN = 0;
    private long shakeFirst = 0, shakeLast = 0;
    volatile boolean wantSnap = false;
    volatile byte[] snapJpeg = null;
    private boolean sosPending = false;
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

    private static double nowMs() {
        return System.nanoTime() / 1e6;
    }

    @Override
    public void onCreate() {
        super.onCreate();
        inst = this;
        camExec = Executors.newSingleThreadExecutor();
        workExec = Executors.newSingleThreadExecutor();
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
            Notification n = buildNotification();
            if (Build.VERSION.SDK_INT >= 30) {
                int ft = ServiceInfo.FOREGROUND_SERVICE_TYPE_CAMERA;
                if (UmaySos.hasLoc(this)) ft |= ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION;
                startForeground(NOTIF_ID, n, ft);
            }
            else startForeground(NOTIF_ID, n);
        } catch (Exception e) {
            err = "Servis başlatılamadı: " + e.getMessage();
            stopSelf();
            return START_NOT_STICKY;
        }
        if (running) return START_NOT_STICKY;
        running = true;
        stopped = false;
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
                        public void run() { bindCamera(); }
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
            .setContentText("Çevrenizi izliyor, ekran kapalıyken de uyarır.")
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
                        @Override public void onDone(String id) { ended(id); }
                        @Override @SuppressWarnings("deprecation") public void onError(String id) { ended(id); }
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
            playNextLocked(id);
        }
        return true;
    }

    private void stopClipsLocked() {
        clipQueue.clear();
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

    private void speakReady() {
        if (!speakClips(Arrays.asList("UMAY hazır"), false)) speakNow("UMAY hazır", false);
    }

    private boolean speakNow(String text, boolean urgent) {
        if (!ttsReady || tts == null) return false;
        synchronized (clipLock) { stopClipsLocked(); }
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

    private boolean isSpeaking() {
        if (speaking && nowMs() > speakUntil) { speaking = false; speakingUrgent = false; }
        return speaking;
    }

    void onMute(boolean m) {
        muted = m;
        if (m) {
            try { if (tts != null) tts.stop(); } catch (Exception e) { }
            synchronized (clipLock) { stopClipsLocked(); }
            speaking = false;
            speakingUrgent = false;
        }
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
                        speakReady();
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

    private void stopFromError() {
        stopped = true;
        running = false;
        stopSelf();
    }

    private void onFrame(ImageProxy image) throws Exception {
        long now = System.currentTimeMillis();
        if (stopped || detector == null || speaker == null) return;
        if (wantSnap) {
            try {
                ImageProxy.PlaneProxy sp = image.getPlanes()[0];
                ByteBuffer sb = sp.getBuffer();
                byte[] sd = new byte[sb.remaining()];
                sb.get(sd);
                makeSnap(sd, sp.getRowStride(), sp.getPixelStride(), image.getWidth(), image.getHeight(), image.getImageInfo().getRotationDegrees());
            } catch (Throwable e) { snapJpeg = new byte[0]; }
            wantSnap = false;
        }
        if (now - lastFrameAt < 1000L / fpsLimit) return;
        lastFrameAt = now;
        long t0 = System.nanoTime();
        ImageProxy.PlaneProxy p = image.getPlanes()[0];
        ByteBuffer buf = p.getBuffer();
        byte[] data = new byte[buf.remaining()];
        buf.get(data);
        int[] dims = new int[2];
        List<UmaySpeaker.Det> dets;
        synchronized (detLock) {                       // servis kapanırken model, çalışan bir çıkarım bitmeden kapatılmasın
            if (stopped || detector == null) return;
            dets = detector.detect(data, p.getRowStride(), p.getPixelStride(), image.getWidth(), image.getHeight(),
                image.getImageInfo().getRotationDegrees(), thr, dims);
        }
        if (depth != null && now - lastDepthAt >= 450) {
            lastDepthAt = now;
            try {
                synchronized (detLock) {
                    if (!stopped && depth != null) depth.analyze(data, p.getRowStride(), p.getPixelStride(), image.getWidth(), image.getHeight(), image.getImageInfo().getRotationDegrees());
                }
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

    private void handle(List<UmaySpeaker.Det> dets, int fw, int fh) {
        if (muted) return;
        double now = nowMs();
        List<UmaySpeaker.Cand> cands = UmaySpeaker.candidates(dets, classes, fw, fh, NEAR);
        speaker.repeatMs = repSec * 1000;
        List<UmaySpeaker.Cand> ready = speaker.update(cands, now);
        if (ready.isEmpty()) {
            if (cands.isEmpty() && !isSpeaking()) say = "Dinleniyor…";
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
        if (speakClips(list, urgent) || speakNow(text, urgent)) {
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
        if (muted || depth == null || depth.lastMs <= 0) return;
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
        lastDepthSayAt = now;
        say = text;
        List<String> one = new ArrayList<String>(); one.add(text);
        if (speakClips(one, urgent) || speakNow(text, urgent)) { if (urgent && vibrate) buzz(); }
    }

    /* ---------- acil durum (sallama), düşme algılama, pil uyarısı, konum paylaşımı ---------- */
    private boolean fallMode = false;
    private volatile boolean fallOn = true;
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
                        if (g < 30.0) return;                              // ~3g: yürüme/koşmadan belirgin şekilde güçlü sallama
                        if (t - shakeLast < 180) return;
                        shakeLast = t;
                        if (t - shakeFirst > 2200) { shakeFirst = t; shakeN = 0; }
                        if (++shakeN >= 4) { shakeN = 0; shakeFirst = 0; if (sosPending) cancelSos(true); else startSosCountdown("Acil durum mesajı sekiz saniye içinde gönderilecek. İptal etmek için bildirime dokunun.", 8000, false); }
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
                    if (pct <= 5 && !bat5) { bat5 = true; bat15 = true; speakInfo("Pil yüzde beş. Hemen şarj edin."); }
                    else if (pct <= 15 && !bat15) { bat15 = true; speakInfo("Pil yüzde on beş. Şarja takmanız önerilir."); }
                }
            };
            registerReceiver(batR, new IntentFilter(Intent.ACTION_BATTERY_CHANGED));
        } catch (Throwable e) { }
    }

    /** Düşme: serbest düşüş (g az) -> sert çarpma -> hareketsizlik. Sonra 15 sn içinde yanıt yoksa acil mesaj. */
    private void fallStep(double g, long t) {
        if (t - fallPrefAt > 5000) { fallPrefAt = t; fallOn = getSharedPreferences("umay", Context.MODE_PRIVATE).getBoolean("fall", true); }
        if (sosPending) return;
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
            if (t - ffStart >= 120) { freeFall = true; ffEnd = t; }
        } else {
            ffStart = 0;
            if (freeFall && t - ffEnd < 1000 && g > 24.0) { impactAt = t; stillDev = 0; }
            if (t - ffEnd > 1000) freeFall = false;
        }
    }

    private void speakInfo(String text) {
        say = text;
        List<String> one = new ArrayList<String>(); one.add(text);
        if (!speakClips(one, true)) speakNow(text, true);
    }

    private void startSosCountdown(String prompt, long delayMs, boolean fall) {
        if (sosPending) return;
        if (UmaySos.contactNumber(this).isEmpty()) { speakInfo("Acil durum kişisi ayarlı değil. UMAY uygulamasından belirleyin."); return; }
        sosPending = true;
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

    private void cancelSos(boolean speak) {
        if (!sosPending) return;
        sosPending = false;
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
        try { if (sensM != null && shakeL != null) sensM.unregisterListener(shakeL); } catch (Throwable e) { }
        try { if (batR != null) unregisterReceiver(batR); } catch (Throwable e) { }
        if (sosRun != null) mainH.removeCallbacks(sosRun);
        stopShare();
        inst = null;
        try { if (provider != null) provider.unbindAll(); } catch (Exception e) { }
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
        super.onDestroy();
    }

    @Nullable
    @Override
    public IBinder onBind(@NonNull Intent intent) {
        return super.onBind(intent);
    }
}
