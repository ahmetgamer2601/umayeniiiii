// Web dosyalarını www/ klasörüne toplar ve ONNX Runtime Web 1.16.3'ü uygulamanın içine koyar (çevrimdışı çalışsın diye).
import { cpSync, mkdirSync, rmSync, existsSync, readdirSync } from 'node:fs';
const WEB = ['index.html', 'app.js', 'core.js', 'umay-voice.js', 'config.json', 'yolox_umay82.onnx', 'logo.webp', 'icon-192.png', 'manifest.webmanifest'];
rmSync('www', { recursive: true, force: true });
mkdirSync('www/vendor/ort16', { recursive: true });
for (const f of WEB) {
  if (!existsSync(f)) throw new Error('Eksik dosya: ' + f);
  cpSync(f, 'www/' + f);
}
if (!existsSync('antalia/models/manifest.json')) throw new Error('antalia/ klasörü eksik');
cpSync('antalia', 'www/antalia', { recursive: true, filter: (p) => !/vendor/.test(p) });
const dist = 'node_modules/onnxruntime-web/dist';
if (!existsSync(dist)) throw new Error('onnxruntime-web kurulu değil (npm install çalıştı mı?)');
console.log('ORT dist dosyaları:', readdirSync(dist).filter((f) => /^ort(-wasm.*\.wasm|\.min\.js)$/.test(f)).join(', '));
for (const f of ['ort.min.js', 'ort-wasm.wasm', 'ort-wasm-simd.wasm']) {
  if (!existsSync(`${dist}/${f}`)) throw new Error('ORT dosyası bulunamadı: ' + f);
  cpSync(`${dist}/${f}`, `www/vendor/ort16/${f}`);
}
console.log('www hazır');
