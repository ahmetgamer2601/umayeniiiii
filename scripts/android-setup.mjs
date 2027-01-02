// Android projesine izinleri, dikey yönü ve yerel UMAY eklentisini ekler (tekrar çalıştırılabilir).
import { readFileSync, writeFileSync, mkdirSync, copyFileSync, existsSync } from 'node:fs';
const p = 'android/app/src/main/AndroidManifest.xml';
let m = readFileSync(p, 'utf8');
const perms = [
  'android.permission.CAMERA', 'android.permission.RECORD_AUDIO', 'android.permission.MODIFY_AUDIO_SETTINGS', 'android.permission.VIBRATE',
  'android.permission.READ_CONTACTS', 'android.permission.CALL_PHONE', 'android.permission.SEND_SMS', 'com.android.alarm.permission.SET_ALARM',
  'android.permission.FOREGROUND_SERVICE', 'android.permission.FOREGROUND_SERVICE_CAMERA', 'android.permission.POST_NOTIFICATIONS', 'android.permission.WAKE_LOCK',
  'android.permission.ACCESS_FINE_LOCATION', 'android.permission.ACCESS_COARSE_LOCATION', 'android.permission.FOREGROUND_SERVICE_LOCATION',
  'android.permission.INTERNET', 'android.permission.ACCESS_NETWORK_STATE', 'android.permission.CHANGE_NETWORK_STATE', 'android.permission.ACCESS_WIFI_STATE'   // ESP32 kamerası
];
let add = '';
for (const perm of perms) if (!m.includes(perm)) add += `    <uses-permission android:name="${perm}" />\n`;
if (!m.includes('android.hardware.camera')) add += '    <uses-feature android:name="android.hardware.camera" android:required="false" />\n';
if (!m.includes('android.hardware.telephony')) add += '    <uses-feature android:name="android.hardware.telephony" android:required="false" />\n';
// Android 11+: diğer uygulamaları ve konuşma tanıma servisini görebilmek için
if (!m.includes('<queries>')) add += `    <queries>
        <intent><action android:name="android.intent.action.MAIN" /><category android:name="android.intent.category.LAUNCHER" /></intent>
        <intent><action android:name="android.speech.RecognitionService" /></intent>
        <intent><action android:name="android.intent.action.TTS_SERVICE" /></intent>
    </queries>
`;
if (add) m = m.replace('</manifest>', add + '</manifest>');
if (!m.includes('.UmayService')) m = m.replace('</application>', '    <service android:name=".UmayService" android:exported="false" android:foregroundServiceType="camera|location" />\n    </application>');
if (!m.includes('.UmayNotifService')) m = m.replace('</application>', `    <service android:name=".UmayNotifService" android:exported="true" android:label="@string/umay_access_label" android:permission="android.permission.BIND_NOTIFICATION_LISTENER_SERVICE">
            <intent-filter><action android:name="android.service.notification.NotificationListenerService" /></intent-filter>
        </service>
    </application>`);
if (!m.includes('.UmayAccessService')) m = m.replace('</application>', `    <service android:name=".UmayAccessService" android:exported="true" android:label="@string/umay_access_label" android:permission="android.permission.BIND_ACCESSIBILITY_SERVICE">
            <intent-filter><action android:name="android.accessibilityservice.AccessibilityService" /></intent-filter>
            <meta-data android:name="android.accessibilityservice" android:resource="@xml/umay_accessibility" />
        </service>
    </application>`);
if (!m.includes('android:screenOrientation')) m = m.replace('<activity', '<activity\n            android:screenOrientation="portrait"');
// Kişisel veriler (acil kişi, kayıtlı yerler, komut kaydı) bulut yedeğine gitmesin; şifresiz bağlantı kapalı
m = m.replace(/android:allowBackup="true"/, 'android:allowBackup="false"');
if (!m.includes('usesCleartextTraffic')) m = m.replace('<application', '<application\n        android:usesCleartextTraffic="false"');
writeFileSync(p, m);
console.log('AndroidManifest güncellendi');

const dir = 'android/app/src/main/java/com/umay/gozluk';
if (!existsSync(dir)) throw new Error('Java klasörü yok: ' + dir + ' (appId com.umay.gozluk olmalı)');
copyFileSync('native/UmayNativePlugin.java', dir + '/UmayNativePlugin.java');
copyFileSync('native/MainActivity.java', dir + '/MainActivity.java');
for (const f of ['UmayAccessService', 'UmayDepth', 'UmaySos', 'UmayWa', 'UmayNotifService', 'UmayService', 'UmayDetector', 'UmaySpeaker', 'UmayVad', 'UmayNav', 'UmayRoute', 'UmayTts', 'UmayMjpeg', 'UmayEspCam', 'UmayEspLink', 'UmaySes', 'UmayNet', 'UmayShake']) copyFileSync('native/' + f + '.java', dir + '/' + f + '.java');
console.log('Yerel eklenti kopyalandı');

// Gradle: ONNX Runtime, CameraX, servis yaşam döngüsü; ONNX Runtime en az Android 7 (API 24) ister
const gv = 'android/variables.gradle';
let v = readFileSync(gv, 'utf8');
v = v.replace(/minSdkVersion\s*=\s*\d+/, 'minSdkVersion = 24');
writeFileSync(gv, v);
const gp = 'android/app/build.gradle';
let g = readFileSync(gp, 'utf8');
if (!g.includes('onnxruntime-android')) {
  const deps = `dependencies {
    implementation "com.microsoft.onnxruntime:onnxruntime-android:1.16.3"
    implementation "androidx.camera:camera-core:1.3.4"
    implementation "androidx.camera:camera-camera2:1.3.4"
    implementation "androidx.camera:camera-lifecycle:1.3.4"
    implementation "androidx.lifecycle:lifecycle-service:2.7.0"
    implementation "com.google.guava:listenablefuture:1.0"`;
  g = g.replace(/dependencies\s*\{/, deps);
  writeFileSync(gp, g);
}
console.log('Gradle bağımlılıkları eklendi');

// Erişilebilirlik servisi tanımı ve etiketi
mkdirSync('android/app/src/main/res/xml', { recursive: true });
writeFileSync('android/app/src/main/res/xml/umay_accessibility.xml', `<?xml version="1.0" encoding="utf-8"?>
<accessibility-service xmlns:android="http://schemas.android.com/apk/res/android"
    android:accessibilityEventTypes="typeWindowStateChanged|typeWindowContentChanged"
    android:accessibilityFeedbackType="feedbackGeneric"
    android:accessibilityFlags="flagRetrieveInteractiveWindows|flagReportViewIds|flagIncludeNotImportantViews|flagRequestFilterKeyEvents"
    android:canRequestFilterKeyEvents="true"
    android:canRetrieveWindowContent="true"
    android:notificationTimeout="100"
    android:description="@string/umay_access_desc" />
`);
const sp = 'android/app/src/main/res/values/umay_strings.xml';
writeFileSync(sp, `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <string name="umay_access_label">UMAY Sesli Yönetim</string>
    <string name="umay_access_desc">UMAY, sesli komutlarınızla diğer uygulamalarda dokunma, yazma ve kaydırma yapar. Şifre alanlarına yazmaz.</string>
</resources>
`);
console.log('Erişilebilirlik servisi eklendi');
