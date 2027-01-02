(function () {
  'use strict';
  const C = window.UmayCore;
  const $ = id => document.getElementById(id);

  const el = {
    video: $('video'), overlay: $('overlay'), idle: $('idle'), say: $('say'), status: $('status'),
    go: $('go'), snap: $('snap'), test: $('test'),
    thr: $('thr'), rep: $('rep'), rate: $('rate'), fps: $('fps'), boxes: $('boxes'), speakOn: $('speakOn'), vibrate: $('vibrate'), natural: $('natural'), sVoice: $('s-voice'),
    vThr: $('v-thr'), vRep: $('v-rep'), vRate: $('v-rate'), vFps: $('v-fps'),
    sMs: $('s-ms'), sFps: $('s-fps'), sEng: $('s-eng')
  };

  /* ---------- ayarlar ---------- */
  el.contrast = $('contrast'); el.big = $('big'); el.preview = $('preview'); el.introAlways = $('introAlways'); el.live = $('live'); el.rateinfo = $('rateinfo'); el.src = $('src'); el.espRot = $('espRot'); el.espRotRow = $('espRotRow'); el.out = $('out');
  const DEF = { thr: 0.45, rep: 10, rate: 1.0, fps: 4, boxes: true, speakOn: true, vibrate: true, natural: true, contrast: false, big: false, preview: true, introAlways: false, src: 'phone', espRot: 0, out: 'glasses' };
  let S = Object.assign({}, DEF);
  try { Object.assign(S, JSON.parse(localStorage.getItem('umay.settings') || '{}')); } catch (e) {}
  function saveS() { try { localStorage.setItem('umay.settings', JSON.stringify(S)); } catch (e) {} }
  function syncUI() {
    el.thr.value = S.thr; el.rep.value = S.rep; el.rate.value = S.rate; el.fps.value = S.fps;
    el.boxes.checked = S.boxes; el.speakOn.checked = S.speakOn; el.vibrate.checked = S.vibrate; el.natural.checked = S.natural;
    el.preview.checked = !!S.preview; el.introAlways.checked = !!S.introAlways;
    el.contrast.checked = !!S.contrast; el.big.checked = !!S.big;
    el.src.value = S.src; el.espRot.value = String(S.espRot); el.espRotRow.hidden = S.src !== 'esp32'; el.out.value = S.out;
    document.body.classList.toggle('hc', !!S.contrast); document.body.classList.toggle('big', !!S.big);
    el.vThr.textContent = Math.round(S.thr * 100) + '%'; el.vRep.textContent = S.rep + ' sn';
    el.vRate.textContent = Number(S.rate).toFixed(2) + '×'; el.vFps.textContent = S.fps;
  }
  [['thr', 'range'], ['rep', 'range'], ['rate', 'range'], ['fps', 'range']].forEach(([k]) => {
    el[k].addEventListener('input', () => { S[k] = parseFloat(el[k].value); saveS(); syncUI(); if (speaker) speaker.repeatMs = S.rep * 1000; });
  });
  el.boxes.addEventListener('change', () => { S.boxes = el.boxes.checked; saveS(); if (!S.boxes) clearOverlay(); });
  el.speakOn.addEventListener('change', () => { S.speakOn = el.speakOn.checked; saveS(); });
  el.vibrate.addEventListener('change', () => { S.vibrate = el.vibrate.checked; saveS(); });
  el.contrast.addEventListener('change', () => { S.contrast = el.contrast.checked; saveS(); syncUI(); });
  ['preview', 'introAlways'].forEach((k) => el[k].addEventListener('change', () => { S[k] = el[k].checked; saveS(); }));
  el.big.addEventListener('change', () => { S.big = el.big.checked; saveS(); syncUI(); });
  function srcChanged() {
    S.src = el.src.value; S.espRot = Number(el.espRot.value); saveS(); syncUI();
    if (running) setStatus('Değişiklik için kamerayı kapatıp yeniden açın.');
  }
  el.src.addEventListener('change', srcChanged);
  el.espRot.addEventListener('change', srcChanged);
  /* Ses çıkışı: gözlükteki hoparlör ya da telefon. Kararı yerel taraf verir; gözlük bağlı değilse ses hep telefondan gelir. */
  async function setOut(v) { S.out = v; saveS(); syncUI(); const n = NAT(); if (n && n.setPref) { try { await n.setPref({ key: 'espSes', value: v !== 'phone' }); } catch (e) {} } }
  const onGlasses = async () => { const n = NAT(); try { return !!(n && n.audioOut && (await n.audioOut()).glasses); } catch (e) { return false; } };
  el.out.addEventListener('change', () => setOut(el.out.value));
  el.natural.addEventListener('change', () => {
    S.natural = el.natural.checked; saveS();
    if (window.UmayVoice) { UmayVoice.enabled = S.natural; if (S.natural && running) UmayVoice.load(voiceStatus); }
    voiceStatus();
  });
  syncUI();

  /* ---------- yardımcılar ---------- */
  function setStatus(t, err) { el.status.textContent = t || ''; el.status.classList.toggle('err', !!err); }
  /* who: 'umay' (söylenen), 'user' (duyulan), 'listen' (bekleme) */
  function setSay(t, alert, who) { el.say.textContent = t; el.say.classList.toggle('alert', !!alert); el.say.classList.toggle('long', t.length > 90); el.say.dataset.who = who || ''; }
  const emit = (n, d) => window.dispatchEvent(new CustomEvent('umay:' + n, { detail: d }));
  function goBtn(on) { el.go.classList.toggle('on', on); el.go.setAttribute('aria-label', on ? 'Kamerayı kapat' : 'Kamerayı başlat'); }
  function loadScript(src) {
    return new Promise((res, rej) => { const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = () => rej(new Error(src)); document.head.appendChild(s); });
  }

  /* ---------- doğal ses durumu ---------- */
  function voiceStatus() {
    const V = window.UmayVoice; if (!el.sVoice) return;
    if (!V || !S.natural) { el.sVoice.textContent = 'ses: telefon'; return; }
    if (V.failed) el.sVoice.textContent = 'ses: telefon (doğal ses yok' + (V.reason ? ': ' + String(V.reason).slice(0, 160) : '') + ')';
    else if (V.ready) el.sVoice.textContent = 'ses: doğal';
    else if (V.loading) el.sVoice.textContent = 'ses: doğal yükleniyor %' + Math.round(V.progress * 100);
    else el.sVoice.textContent = 'ses: telefon';
  }
  if (window.UmayVoice) UmayVoice.enabled = S.natural;
  voiceStatus();

  /* ---------- konuşma ---------- */
  let trVoice = null;
  function pickVoice() {
    if (!('speechSynthesis' in window)) return;
    const vs = speechSynthesis.getVoices();
    trVoice = vs.find(v => /^tr([-_]|$)/i.test(v.lang)) || null;
  }
  if ('speechSynthesis' in window) { pickVoice(); speechSynthesis.onvoiceschanged = pickVoice; }
  let speaking = false, speakUntil = 0, speakingUrgent = false, pendingText = null;
  function isSpeaking() { if (speaking && performance.now() > speakUntil) { speaking = false; speakingUrgent = false; } return speaking; }
  function speak(text, urgent, onend) {
    if (!S.speakOn) return false;
    const fin = (err) => { if (onend) { const f = onend; onend = null; try { f(err); } catch (e) {} } };
    // 1) Doğal ses (Antalia, çevrimdışı) hazırsa onu kullan; değilse ya da hata verirse telefonun sesine düş.
    const V = window.UmayVoice;
    if (V && S.natural && V.can(text)) {
      if (speaking && 'speechSynthesis' in window) { try { speechSynthesis.cancel(); } catch (e) {} }
      speaking = true; speakingUrgent = !!urgent; speakUntil = performance.now() + 20000;   // güvenlik süresi; asıl bitiş onend ile
      V.rate = S.rate;
      const ok = V.speak(text, (err) => { speaking = false; speakingUrgent = false; speakUntil = 0; if (speaker) speaker.touch(performance.now()); fin(err); });
      if (ok) return true;
      speaking = false; speakingUrgent = false; speakUntil = 0;
    }
    if (V) V.stop();
    if (!('speechSynthesis' in window)) return false;
    if (speaking) speechSynthesis.cancel();        // yalnızca kendi acil durumumuz çağırır (bkz. handleSpeech)
    const u = new SpeechSynthesisUtterance(text);
    u.lang = 'tr-TR'; if (trVoice) u.voice = trVoice; u.rate = S.rate;
    // iOS'ta bazen "bitti" olayı hiç gelmez; konuşma süresini kendimiz tahmin edip kilidi zamanla açarız.
    const est = Math.max(1500, (text.length * 95) / (S.rate || 1) + 900);
    speakUntil = performance.now() + est; speaking = true; speakingUrgent = !!urgent;
    const done = () => { speaking = false; speakingUrgent = false; speakUntil = 0; if (speaker) speaker.touch(performance.now()); };
    u.onend = u.onerror = () => { done(); fin(); };
    speechSynthesis.speak(u); return true;
  }
  el.test.addEventListener('click', () => {
    pickVoice();
    if (window.UmayVoice) { UmayVoice.unlock(); if (S.natural) UmayVoice.load(voiceStatus); }
    const V = window.UmayVoice, useNatural = V && S.natural && V.can('Merhaba, sizi dinliyorum.');
    if (!useNatural && !('speechSynthesis' in window)) { setStatus('Bu tarayıcı sesli okumayı desteklemiyor.', true); return; }
    if (V) V.stop();
    if ('speechSynthesis' in window) speechSynthesis.cancel();
    speaking = false;
    speak('Merhaba, sizi dinliyorum.', false);
    if (NAT()) { onGlasses().then((g) => setStatus(g ? 'Ses gözlükten veriliyor.' : S.out === 'phone' ? 'Ses telefondan veriliyor.' : 'Gözlük hoparlörü bağlı değil, ses telefondan veriliyor.')); return; }
    if (useNatural) setStatus('Doğal ses (çevrimdışı) kullanılıyor.');
    else if (V && S.natural && V.loading) setStatus('Doğal ses yükleniyor, şimdilik telefonun sesi: ' + (trVoice ? trVoice.name : 'varsayılan'));
    else setStatus(trVoice ? 'Türkçe ses: ' + trVoice.name : 'Telefonda Türkçe ses bulunamadı; ayarlardan Türkçe ses paketini yükleyin.', !trVoice);
  });

  /* ---------- model ---------- */
  let cfg = null, session = null, grids = null, inputName = 'images', outName = 'output';
  const N = () => cfg.input;
  const work = document.createElement('canvas');
  const wctx = work.getContext('2d', { willReadFrequently: true });
  let inBuf = null;

  async function loadModel() {
    setStatus('Model yükleniyor…');
    cfg = await (await fetch('config.json', { cache: 'no-cache' })).json();
    const buf = await (await fetch(cfg.model)).arrayBuffer();
    if (window.ort && window.ort.__preset) {            // yalnızca test için
      session = await ort.InferenceSession.create(buf, {});
    } else {
      // Bazı telefonlar büyük wasm sürümlerinde "Out of memory" verir; sırayla daha hafif sürümleri dene.
      const CDN = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@';
      const VARIANTS = [
        { name: '1.20 (wasm)', js: CDN + '1.20.1/dist/ort.wasm.min.js', base: CDN + '1.20.1/dist/' },
        { name: '1.16', js: CDN + '1.16.3/dist/ort.min.js', base: CDN + '1.16.3/dist/' },
        { name: '1.14', js: CDN + '1.14.1/dist/ort.min.js', base: CDN + '1.14.1/dist/' }
      ];
      const errs = [];
      // iOS/Safari: paylaşımlı bellek isteyen yeni sürümler "Out of memory" verir; eski, tek iş parçacıklı sürümle başla.
      if (/iP(hone|ad|od)|Macintosh.*Safari(?!.*Chrome)/.test(navigator.userAgent) && 'ontouchend' in document) VARIANTS.reverse();
      // APK'da ve çevrimdışı kullanımda ORT uygulamanın içinden gelir (vendor/ort16); yoksa internetten denenir.
      VARIANTS.unshift({ name: '1.16 yerel', js: 'vendor/ort16/ort.min.js', base: 'vendor/ort16/' });
      for (const v of VARIANTS) {
        try {
          setStatus('Model yükleniyor… (' + v.name + ')');
          window.ort = undefined; await loadScript(v.js);
          if (!window.ort) throw new Error('kütüphane yüklenemedi');
          ort.env.wasm.wasmPaths = v.base; ort.env.wasm.numThreads = 1; ort.env.wasm.proxy = false;
          session = await ort.InferenceSession.create(buf, { executionProviders: ['wasm'], graphOptimizationLevel: 'all' });
          el.sEng.textContent = 'ort ' + v.name; break;
        } catch (e) { errs.push(v.name + ': ' + (e && e.message || e)); session = null; }
      }
      if (!session) throw new Error('Model çalıştırılamadı. ' + errs.join(' | '));
    }
    inputName = session.inputNames ? session.inputNames[0] : 'images';
    outName = session.outputNames ? session.outputNames[0] : 'output';
    work.width = work.height = N();
    inBuf = new Float32Array(3 * N() * N());
    grids = C.makeGrids(N(), cfg.strides);
  }

  function preprocess() {
    const n = N(), vw = el.video.videoWidth, vh = el.video.videoHeight;
    const r = Math.min(n / vw, n / vh), w = Math.round(vw * r), h = Math.round(vh * r);
    wctx.fillStyle = 'rgb(114,114,114)'; wctx.fillRect(0, 0, n, n);
    wctx.drawImage(el.video, 0, 0, w, h);
    const d = wctx.getImageData(0, 0, n, n).data, plane = n * n;
    const bgr = cfg.bgr !== false, k = cfg.scale255 === false ? 1 / 255 : 1;
    for (let i = 0, p = 0; i < plane; i++, p += 4) {
      const R = d[p], G = d[p + 1], B = d[p + 2];
      if (bgr) { inBuf[i] = B * k; inBuf[plane + i] = G * k; inBuf[2 * plane + i] = R * k; }
      else { inBuf[i] = R * k; inBuf[plane + i] = G * k; inBuf[2 * plane + i] = B * k; }
    }
    return r;
  }

  const cropC = document.createElement('canvas'), cropX = cropC.getContext('2d', { willReadFrequently: true });
  function addColors(dets) {
    for (const d of dets) {
      const cl = cfg.classes[d.cls]; if (!cl || !cl.color) continue;
      const bw = d.x2 - d.x1, bh = d.y2 - d.y1; if (bw < 5 || bh < 5) continue;
      const k = Math.min(1, 64 / Math.max(bw, bh)), w = Math.max(4, Math.round(bw * k)), h = Math.max(4, Math.round(bh * k));
      cropC.width = w; cropC.height = h;
      cropX.drawImage(el.video, d.x1, d.y1, bw, bh, 0, 0, w, h);
      const lc = C.lightColor(cropX.getImageData(0, 0, w, h).data, w, h); d.color = lc.color; d.dbg = lc.dbg;
    }
    return dets;
  }

  async function detect() {
    const r = preprocess();
    const t = new ort.Tensor('float32', inBuf, [1, 3, N(), N()]);
    const res = await session.run({ [inputName]: t });
    const out = res[outName].data;
    let boxes = C.decode(out, grids, cfg.classes.length, Math.min(S.thr, 0.9), cfg.rawDecode !== false);
    boxes = C.nms(boxes, 0.45, 40);
    return addColors(C.toFrame(boxes, r, el.video.videoWidth, el.video.videoHeight));
  }

  /* ---------- çizim ---------- */
  const octx = el.overlay.getContext('2d');
  function clearOverlay() { octx.clearRect(0, 0, el.overlay.width, el.overlay.height); }
  const COLN = { kirmizi: 'kırmızı', sari: 'sarı', yesil: 'yeşil' };
  function draw(dets) {
    const vw = el.video.videoWidth, vh = el.video.videoHeight;
    paint(dets.filter((d) => cfg.classes[d.cls].say).map((d) => ({ x: d.x1, y: d.y1, w: d.x2 - d.x1, h: d.y2 - d.y1, near: C.nearness(d, vw, vh) >= NEAR,
      label: (d.color ? COLN[d.color] + ' ' : '') + cfg.classes[d.cls].tr + ' %' + Math.round(d.score * 100) })), vw, vh);
  }
  /* Kutular köşe işaretiyle çizilir; yakın olan turuncu olur. */
  function paint(list, vw, vh) {
    const cw = el.overlay.clientWidth, ch = el.overlay.clientHeight, dpr = Math.min(2, window.devicePixelRatio || 1);
    if (el.overlay.width !== Math.round(cw * dpr) || el.overlay.height !== Math.round(ch * dpr)) { el.overlay.width = Math.round(cw * dpr); el.overlay.height = Math.round(ch * dpr); }
    octx.setTransform(dpr, 0, 0, dpr, 0, 0); octx.clearRect(0, 0, cw, ch);
    if (!S.boxes) return;
    const sc = Math.max(cw / vw, ch / vh), ox = (cw - vw * sc) / 2, oy = (ch - vh * sc) / 2;   // object-fit: cover
    octx.font = '600 14px Lexend,system-ui,sans-serif'; octx.textBaseline = 'middle'; octx.lineCap = 'round'; octx.lineJoin = 'round';
    for (const o of list) {
      const x = o.x * sc + ox, y = o.y * sc + oy, w = o.w * sc, h = o.h * sc, k = Math.min(26, w / 3, h / 3), col = o.near ? '#ffb42e' : '#5fd3d3';
      octx.strokeStyle = col; octx.lineWidth = 3; octx.beginPath();
      [[x, y, 1, 1], [x + w, y, -1, 1], [x, y + h, 1, -1], [x + w, y + h, -1, -1]].forEach(([a, b, i, j]) => { octx.moveTo(a + k * i, b); octx.lineTo(a, b); octx.lineTo(a, b + k * j); });
      octx.stroke();
      const tw = octx.measureText(o.label).width + 16, lx = Math.max(4, Math.min(cw - tw - 4, x)), ly = Math.max(74, Math.min(ch - 60, y - 28));
      octx.fillStyle = col; octx.beginPath(); octx.roundRect(lx, ly, tw, 24, 8); octx.fill();
      octx.fillStyle = '#04110e'; octx.fillText(o.label, lx + 8, ly + 12.5);
    }
  }

  /* ---------- ana döngü ---------- */
  let alerts = false;        // tehdit modu: yalnızca açıkken nesneler söylenir
  let running = false, stream = null, speaker = null, wakeLock = null, lastDets = [];
  let frames = 0, tFps = 0;
  const NEAR = 0.5;   // 'yakın' eşiği (nearness)

  async function wake() {
    if (nativeMode) return;   // arka plan servisinde ekranın açık kalması gerekmez
    try { if ('wakeLock' in navigator) { wakeLock = await navigator.wakeLock.request('screen'); } } catch (e) {}
  }
  document.addEventListener('visibilitychange', () => { if (running && document.visibilityState === 'visible') wake(); });

  /* ---------- Android arka plan servisi (ekran kapalıyken de çalışır) ---------- */
  const NAT = () => (window.Capacitor && Capacitor.isNativePlatform && Capacitor.isNativePlatform() && Capacitor.Plugins && Capacitor.Plugins.UmayNative && Capacitor.Plugins.UmayNative.startService) ? Capacitor.Plugins.UmayNative : null;
  let nativeMode = false, natTimer = null;
  if (NAT()) setOut(S.out);                   // yerel taraf ayarı bilsin
  async function startNative(n) {
    setStatus('Arka plan servisi açılıyor…');
    await n.startService({ thr: S.thr, rep: S.rep, fps: S.fps, rate: S.rate, vibrate: S.vibrate, src: S.src, espRot: S.espRot });
    attachNative(n);
  }
  /* Servis zaten çalışıyorsa (uygulama kapatılıp açılsa bile) arayüzü ona bağlar. */
  function attachNative(n) {
    if (natTimer) clearInterval(natTimer);
    nativeMode = true; running = true;
    el.idle.hidden = true; el.snap.disabled = true; goBtn(true);
    setStatus('');
    if (window.UmayVoice && S.natural) UmayVoice.load(voiceStatus);   // cevaplar için doğal ses
    previewLoop(n);
    let lastSay = null;
    let bad = 0, hadErr = false;
    natTimer = setInterval(async () => {
      try {
        const st = await n.serviceStatus();
        if (st.say && st.say !== lastSay) { lastSay = st.say; if (!(window.UmayCmd && UmayCmd.active)) setSay(st.say, /^(Dikkat|Durun)/.test(st.say), 'umay'); }
        if (st.alerts !== alerts) { alerts = !!st.alerts; emit('alerts', alerts); }
        emit('nav', st.nav || null);
        el.rateinfo.textContent = (st.camFps || st.fps) && previewOn ? (st.camFps || st.fps).toFixed(1) + ' kare/sn' : '';
        el.sMs.textContent = st.ms + ' ms'; el.sFps.textContent = (st.fps || 0).toFixed(1) + ' kare/sn'; el.sEng.textContent = 'yerel ' + (st.info || '') + (st.depth ? ' · ' + st.depth : '');
        if (st.err) { setStatus(st.err, true); hadErr = true; }
        else if (hadErr) { hadErr = false; setStatus(''); }
        if (!st.running && ++bad >= 3 && nativeMode) { stop(true); setStatus(st.err || 'Servis durdu.', true); }
        else if (st.running) bad = 0;
      } catch (e) {}
    }, 600);
  }

  /* Servisin kamera görüntüsünü ekranda gösterir (tanıtım ve prototip için). Uygulama arka plandayken istenmez, pil harcamaz. */
  let previewOn = false;
  async function previewLoop(n) {
    if (previewOn) return; previewOn = true; let seq = -1, seen = false;
    while (nativeMode && running) {
      if (document.hidden || !S.preview) { el.live.hidden = true; clearOverlay(); el.idle.hidden = document.hidden || S.preview; if (!el.idle.hidden) idleText('Kamera çalışıyor, görüntü kapalı.'); await new Promise((r) => setTimeout(r, 500)); continue; }
      const t0 = performance.now();
      try {
        const f = await n.frame({ seq });
        if (f.b64) { seq = f.seq; el.live.src = 'data:image/jpeg;base64,' + f.b64; el.live.hidden = false; el.idle.hidden = true; seen = true; await el.live.decode().catch(() => {}); drawNative(JSON.parse(f.boxes || '[]')); }
        else if (!seen) { el.idle.hidden = false; idleText('Kamera açılıyor…'); }
      } catch (e) {}
      await new Promise((r) => setTimeout(r, Math.max(8, (S.src === 'esp32' ? 33 : 90) - (performance.now() - t0))));
    }
    previewOn = false; el.live.hidden = true; el.live.removeAttribute('src'); clearOverlay();
  }
  function idleText(t) { el.idle.querySelector('p').textContent = t; }
  function drawNative(b) {
    const vw = el.live.naturalWidth || 3, vh = el.live.naturalHeight || 4;
    paint(b.map((o) => ({ x: o.x * vw, y: o.y * vh, w: o.w * vw, h: o.h * vh, near: o.near, label: o.n + ' %' + o.s })), vw, vh);
  }

  (async () => {
    const n = NAT(); if (!n) return;
    try { const st = await n.serviceStatus(); if (st && st.running) attachNative(n); } catch (e) {}
  })();

  async function start() {
    el.go.disabled = true;
    try {
      if (window.UmayVoice) UmayVoice.unlock();   // doğal ses için ses bağlamı, dokunuşun içinde açılmalı
      const nat = NAT();
      if (nat) {
        try { await startNative(nat); return; }
        catch (e) {
          nativeMode = false; running = false;
          if (S.src === 'esp32') throw e;          // gözlük kamerası seçiliyken sessizce telefon kamerasına geçme
          setStatus('Arka plan servisi açılamadı (' + (e && e.message || e) + '); tarayıcı moduna geçiliyor…', true);
        }
      }
      if (S.src === 'esp32') throw new Error('Gözlük kamerası yalnızca Android uygulamasında çalışır.');
      // sesi kullanıcı dokunuşuyla "uyandır" (iOS/Android kısıtı)
      if ('speechSynthesis' in window) { pickVoice(); const u = new SpeechSynthesisUtterance(' '); u.volume = 0; speechSynthesis.speak(u); }
      setStatus('Kamera açılıyor…');
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) throw new Error('Bu tarayıcıda kamera kullanılamıyor. Adres https:// ile başlamalı.');
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false });
      el.video.srcObject = stream; await el.video.play();
      if (!session) await loadModel();
      if (window.UmayVoice && S.natural) UmayVoice.load(voiceStatus);   // nesne modeli yüklendikten sonra (bellek için sırayla)
      speaker = new C.Speaker({ repeatMs: S.rep * 1000, nearThr: NEAR });
      running = true; tFps = performance.now(); frames = 0; el.idle.hidden = true; el.snap.disabled = false;
      goBtn(true); setStatus(''); wake(); loop();
    } catch (e) {
      setStatus(friendly(e), true); stop(true);
    } finally { el.go.disabled = false; }
  }
  function friendly(e) {
    const m = (e && (e.name || '')) + ' ' + (e && e.message || e);
    if (/NotAllowed|Permission/i.test(m)) return 'Kamera izni verilmedi. Tarayıcı ayarlarından izin verip tekrar deneyin.';
    if (/NotFound|Devices/i.test(m)) return 'Kamera bulunamadı.';
    if (/NotReadable/i.test(m)) return 'Kamera başka bir uygulama tarafından kullanılıyor.';
    return String(e && e.message || e);
  }
  function stop(keepStatus) {
    if (nativeMode) {
      nativeMode = false; if (natTimer) { clearInterval(natTimer); natTimer = null; }
      const n = NAT(); if (n) { try { n.stopService(); } catch (e) {} }
    }
    running = false;
    if (stream) stream.getTracks().forEach(t => t.stop()); stream = null; el.video.srcObject = null;
    try { if (wakeLock) wakeLock.release(); } catch (e) {} wakeLock = null;
    try { speechSynthesis.cancel(); } catch (e) {}
    if (window.UmayVoice) UmayVoice.stop();
    speaking = false; speakingUrgent = false; speakUntil = 0;
    clearOverlay(); el.idle.hidden = false; el.snap.disabled = true;
    goBtn(false); idleText('Kamera kapalı. Sağ üstteki güç düğmesiyle açabilirsiniz.'); setSay('Kamera kapatıldı'); el.rateinfo.textContent = '';
    alerts = false; emit('alerts', false); emit('nav', null);
    if (!keepStatus) setStatus('');
  }
  el.go.addEventListener('click', () => { running ? stop() : start(); });

  let ensureP = null;
  /* sesli komut modülü (voice-cmd.js) için küçük köprü */
  window.UmayApp = {
    running: () => running,
    rate: () => S.rate,
    esp: () => S.src === 'esp32',
    show: (t, who) => setSay(t, false, who),
    introAlways: () => !!S.introAlways,
    alertsOn: () => alerts,
    /* Kamera/servis kapalıysa açar; hazır olunca true döner. */
    ensure: () => {
      if (running) return Promise.resolve(true);
      if (!ensureP) ensureP = (async () => {
        await start(); const n = NAT();
        if (nativeMode && n) for (let i = 0; i < 40; i++) { const st = await n.serviceStatus().catch(() => ({})); if (st.running) return true; if (st.err) return false; await new Promise((r) => setTimeout(r, 100)); }
        return running && !nativeMode;
      })().catch(() => false).finally(() => { ensureP = null; });
      return ensureP;
    },
    setAlerts: async (on) => {
      if (nativeMode) { try { await NAT().setAlerts({ on }); } catch (e) { return; } }
      if (on && speaker) speaker.tracks.clear();
      alerts = on; emit('alerts', on);
    },
    status: (t, err) => setStatus(t, err),
    say: (t, cb) => { const p = S.speakOn; S.speakOn = true; try { return speak(t, false, cb); } finally { S.speakOn = p; } },
    /* Sesli ayar değiştirme: what = rate | rep | thr (dir>0: hızlı/sık/hassas), vib | contrast | big | volkey (on: true/false) */
    tune: async (what, dir, on) => {
      const LIM = { rate: [0.7, 1.5, 0.1], rep: [3, 20, 3], thr: [0.25, 0.75, 0.05] };
      let msg = '';
      if (LIM[what]) {
        const [lo, hi, st] = LIM[what]; const old = S[what];
        const d = (what === 'rate' ? 1 : -1) * dir;                         // rep ve thr küçülünce daha sık / daha hassas
        S[what] = Math.min(hi, Math.max(lo, Math.round((old + d * st) * 100) / 100));
        if (S[what] === old) return what === 'rate' ? (dir > 0 ? 'Konuşma zaten en hızlı.' : 'Konuşma zaten en yavaş.') : what === 'rep' ? (dir > 0 ? 'Uyarılar zaten en sık.' : 'Uyarılar zaten en seyrek.') : (dir > 0 ? 'Hassasiyet zaten en yüksek.' : 'Hassasiyet zaten en düşük.');
        msg = what === 'rate' ? (dir > 0 ? 'Konuşma hızlandı.' : 'Konuşma yavaşladı.') : what === 'rep' ? (dir > 0 ? 'Uyarılar sıklaştı.' : 'Uyarılar seyrekleşti.') : (dir > 0 ? 'Hassasiyet artırıldı.' : 'Hassasiyet azaltıldı.');
      } else if (what === 'vib') { S.vibrate = !!on; msg = on ? 'Titreşim açıldı.' : 'Titreşim kapatıldı.'; }
      else if (what === 'contrast') { S.contrast = !!on; msg = on ? 'Yüksek kontrast açıldı.' : 'Yüksek kontrast kapatıldı.'; }
      else if (what === 'big') { S.big = !!on; msg = on ? 'Büyük yazı açıldı.' : 'Büyük yazı kapatıldı.'; }
      else if (what === 'fall') { try { await NAT().setPref({ key: 'fall', value: !!on }); } catch (e) {} msg = on ? 'Düşme algılama açıldı.' : 'Düşme algılama kapatıldı.'; }
      else if (what === 'shake') { try { await NAT().setPref({ key: 'shake', value: !!on }); } catch (e) {} msg = on ? 'Sallayınca acil durum açıldı.' : 'Sallayınca acil durum kapatıldı.'; }
      else if (what === 'out') {
        await setOut(on ? 'glasses' : 'phone');
        if (on) for (let i = 0; i < 15 && !(await onGlasses()); i++) await new Promise((r) => setTimeout(r, 200));      // bağlanması için en çok 3 sn
        msg = !on ? 'Ses artık telefondan gelecek.' : (await onGlasses()) ? 'Ses artık gözlükten gelecek.' : 'Gözlük hoparlörü bağlı değil. Bağlanınca ses oradan gelecek.';
      }
      else if (what === 'volkey') { try { await NAT().setPref({ key: 'volkey', value: !!on }); } catch (e) {} msg = on ? 'Ses tuşuna iki kez basınca dinleme açıldı.' : 'Ses tuşuyla dinleme kapatıldı.'; }
      saveS(); syncUI(); if (speaker) speaker.repeatMs = S.rep * 1000;
      try { const n = NAT(); if (n && running) await n.tuneService({ thr: S.thr, rep: S.rep, fps: S.fps, rate: S.rate, vibrate: S.vibrate }); } catch (e) {}
      return msg;
    },
    stopSpeech: () => {
      if (window.UmayVoice) UmayVoice.stop();
      try { speechSynthesis.cancel(); } catch (e) {}
      speaking = false; speakingUrgent = false; speakUntil = 0;
    }
  };

  async function loop() {
    let tickN = 0;
    while (running) {
      const t0 = performance.now();
      try {
        if (el.video.readyState >= 2 && el.video.videoWidth) {
          const dets = await detect(); lastDets = dets;
          const ms = performance.now() - t0;
          draw(dets);
          handleSpeech(dets);
          frames++; tickN++;
          el.sMs.textContent = Math.round(ms) + ' ms';
          const now = performance.now();
          if (now - tFps >= 1000) { el.sFps.textContent = el.rateinfo.textContent = (frames * 1000 / (now - tFps)).toFixed(1) + ' kare/sn'; frames = 0; tFps = now; }
        }
      } catch (e) { setStatus('Algılama hatası: ' + (e.message || e), true); await new Promise(r => setTimeout(r, 800)); }
      const wait = Math.max(0, 1000 / S.fps - (performance.now() - t0));
      await new Promise(r => setTimeout(r, wait));
    }
  }

  function handleSpeech(dets) {
    if (!alerts) return;
    if (window.UmayCmd && window.UmayCmd.active) return;   // sesli komut konuşması sürerken nesne uyarısı okunmaz
    const now = performance.now();
    const cands = C.candidates(dets, cfg.classes, el.video.videoWidth, el.video.videoHeight, NEAR);
    speaker.repeatMs = S.rep * 1000;
    const ready = speaker.update(cands, now);
    if (!ready.length) { if (!cands.length && !isSpeaking()) setSay('Yol açık görünüyor'); return; }
    const urgent = ready[0].urgent;
    // Konuşma sürerken: yalnızca acil uyarı, ve yalnızca sıradan bir cümleyi böler. Acil cümle asla yarıda kesilmez.
    if (isSpeaking() && !(urgent && !speakingUrgent)) return;
    const top = urgent ? ready.slice(0, 1) : ready.slice(0, 2);   // acilde tek ve kısa cümle
    const text = top.map(C.phrase).join('. ');
    setSay(text, urgent, 'umay');
    if (speak(text, urgent) || !S.speakOn) {
      top.forEach(c => speaker.markSaid(c, now));
      if (urgent && S.vibrate && navigator.vibrate) { try { navigator.vibrate([120, 60, 120]); } catch (e) {} }
    }
  }

  /* ---------- fotoğraf kaydet (ince ayar verisi) ---------- */
  el.snap.addEventListener('click', () => {
    if (!running) return;
    const c = document.createElement('canvas'); c.width = el.video.videoWidth; c.height = el.video.videoHeight;
    c.getContext('2d').drawImage(el.video, 0, 0);
    c.toBlob(b => {
      const a = document.createElement('a'); a.href = URL.createObjectURL(b);
      const d = new Date(), p = n => String(n).padStart(2, '0');
      a.download = 'umay_' + d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + '_' + p(d.getHours()) + p(d.getMinutes()) + p(d.getSeconds()) + '.jpg';
      document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
      setStatus('Fotoğraf kaydedildi');
    }, 'image/jpeg', 0.92);
  });

  window.addEventListener('pagehide', () => { if (running && !nativeMode) stop(true); });
  window.__umay = { get lastDets() { return lastDets; } };   // yalnızca test için
})();
