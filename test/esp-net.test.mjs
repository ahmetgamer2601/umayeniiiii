// Gözlük kamerası seçiliyken yapay zeka istekleri yerel köprüden (mobil veri) gitmeli; telefon kamerasında tarayıcıdan.
import { readFileSync } from 'node:fs';
import assert from 'node:assert';
import vm from 'node:vm';
const ok = JSON.stringify({ candidates: [{ content: { parts: [{ text: '{"reply":"Önünüzde masa var."}' }] } }] });
function load(esp, http, fetch) {
  const w = { UMAY_AI: { key: 'test', groq: 'gtest' }, UmayApp: { esp: () => esp }, Capacitor: { Plugins: { UmayNative: { http } } } };
  Object.assign(w, { window: w, self: w, navigator: { onLine: false }, fetch, Request, Response, AbortController, Uint8Array, FormData, Blob, btoa, atob, setTimeout, clearTimeout, console, localStorage: { getItem: () => null, setItem() {} } });
  vm.createContext(w); vm.runInContext(readFileSync('umay-ai.js', 'utf8'), w); return w.UmayAI;
}
const noFetch = async () => { throw new Error('tarayıcıdan gitmemeliydi'); };
let seen = [];
let U = load(true, async (o) => { seen.push(o); return { status: 200, body: ok }; }, noFetch);
assert(U.hasGemini, 'navigator.onLine yanlış olsa da gözlükte açık olmalı');
assert.equal((await U.look('scene', 'QUJD')).reply, 'Önünüzde masa var.');
const sent = JSON.parse(Buffer.from(seen[0].b64, 'base64').toString('utf8'));
assert.equal(seen[0].method, 'POST'); assert.equal(seen[0].headers['x-goog-api-key'], 'test');
assert(JSON.stringify(sent).includes('QUJD') && JSON.stringify(sent).includes('UMAY'));
U = load(true, async () => { throw new Error('internet: internet yok'); }, noFetch);
await assert.rejects(U.look('scene', 'QUJD'), (e) => e.net === true);
U = load(true, async () => ({ status: 403, body: '{"error":{"message":"API key not valid"}}' }), noFetch);
await assert.rejects(U.look('scene', 'QUJD'), (e) => e.status === 403 && !e.net);
seen = []; U = load(true, async (o) => { seen.push(o); return { status: 200, body: '{"text":"merhaba"}' }; }, noFetch);
await U.transcribe('QUJD', '');
assert(/multipart\/form-data; boundary=/.test(seen[0].headers['content-type']) && Buffer.from(seen[0].b64, 'base64').includes('ABC'), 'ses kaydı');
U = load(false, async () => { throw new Error('köprü kullanılmamalı'); }, async () => new Response(ok)); 
assert.equal(U.hasGemini, false);
console.log('ESP32 İNTERNET: hepsi tamam');
