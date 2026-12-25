// Tarayıcı motoruyla örnek ses üretir (TtsTest karşılaştırması için). Önce: node scripts/prepare-www.mjs · Kullanım: node test/tts-ref.cjs <klasör>
const { chromium } = require('playwright'), http = require('http'), fs = require('fs'), path = require('path');
const root = path.resolve('www'), out = process.argv[2];
const MIME = { js: 'text/javascript', wasm: 'application/wasm', json: 'application/json' };
const srv = http.createServer((q, r) => { const u = new URL(q.url, 'http://x').pathname, f = path.join(root, path.normalize(u)); if (u === '/bos') { r.setHeader('content-type', 'text/html'); return r.end('<!doctype html>'); } if (!f.startsWith(root + path.sep) || !fs.existsSync(f)) { r.statusCode = 404; return r.end(); } r.setHeader('content-type', MIME[f.split('.').pop()] || 'application/octet-stream'); r.end(fs.readFileSync(f)); });
const TEXTS = ['Ahmet Eren kişisine WhatsApp mesajı: Yarın saat 15.30\'da geliyorum. Göndereyim mi?', 'Şu an Atatürk Bulvarı, Çankaya civarındasınız.', 'Ankara, Türkiye\'nin başkentidir ve nüfusu yaklaşık beş milyon yedi yüz bin kişidir. İç Anadolu bölgesinde yer alır.', 'Önünüzde bir insan, solunuzda bir araba var.'];
(async () => {
  await new Promise((r) => srv.listen(0, '127.0.0.1', r)); const br = await chromium.launch(), p = await br.newPage(); await p.goto('http://127.0.0.1:' + srv.address().port + '/bos');
  const res = await p.evaluate(async (texts) => {
    const mk = (init) => new Promise((ok, no) => { const w = new Worker('/antalia/js/worker.js', { type: 'module' }); w.onmessage = ({ data: m }) => { if (m.type === 'ready') ok(w); if (m.type === 'error') no(new Error(m.message)); }; w.postMessage(Object.assign({ type: 'init' }, init)); });
    const t = await mk({ textOnly: true }), w = await mk({ backend: 'wasm', threads: 1, precision: 'int8', ortMode: 'legacy' }); let id = 0; const all = [];
    for (const x of texts) {
      const ch = await new Promise((ok) => { t.onmessage = (e) => ok(e.data.chunks); t.postMessage({ type: 'chunks', id: 1, text: x }); });
      const t0 = performance.now(); let first = 0, n = 0;
      await new Promise((ok) => { w.onmessage = ({ data: m }) => { if (m.type === 'chunk') { first = first || performance.now() - t0; n += m.audio.length; } if (m.type === 'done') ok(); }; w.postMessage({ type: 'synth', id: ++id, text: x, steps: 4 }); });
      const row = { x, ch, old: Math.round(first), sec: n / 48000, a: [] };
      for (const c of ch) row.a.push(await new Promise((ok) => { let a = []; w.onmessage = ({ data: m }) => { if (m.type === 'chunk') for (const v of m.audio) a.push(v); if (m.type === 'done') ok(a); }; w.postMessage({ type: 'synth', id: ++id, text: c, steps: 4 }); }));
      all.push(row);
    }
    return all;
  }, TEXTS);
  const L = []; for (const r of res) { console.log('eski ilk ses: ' + r.old + ' ms · ' + r.x); r.ch.forEach((c, i) => { fs.writeFileSync(path.join(out, L.length + '.f32'), Buffer.from(Float32Array.from(r.a[i]).buffer)); L.push(c); }); }
  fs.writeFileSync(path.join(out, 'metin.txt'), L.join('\n') + '\n'); await br.close(); srv.close();
})();
