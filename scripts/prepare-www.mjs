// Web dosyalarını www/ klasörüne toplar ve ONNX Runtime Web 1.16.3'ü uygulamanın içine koyar (çevrimdışı çalışsın diye).
import { cpSync, mkdirSync, rmSync, existsSync, readdirSync, renameSync, readFileSync, writeFileSync } from 'node:fs';
const WEB = ['voice-cmd.js', 'umay-ai.js', 'umay-nlu.js', 'umay-lines.js', 'umay-ui.js', 'style.css', 'index.html', 'app.js', 'core.js', 'umay-voice.js', 'config.json', 'yolox_umay82.onnx', 'logo.webp', 'icon-192.png', 'manifest.webmanifest'];
rmSync('www', { recursive: true, force: true });
mkdirSync('www/vendor/ort16', { recursive: true });
for (const f of WEB) {
  if (!existsSync(f)) throw new Error('Eksik dosya: ' + f);
  cpSync(f, 'www/' + f);
}
cpSync('fonts', 'www/fonts', { recursive: true });
if (!existsSync('antalia/models/manifest.json')) throw new Error('antalia/ klasörü eksik');
cpSync('antalia', 'www/antalia', { recursive: true, filter: (p) => !/vendor|KURULUM|ort[.-]/.test(p) });
// Android'in yerel sunucusu .gz uzantılı dosyaya 404 veriyor: uzantıyı .bin yap, kodlardaki adı da değiştir (içerik aynı, kod gzip'i içeriğinden tanır).
renameSync('www/antalia/assets/frontend-data.json.gz', 'www/antalia/assets/frontend-data.bin');
for (const f of ['www/antalia/js/worker.js', 'www/umay-voice.js']) {
  const t = readFileSync(f, 'utf8');
  if (!t.includes('frontend-data.json.gz')) throw new Error('ad bulunamadı: ' + f);
  writeFileSync(f, t.replaceAll('frontend-data.json.gz', 'frontend-data.bin'));
}
if (existsSync('depth_small.onnx')) { cpSync('depth_small.onnx', 'www/depth_small.onnx'); console.log('derinlik modeli eklendi'); } else console.log('derinlik modeli yok (isteğe bağlı)');
// Önceden üretilmiş doğal sesli uyarılar (arka plan servisi çalar)
if (existsSync('voices')) cpSync('voices', 'www/voices', { recursive: true });
const dist = 'node_modules/onnxruntime-web/dist';
if (!existsSync(dist)) throw new Error('onnxruntime-web kurulu değil (npm install çalıştı mı?)');
console.log('ORT dist dosyaları:', readdirSync(dist).filter((f) => /^ort(-wasm.*\.wasm|\.min\.js)$/.test(f)).join(', '));
for (const f of ['ort.min.js', 'ort-wasm.wasm', 'ort-wasm-simd.wasm']) {
  if (!existsSync(`${dist}/${f}`)) throw new Error('ORT dosyası bulunamadı: ' + f);
  cpSync(`${dist}/${f}`, `www/vendor/ort16/${f}`);
}
console.log('www hazır');
