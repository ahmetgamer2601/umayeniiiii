// Doğal sesle önceden üretilecek bütün sabit cümleler. Kod içindeki cümleleri kendisi toplar; ayrı liste tutmaya gerek yok.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
const req = createRequire(import.meta.url);
const L = req('../umay-lines.js'), U = req('../umay-nlu.js');

export function lines() {
  const out = new Set();
  const add = (s) => out.add(s);
  const walk = (x) => (typeof x === 'string' ? add(x) : Array.isArray(x) ? x.forEach(walk) : x && typeof x === 'object' && Object.values(x).forEach(walk));
  walk(L);
  // kod içindeki tam cümleler: büyük harfle başlar, noktalamayla biter
  const sent = /^[A-ZÇĞİÖŞÜ][^{}<>=|]*\s[^{}<>=|]*[.?!]$/;
  const js = (f) => { for (const m of readFileSync(f, 'utf8').matchAll(/'((?:[^'\\\n]|\\.)*)'/g)) { const s = m[1].replace(/\\'/g, "'"); if (sent.test(s)) add(s); } };
  js('voice-cmd.js'); js('umay-ui.js');
  js('app.js');
  for (const f of ['native/UmayService.java', 'native/UmayNav.java']) for (const m of readFileSync(f, 'utf8').matchAll(/"((?:[^"\\\n]|\\.)*)"/g)) if (sent.test(m[1]) && !/^UMAY ACİL/.test(m[1])) add(m[1]);
  ['Tamam.', 'Yapıldı.', 'Yapamadım.', 'Çeviremedim.', 'Tamamlandı.', 'Bitti.'].forEach(add);
  // navigasyon: uzaklık × yön
  const cap = (s) => (s[0] === 'i' ? 'İ' : s[0].toUpperCase()) + s.slice(1);
  const D = new Set();
  for (let d = 10; d <= 1000; d += 10) D.add(U.distWords(d));
  for (let d = 1100; d <= 6000; d += 100) D.add(U.distWords(d));
  for (const d of D) { add('Hedefe ' + d + ' kaldı.'); add(cap(d) + ' düz yürüyün.'); }
  const A = ['sağa dönün', 'sola dönün', 'hafif sağa dönün', 'hafif sola dönün', 'keskin sağa dönün', 'keskin sola dönün', 'geri dönün', 'düz devam edin'];
  for (const a of A) { add('Şimdi ' + a + '.'); add('Ardından ' + a + '.'); for (let d = 10; d <= 50; d += 10) add(cap(U.numWord(d)) + ' metre sonra ' + a + '.'); }
  return out;
}
