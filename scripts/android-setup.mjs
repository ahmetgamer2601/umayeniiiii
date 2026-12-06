// Android projesine kamera/mikrofon/titreşim izinlerini ve dikey yönü ekler (tekrar çalıştırılabilir).
import { readFileSync, writeFileSync } from 'node:fs';
const p = 'android/app/src/main/AndroidManifest.xml';
let m = readFileSync(p, 'utf8');
const perms = ['android.permission.CAMERA', 'android.permission.RECORD_AUDIO', 'android.permission.MODIFY_AUDIO_SETTINGS', 'android.permission.VIBRATE'];
let add = '';
for (const perm of perms) if (!m.includes(perm)) add += `    <uses-permission android:name="${perm}" />\n`;
if (!m.includes('android.hardware.camera')) add += '    <uses-feature android:name="android.hardware.camera" android:required="false" />\n';
if (add) m = m.replace('</manifest>', add + '</manifest>');
if (!m.includes('android:screenOrientation')) m = m.replace('<activity', '<activity\n            android:screenOrientation="portrait"');
writeFileSync(p, m);
console.log('AndroidManifest güncellendi');
