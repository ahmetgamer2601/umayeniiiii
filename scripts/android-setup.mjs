// Android projesine izinleri, dikey yönü ve yerel UMAY eklentisini ekler (tekrar çalıştırılabilir).
import { readFileSync, writeFileSync, mkdirSync, copyFileSync, existsSync } from 'node:fs';
const p = 'android/app/src/main/AndroidManifest.xml';
let m = readFileSync(p, 'utf8');
const perms = [
  'android.permission.CAMERA', 'android.permission.RECORD_AUDIO', 'android.permission.MODIFY_AUDIO_SETTINGS', 'android.permission.VIBRATE',
  'android.permission.READ_CONTACTS', 'android.permission.CALL_PHONE', 'android.permission.SEND_SMS', 'com.android.alarm.permission.SET_ALARM'
];
let add = '';
for (const perm of perms) if (!m.includes(perm)) add += `    <uses-permission android:name="${perm}" />\n`;
if (!m.includes('android.hardware.camera')) add += '    <uses-feature android:name="android.hardware.camera" android:required="false" />\n';
if (!m.includes('android.hardware.telephony')) add += '    <uses-feature android:name="android.hardware.telephony" android:required="false" />\n';
// Android 11+: diğer uygulamaları ve konuşma tanıma servisini görebilmek için
if (!m.includes('<queries>')) add += `    <queries>
        <intent><action android:name="android.intent.action.MAIN" /><category android:name="android.intent.category.LAUNCHER" /></intent>
        <intent><action android:name="android.speech.RecognitionService" /></intent>
    </queries>
`;
if (add) m = m.replace('</manifest>', add + '</manifest>');
if (!m.includes('android:screenOrientation')) m = m.replace('<activity', '<activity\n            android:screenOrientation="portrait"');
writeFileSync(p, m);
console.log('AndroidManifest güncellendi');

const dir = 'android/app/src/main/java/com/umay/gozluk';
if (!existsSync(dir)) throw new Error('Java klasörü yok: ' + dir + ' (appId com.umay.gozluk olmalı)');
copyFileSync('native/UmayNativePlugin.java', dir + '/UmayNativePlugin.java');
copyFileSync('native/MainActivity.java', dir + '/MainActivity.java');
console.log('Yerel eklenti kopyalandı');
