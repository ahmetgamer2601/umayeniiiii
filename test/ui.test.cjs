// Uygulamayı sahte bir Android eklentisiyle tarayıcıda uçtan uca dener. Önce: node scripts/prepare-www.mjs · Çalıştırma: node test/ui.test.cjs [ekran görüntüsü klasörü]
const { chromium } = require('playwright'), http = require('http'), fs = require('fs'), path = require('path');
const root = path.resolve('www'), out = process.argv[2];
const MIME = { js: 'text/javascript', mjs: 'text/javascript', wasm: 'application/wasm', json: 'application/json', html: 'text/html', css: 'text/css', webp: 'image/webp', ogg: 'audio/ogg', woff2: 'font/woff2' };
const srv = http.createServer((q, r) => {
  let u = decodeURIComponent(new URL(q.url, 'http://x').pathname); if (u === '/') u = '/index.html';
  const f = path.join(root, path.normalize(u));
  if (u === '/ai-config.js') { r.setHeader('content-type', MIME.js); return r.end('window.UMAY_AI={key:"test",groq:""};'); }
  if (!f.startsWith(root + path.sep) || !fs.existsSync(f)) { r.statusCode = 404; return r.end(); }
  r.setHeader('content-type', MIME[f.split('.').pop()] || 'application/octet-stream'); r.end(fs.readFileSync(f));
});
// sahte telefon
function phone(frame) {
  const clips = new Set(), log = (window.LOG = []), P = (window.PH = { running: false, alerts: false, muted: false, nav: null, script: [], lis: {}, aiMs: 1500 });
  const ready = fetch('voices/index.txt').then((r) => r.text()).then((t) => t.split('\n').forEach((l) => clips.add(l.slice(0, l.lastIndexOf('|')))));
  const wait = (ms) => new Promise((r) => setTimeout(r, ms)); let cur = null, lis = null;
  const T = () => Math.round(performance.now());
  const api = {
    addListener: (e, f) => { P.lis[e] = f; }, setMuted: async ({ muted }) => { if (P.muted !== muted) log.push([T(), 'mute', muted]); P.muted = muted; },
    speak: async ({ text, clipOnly }) => { await ready; const c = clips.has(text); if (clipOnly && !c) throw new Error('klip yok'); log.push([T(), c ? 'klip' : 'telefon sesi', text, P.muted]); await new Promise((r) => { cur = r; setTimeout(r, P.fast || Math.min(500, 100 + text.length * 4)); }); },
    stopSpeak: async () => { if (cur) cur(); },
    voiceLoad: async () => { if (P.noVoice) throw new Error('yok'); log.push([T(), 'yerel motor']); },
    voiceSay: async ({ chunks, rate }) => { log.push([T(), 'yerel ses', chunks.join(' '), P.muted, rate]); await new Promise((r) => { cur = r; setTimeout(r, 120); }); return { first: 40 }; }, endListen: async () => { P.ended = true; if (lis) lis(); }, stopListen: async () => { log.push([T(), 'dinleme iptal']); P.cancel = true; if (lis) lis(); },
    listen: async () => { const s = P.script.shift(); log.push([T(), 'dinle', s || '(sessiz)']); if (!s) { await new Promise((r) => { lis = r; setTimeout(r, P.hold || 60); }); return { text: '', alternatives: [] }; }
      const a = [].concat(s); P.lis.level && P.lis.level({ v: 0.7 }); P.lis.heard && P.lis.heard({ text: a[0] }); await new Promise((r) => { lis = r; setTimeout(r, 1200); }); log.push([T(), 'duyuldu']); return { text: a[0], alternatives: a }; },
    startService: async () => { setTimeout(() => { P.running = true; }, 150); }, stopService: async () => { P.running = false; },
    serviceStatus: async () => ({ running: P.running, alerts: P.alerts, say: P.say || '', err: '', info: 'çalışıyor', ms: 60, fps: 9.8, nav: P.nav || undefined }),
    frame: async ({ seq }) => ({ seq: 1, b64: seq === 1 ? undefined : frame, boxes: JSON.stringify([{ x: 0.36, y: 0.3, w: 0.3, h: 0.55, n: 'insan', s: 91, near: true }, { x: 0.02, y: 0.45, w: 0.26, h: 0.22, n: 'araba', s: 84, near: false }]) }),
    setAlerts: async ({ on }) => { log.push([T(), 'tehdit', on]); P.alerts = on; }, snapshot: async () => ({ b64: frame }),
    contacts: async () => ({ list: [{ name: 'Ahmet Yılmaz', number: '05321112233' }, { name: 'Annem', number: '05321112244' }, { name: 'Ahmet Eren', number: '05321112255' }, { name: 'Mehmet Kaya', number: '05321112266' }] }),
    call: async ({ number }) => { log.push([T(), 'ara', number]); }, sms: async (o) => { log.push([T(), 'sms', o.text]); }, battery: async () => ({ percent: 80 }),
    navFind: async (o) => { log.push([T(), 'yer', o.q, o.tag]); await wait(900); return { found: true, list: [{ name: 'Şifa Eczanesi', addr: 'Atatürk Bulvarı', lat: 39.92, lon: 32.85, dist: 260 }, { name: 'Merkez Eczanesi', addr: '', lat: 39.93, lon: 32.85, dist: 480 }] }; },
    navStart: async (o) => { log.push([T(), 'rota', o.name]); await wait(400); P.nav = { name: o.name, remain: 480, toNext: 120, total: 480, eta: 436, mod: 'right', action: 'sağa dönün', street: 'Ziya Gökalp Caddesi', acc: 5, fixAge: 300 }; return { total: 480, seconds: 436, turns: 3, street: 'Atatürk Bulvarı' }; },
    navStop: async () => { const was = !!P.nav; P.nav = null; return { was }; }, navSummary: async () => ({ on: !!P.nav, texts: ['Hedefe dört yüz elli metre kaldı.', 'Yüz yirmi metre düz yürüyün.', 'Ardından sağa dönün.'] }),
    getSos: async () => ({ name: 'Annem', number: '1' }), requestAll: async () => { log.push([T(), 'izinler']); }, takeLaunchTalk: async () => ({ talk: false }), location: async () => ({ found: true, lat: 39.9, lng: 32.8, address: '' }), accessStatus: async () => ({ enabled: true }), hideApp: async () => {}, whatsappSend: async (o) => { log.push([T(), 'whatsapp', o.text, o.number]); return { sent: true }; }, sosNow: async () => { log.push([T(), 'SOS']); return { code: 0, name: 'Annem' }; }
  };
  window.addEventListener('DOMContentLoaded', () => { const f = window.UmayApp.say; window.UmayApp.say = (t, cb) => { log.push([T(), 'antalia', t, P.muted]); return f(t, cb); }; });
  window.Capacitor = { isNativePlatform: () => true, Plugins: { UmayNative: api } };
  const of = window.fetch; window.fetch = async (u, o) => {
    if (!String(u).startsWith('https://')) return of(u, o);
    if (!o || !o.body) return new Response('{}'); log.push([T(), 'yapay zeka', JSON.parse(o.body).contents.slice(-1)[0].parts.slice(-1)[0].text]); await wait(P.aiMs);
    const a = P.ai || { action: 'chat', reply: 'Ankara, Türkiye\'nin başkentidir.' }; return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(a) }] } }] }));
  };
}
let bad = 0; const ok = (b, m, x) => { console.log((b ? '  tamam  ' : '  HATA   ') + m + (b || x === undefined ? '' : ' → ' + JSON.stringify(x))); if (!b) bad++; };
(async () => {
  await new Promise((r) => srv.listen(0, '127.0.0.1', r)); const url = 'http://127.0.0.1:' + srv.address().port + '/';
  const br = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required'] });
  const mk = await br.newPage(); await mk.setContent('<canvas width=360 height=480>');
  const frame = await mk.evaluate(() => { const c = document.querySelector('canvas'), x = c.getContext('2d'); const g = x.createLinearGradient(0, 0, 0, 480); g.addColorStop(0, '#8fa9bd'); g.addColorStop(0.45, '#6d7f8c'); g.addColorStop(0.46, '#565b60'); g.addColorStop(1, '#33373b'); x.fillStyle = g; x.fillRect(0, 0, 360, 480); x.fillStyle = '#4c5963'; x.fillRect(0, 60, 90, 200); x.fillRect(280, 30, 80, 230); x.fillStyle = '#20252b'; x.fillRect(140, 200, 90, 200); x.beginPath(); x.arc(185, 172, 28, 0, 7); x.fill(); x.fillStyle = '#7b2f2f'; x.fillRect(12, 235, 85, 75); return c.toDataURL('image/jpeg', 0.8).split(',')[1]; });
  const open = async (first, vp) => {
    const cx = await br.newContext({ viewport: vp || { width: 390, height: 844 }, deviceScaleFactor: 2 }); const p = await cx.newPage(); p.errs = [];
    p.on('pageerror', (e) => p.errs.push(String(e))); p.on('console', (m) => { if (m.type() === 'error' && !/404/.test(m.text())) p.errs.push(m.text()); });
    await p.addInitScript(phone, frame); if (!first) await p.addInitScript(() => localStorage.setItem('umay.toured', '1')); await p.goto(url); return p;
  };
  const idle = (p) => p.waitForFunction(() => !window.UmayCmd.busy(), null, { timeout: 40000 });
  const shot = async (p, n) => { if (out) await p.screenshot({ path: path.join(out, n + '.png') }); };
  const talk = async (p, script, o) => { await p.evaluate(([s, o]) => { LOG.length = 0; PH.script = s; Object.assign(PH, { ai: null, hold: 0 }, o || {}); document.getElementById('talk').click(); }, [script, o]); await p.waitForTimeout(150); await idle(p); return p.evaluate(() => LOG); };
  const has = (l, k, re) => l.some((x) => x[1] === k && (!re || re.test(String(x[2]))));
  const at = (l, k, re) => (l.find((x) => x[1] === k && (!re || re.test(String(x[2])))) || [NaN])[0];
  const main = async () => {
    const p = await open(false); await p.waitForTimeout(900); await idle(p);
    let l = await p.evaluate(() => LOG); ok(has(l, 'klip', /^Merhaba, ben UMAY/), 'açılışta doğal sesle selamlar', l);
    await p.waitForFunction(() => !document.getElementById('live').hidden); ok(true, 'kamera görüntüsü ekranda'); await shot(p, '1-ana');
    l = await talk(p, ['Umay tehdit modunu aç']); ok(has(l, 'tehdit', /true/) && !has(l, 'yapay zeka'), 'tehdit modu açılır, yapay zeka beklenmez', l);
    ok(at(l, 'duyuldu') - at(l, 'dinle') < 800, 'kesin komutta sessizlik beklenmez (' + (at(l, 'duyuldu') - at(l, 'dinle')) + ' ms)'); ok(l[0][1] === 'mute' && l[0][2] === true && l[l.length - 1][1] === 'mute' && !l[l.length - 1][2], 'konuşma boyunca uyarılar susar, sonra açılır', l);
    await p.waitForFunction(() => document.body.classList.contains('threat')); await p.evaluate(() => { PH.say = 'Dikkat, önünüzde yakın insan'; }); await p.waitForTimeout(800); await shot(p, '2-tehdit');
    l = await talk(p, ['tahdit modunu kapat']); ok(has(l, 'tehdit', /false/), 'tehdit modu kapanır', l);
    l = await talk(p, ["Ahmet Yılmaz'ı arar mısın", 'evet']); ok(has(l, 'ara', /0532/) && !has(l, 'yapay zeka'), 'arama yapay zekasız çalışır', l);
    l = await talk(p, ["Ahmet Eren'e WhatsApp'tan şu mesajı gönderir misin", 'yarın geliyorum', 'evet']); const wa = l.find((x) => x[1] === 'whatsapp');
    ok(has(l, 'klip', /^Mesajınız nedir/) && wa && wa[2] === 'yarın geliyorum' && wa[3] === '05321112255' && !has(l, 'yapay zeka'), '"gönderir misin" mesaj sanılmaz, metni sorar, doğru Ahmet\'e gönderir', l);
    ok(has(l, 'yerel ses', /yarın geliyorum/) && !l.some((x) => x[1] === 'yerel ses' && /misin/.test(x[2])), 'onay cümlesi telefonun yerel motorunda doğal sesle okunur', l);
    l = await talk(p, ["Ahmet Eren'e yoldayım diye mesaj atar mısın", 'hayır']); ok(has(l, 'yerel ses', /yoldayım/) && !has(l, 'sms'), 'metin cümlenin içindeyse sormaz; hayır deyince göndermez', l);
    l = await talk(p, ["Mehmet Demir'e mesaj at geliyorum", 'hayır']); ok(has(l, 'yerel ses', /mehmet kaya olabilir mi/) && !has(l, 'sms'), 'isim kısmen tutuyorsa yanlış kişiye göndermeden sorar', l);
    l = await talk(p, ["Ahmet'e mesaj at geliyorum", 'ikinci', 'evet']); ok(has(l, 'sms', /^geliyorum$/), 'aynı isimde iki kişi varsa "ikinci" ile seçilir', l);
    l = await talk(p, ["Annem'e konumumu gönder", 'evet']); ok(has(l, 'sms', /q=39.9,32.8$/), 'konum söylenen kişiye gider', l);
    l = await talk(p, ["Türkiye'nin başkenti neresi"]); const f = at(l, 'klip'), a = at(l, 'yapay zeka'), r = l.find((x) => /Ankara/.test(x[2] || ''));
    ok(f - a < 600 && r && r[0] > f, 'yapay zeka düşünürken hazır cümle söyler (' + (f - a) + ' ms sonra)', l);
    l = await talk(p, ['zart zurt bıdı'], { aiMs: 50 }); ok(!l.some((x) => /hemen|saniye|düşüneyim/.test(x[2] || '')), 'cevap hızlıysa ara cümle söylemez', l);
    await p.evaluate(() => { PH.aiMs = 1500; });
    l = await talk(p, ['en yakın eczaneye gitmek istiyorum', 'hayır', 'evet']); ok(has(l, 'yer', /Eczane/) && has(l, 'rota', /Merkez/), 'yeri bulur, "hayır" deyince sıradakini önerir', l); ok(l.every((x) => x[1] !== 'telefon sesi' || /Eczanesi/.test(x[2])), 'sabit cümlelerin hepsi doğal ses', l.filter((x) => x[1] === 'telefon sesi'));
    await p.waitForFunction(() => !document.getElementById('nav').hidden); await p.waitForTimeout(300); await shot(p, '3-navigasyon');
    l = await talk(p, ['ne kadar kaldı']); ok(has(l, 'klip', /^Hedefe/), 'kalan mesafeyi söyler', l);
    l = await talk(p, ['navigasyonu kapat']); ok(!(await p.evaluate(() => PH.nav)), 'navigasyon kapanır');
    l = await talk(p, ['önümde ne var'], { ai: { reply: 'Önünüzde bir insan, solunuzda bir araba var.' } }); ok(l.some((x) => /insan, solunuzda/.test(x[2] || '')), 'önümde ne var', l);
    // düğmeyle kesme
    await p.evaluate(() => { LOG.length = 0; PH.script = []; PH.hold = 8000; document.getElementById('talk').click(); }); await p.waitForTimeout(400); await shot(p, '4-dinliyor');
    const t0 = Date.now(); await p.click('#talk'); await idle(p); ok(Date.now() - t0 < 1000, 'dinlerken dokununca vazgeçer');
    await p.evaluate(() => { LOG.length = 0; PH.fast = 6000; PH.script = ['neler yapabilirsin']; document.getElementById('talk').click(); }); await p.waitForFunction(() => document.body.dataset.state === 'speaking'); const t1 = Date.now(); await p.click('#talk'); await idle(p); ok(Date.now() - t1 < 1500, 'konuşurken dokununca hemen susar (' + (Date.now() - t1) + ' ms)');
    await p.evaluate(() => { PH.fast = 0; LOG.length = 0; }); await p.click('#sosbtn'); ok(!has(await p.evaluate(() => LOG), 'SOS'), 'acil düğmesi tek dokunuşta göndermez'); await p.click('#sosbtn'); await p.waitForTimeout(200); await idle(p); ok(has(await p.evaluate(() => LOG), 'SOS'), 'ikinci dokunuşta gönderir');
    await p.click('#setbtn'); await p.waitForTimeout(200); await shot(p, '5-ayarlar'); ok(!p.errs.length, 'sayfa hatası yok', p.errs);
  };
  const intro = async () => {
    const p = await open(true); await p.waitForFunction(() => /tehdit modunu/.test(document.getElementById('introt').textContent)); await shot(p, '0-tanitim');
    await p.waitForFunction(() => document.getElementById('intro').hidden, null, { timeout: 20000 }); await idle(p); const l = await p.evaluate(() => LOG);
    ok(l.filter((x) => x[1] === 'klip').length >= 8 && !has(l, 'telefon sesi') && has(l, 'izinler'), 'ilk açılış: tanıtım tamamen doğal ses, izinler istenir', l); ok(l.filter((x) => x[1] === 'klip').every((x) => x[3]), 'tanıtım boyunca uyarı araya girmez');
    const q = await open(true); await q.waitForFunction(() => !document.getElementById('intro').hidden); await q.click('#introx'); await q.waitForFunction(() => document.getElementById('intro').hidden, null, { timeout: 3000 }); ok(true, 'tanıtım geçilebilir'); ok(!p.errs.length && !q.errs.length, 'sayfa hatası yok', p.errs.concat(q.errs));
    const s = await open(false, { width: 340, height: 640 }); await s.waitForTimeout(1800); await shot(s, '6-kucuk'); ok(await s.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'küçük ekranda yatay taşma yok');
  };
  const web = async () => {
    const cx = await br.newContext({ viewport: { width: 390, height: 844 }, permissions: ['camera'] }), p = await cx.newPage(), e = []; p.on('pageerror', (x) => e.push(String(x)));
    await p.goto(url); await p.click('#threat'); await p.waitForFunction(() => document.body.classList.contains('threat'), null, { timeout: 45000 });
    await p.waitForFunction(() => /kare/.test(document.getElementById('rateinfo').textContent), null, { timeout: 20000 }); ok(!e.length, 'tarayıcı sürümü: kamera ve algılama çalışır (' + (await p.textContent('#rateinfo')) + ')', e);
  };
  for (const r of await Promise.allSettled([main(), intro(), web()])) if (r.status === 'rejected') { bad++; console.log('  HATA   ' + r.reason); }
  await br.close(); srv.close(); console.log(bad ? bad + ' hata' : 'ARAYÜZ: hepsi tamam'); process.exit(bad ? 1 : 0);
})();
