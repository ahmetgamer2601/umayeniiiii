// voices/ klasörünü Antalia sesiyle günceller: eksik cümleleri üretir, artık kullanılmayanları siler.
// Gerekenler: ffmpeg, playwright (npx playwright install chromium). Çalıştırma: npm run sesler
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync, existsSync, unlinkSync } from 'node:fs';
import { createRequire } from 'node:module';
import { normalize, resolve, sep } from 'node:path';
import { lines } from './voice-lines.mjs';

const old = new Map(readFileSync('voices/index.txt', 'utf8').split('\n').filter(Boolean).map((l) => { const k = l.lastIndexOf('|'); return [l.slice(0, k), l.slice(k + 1)]; }));
const DET = /^(Dikkat, )?(solunuzda|sağınızda|önünüzde) /;
const want = lines(), todo = [...want].filter((t) => !old.has(t)), drop = [...old.keys()].filter((t) => !DET.test(t) && !want.has(t));
console.log('üretilecek:', todo.length, 'silinecek:', drop.length);
if (process.argv.includes('--kontrol')) process.exit(todo.length ? 1 : 0);

const { chromium } = createRequire(import.meta.url)('playwright');
const MIME = { js: 'text/javascript', mjs: 'text/javascript', wasm: 'application/wasm', json: 'application/json', html: 'text/html' };
const root = resolve('www');                                             // önce: node scripts/prepare-www.mjs
const srv = createServer((q, r) => {
  const f = resolve(root, '.' + normalize(decodeURIComponent(new URL(q.url, 'http://x').pathname)));
  if (q.url === '/bos') { r.setHeader('content-type', 'text/html'); return r.end('<!doctype html>'); }
  if (!f.startsWith(root + sep) || !existsSync(f)) { r.statusCode = 404; return r.end(); }
  r.setHeader('content-type', MIME[f.split('.').pop()] || 'application/octet-stream'); r.end(readFileSync(f));
}).listen(0, '127.0.0.1');
await new Promise((r) => srv.once('listening', r));
const br = await chromium.launch(), N = Math.min(4, todo.length);
const page = async () => {
  const p = await br.newPage(); await p.goto(`http://127.0.0.1:${srv.address().port}/bos`);
  await p.evaluate(() => new Promise((ok, no) => {
    const w = new Worker('/antalia/js/worker.js', { type: 'module' }); let cur = null, id = 0;
    w.onerror = (e) => no(new Error(e.message));
    w.onmessage = ({ data: m }) => {
      if (m.type === 'ready') ok(); else if (m.type === 'error') (cur ? cur.no : no)(new Error(m.message));
      else if (m.type === 'chunk') cur.a.push(m.audio); else if (m.type === 'done') cur.ok(cur.a);
    };
    w.postMessage({ type: 'init', backend: 'wasm', threads: 1, precision: 'int8', ortMode: 'legacy' });
    window.synth = async (text) => {
      const a = await new Promise((ok, no) => { cur = { a: [], ok, no }; w.postMessage({ type: 'synth', id: ++id, text, seed: 0, steps: 8 }); });
      let s = ''; for (const c of a) { const b = new Uint8Array(c.buffer, c.byteOffset, c.byteLength); for (let i = 0; i < b.length; i += 32768) s += String.fromCharCode(...b.subarray(i, i + 32768)); }
      return btoa(s);
    };
  }));
  return p;
};
let n = 0;
await Promise.all(Array.from({ length: N }, async () => {
  const p = await page();
  for (let t; (t = todo.shift());) {
    const pcm = Buffer.from(await p.evaluate((x) => window.synth(x), t), 'base64'), name = createHash('md5').update(t).digest('hex').slice(0, 10) + '.ogg';
    const f = spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'f32le', '-ar', '48000', '-ac', '1', '-i', '-', '-af', 'volume=2.7dB,alimiter=limit=0.95:level=0', '-ar', '32000', '-c:a', 'libvorbis', '-q:a', '2', 'voices/' + name], { input: pcm });
    if (f.status !== 0) throw new Error('ffmpeg: ' + f.stderr);
    old.set(t, name); if (++n % 50 === 0) console.log(n);
  }
}));
await br.close(); srv.close();
for (const t of drop) { const f = old.get(t); old.delete(t); if (![...old.values()].includes(f)) try { unlinkSync('voices/' + f); } catch {} }
writeFileSync('voices/index.txt', [...old].map(([t, f]) => t + '|' + f).join('\n') + '\n');
console.log('tamam:', n, 'yeni kayıt, toplam', old.size);
