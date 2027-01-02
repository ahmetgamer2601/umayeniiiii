/* UMAY doğal ses: Antalia-2 Mini (çevrimdışı, cihazda çalışır). Android uygulamasında ses telefonun yerel motorunda, çok
   çekirdekle üretilir (native/UmayTts.java); Web Worker yalnızca metni okunuşa çevirir. Tarayıcıda model de Web Worker'da
   çalışır; bu dosya sadece onu yükler, cümleleri sıraya koyar, sesi çalar ve son söylenenleri önbellekte tutar.
   Yüklenemezse ya da hata verirse UmayVoice.ready false kalır / failed true olur; app.js telefonun kendi sesine düşer. */
(function () {
  'use strict';
  const SR = 48000, WORKER_URL = 'antalia/js/worker.js';
  const V = { ready: false, failed: false, loading: false, progress: 0, enabled: true, reason: '', rate: 1, native: false };
  const NAT = () => { const c = window.Capacitor, n = c && c.isNativePlatform && c.isNativePlatform() && c.Plugins && c.Plugins.UmayNative; return n && n.voiceLoad && n.voiceSay ? n : null; };
  let worker = null, ctx = null, nextTime = 0, sources = [], cur = null, nextId = 1, errs = 0, onStatus = null;
  const cache = new Map();           // metin -> [Float32Array ...]  (en son kullanılan sonda)
  const CACHE_MAX = 24, CACHE_MAX_SEC = 6;

  function status() { if (onStatus) { try { onStatus(V); } catch (e) {} } }
  function fail(why) { V.failed = true; V.ready = false; V.loading = false; V.reason = String(why || ''); status(); }

  function audioCtx() {
    if (!ctx) {
      try { ctx = new (window.AudioContext || window.webkitAudioContext)({ sampleRate: SR, latencyHint: 'interactive' }); }
      catch (e) { try { ctx = new (window.AudioContext || window.webkitAudioContext)(); } catch (e2) { return null; } }
    }
    if (ctx.state === 'suspended') { try { ctx.resume(); } catch (e) {} }
    return ctx;
  }
  /* Kullanıcı dokunuşunun içinde çağır (iOS/Android ses kilidi). */
  V.unlock = function () {
    const c = audioCtx(); if (!c) return;
    try { const b = c.createBuffer(1, 1, SR), s = c.createBufferSource(); s.buffer = b; s.connect(c.destination); s.start(0); } catch (e) {}
  };

  V.load = function (cb) {
    if (cb) onStatus = cb;
    if (V.loading || V.ready || V.failed) { status(); return; }
    V.loading = true; status();
    const n = NAT();
    if (n) {
      Promise.all([n.voiceLoad(), textWorker()]).then(() => { V.native = true; V.ready = true; V.loading = false; status(); })
        .catch((e) => { V.reason = String((e && e.message) || e); if (worker) { worker.terminate(); worker = null; } loadWeb(); });   // yerel motor açılmadıysa tarayıcı motoru
      return;
    }
    loadWeb();
  };
  function loadWeb() {
    // Önce gereken tüm dosyalar var mı bak; eksik varsa adını ekranda göster (telefonda konsol olmadığı için).
    const NEED = ['models/manifest.json', 'models/text.int8.onnx', 'models/cond.int8.onnx', 'models/flow.int8.onnx', 'models/vocoder.int8.onnx',
      'assets/frontend-data.json.gz'];
    Promise.all(NEED.map((f) => fetch('antalia/' + f, { method: 'HEAD', cache: 'no-store' })
      .then((r) => (r.ok ? null : f + ' (' + r.status + ')')).catch(() => f + ' (erişilemedi)')))
      .then((res) => {
        const missing = res.filter(Boolean);
        if (missing.length) { fail('Eksik dosya: ' + missing.join(', ')); return; }
        startWorker();
      });
  }
  /* Yalnızca metni okunuşa çeviren hafif worker (yerel motor için). */
  function textWorker() {
    return new Promise((ok, no) => {
      worker = new Worker(WORKER_URL, { type: 'module' });
      worker.onerror = (e) => no(new Error('metin worker: ' + ((e && e.message) || 'yüklenemedi')));
      worker.onmessage = ({ data: m }) => {
        if (m.type === 'ready') ok();
        else if (m.type === 'error') { if (m.id === undefined) no(new Error(m.message)); else endNative(m.id, new Error(m.message)); }
        else if (m.type === 'chunks' && cur && cur.id === m.id) {
          if (!m.chunks.length) { endNative(m.id); return; }
          NAT().voiceSay({ chunks: m.chunks, steps: V.steps, rate: cur.rate }).then((r) => { if (r && r.first >= 0) V.lastFirstMs = r.first; errs = 0; endNative(m.id); }, (e) => endNative(m.id, e));
        }
      };
      worker.postMessage({ type: 'init', textOnly: true });
    });
  }
  function endNative(id, err) {
    if (!cur || cur.id !== id) return;
    const cb = cur.onend; cur = null;
    if (err && ++errs >= 3) fail('yerel ses: ' + ((err && err.message) || err));
    if (cb) { try { cb(err); } catch (e) {} }
  }

  function startWorker() {
    try { worker = new Worker(WORKER_URL, { type: 'module' }); }
    catch (e) { fail('worker: ' + (e && e.message || e)); return; }
    worker.onerror = (ev) => { fail('worker yüklenemedi' + (ev && ev.message ? ': ' + ev.message : '')); };
    worker.onmessage = (ev) => {
      const m = ev.data;
      if (m.type === 'progress') { V.progress = m.total ? Math.min(1, m.loaded / m.total) : 0; status(); }
      else if (m.type === 'ready') { V.ready = true; V.loading = false; status(); }
      else if (m.type === 'error') {
        if (m.id === undefined) { fail(m.message); return; }          // başlatma hatası
        errs++;
        if (cur && cur.id === m.id) { cur.done = true; checkEnd(cur); }
        if (errs >= 3) fail('üretim hataları: ' + m.message);
      }
      else if (cur && m.id === cur.id) {
        if (m.type === 'chunk') { cur.chunks.push(m.audio); schedule(m.audio); }
        else if (m.type === 'done') { cur.done = true; remember(cur); checkEnd(cur); }
      }
    };
    worker.postMessage({ type: 'init', backend: 'wasm', threads: 1, precision: 'int8', ortMode: 'legacy' });
  }

  function schedule(audio) {
    const c = audioCtx(); if (!c || !cur) return;
    const u = cur, buf = c.createBuffer(1, audio.length, SR);
    buf.copyToChannel(audio, 0);
    const src = c.createBufferSource(); src.buffer = buf; src.connect(c.destination);
    if (!u.started) { nextTime = c.currentTime + 0.01; u.started = true; V.lastFirstMs = Math.round(performance.now() - (u.t0 || performance.now())); }
    const at = Math.max(nextTime, c.currentTime + 0.005);
    src.start(at); nextTime = at + buf.duration;
    u.scheduled++; sources.push(src);
    src.onended = () => { u.ended++; checkEnd(u); };
  }
  function checkEnd(u) {
    if (cur !== u || !u.done || u.ended < u.scheduled) return;
    const cb = u.onend; cur = null; sources = [];
    if (cb) { try { cb(); } catch (e) {} }
  }
  function remember(u) {
    if (u.fromCache || !u.chunks.length) return;
    const sec = u.chunks.reduce((a, c) => a + c.length, 0) / SR;
    if (sec > CACHE_MAX_SEC) return;
    cache.delete(u.key); cache.set(u.key, u.chunks);
    while (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value);
  }

  /* ---------- hazır kayıtlar (voices/): model yüklenmeden, anında doğal ses ---------- */
  let clips = null, audio = null;      // Android'de kaydı yerel taraf çalar: gözlük hoparlörü bağlıysa ses oradan çıkar
  fetch('voices/index.txt').then((r) => (r.ok ? r.text() : '')).then((t) => {
    clips = new Map(); t.split('\n').forEach((l) => { const k = l.lastIndexOf('|'); if (k > 0) clips.set(l.slice(0, k), l.slice(k + 1).trim()); });
  }).catch(() => {});
  V.can = (text) => V.enabled && ((clips && clips.has(text)) || (V.ready && !V.failed));
  function clip(text, onend) {
    const f = clips && clips.get(text); if (!f || !/^[0-9a-f]+\.ogg$/.test(f)) return false;
    V.stop();
    const n = NAT();
    if (n && n.speak) {
      const id = nextId++; cur = { id, onend, native: true };
      n.speak({ text, lang: 'tr', clipOnly: true }).then(() => endNative(id), () => { if (cur && cur.id === id) { cur = null; web(f, onend); } });
      return true;
    }
    web(f, onend); return true;
  }
  function web(f, onend) {
    const a = audio = new Audio('voices/' + f); let d = false;
    const end = () => { if (d || audio !== a) return; d = true; audio = null; if (onend) onend(); };
    a.onended = end; a.onerror = end; a.play().catch(end);
  }

  /* Cümleyi seslendir. Kabul edilirse true döner (onend bittiğinde çağrılır); false ise çağıran başka ses kullanmalı. */
  V.speak = function (text, onend) {
    if (!V.enabled) return false;
    if (clip(String(text || '').trim(), onend)) return true;
    if (!V.ready || V.failed) return false;
    text = String(text || '').trim(); if (!text) return false;
    if (!/[.!?]$/.test(text)) text += '.';
    if (V.native) {
      cur = { id: nextId++, onend, native: true, rate: V.rate };
      worker.postMessage({ type: 'chunks', id: cur.id, text });
      return true;
    }
    const c = audioCtx(); if (!c) return false;
    V.stop();
    const u = cur = { id: nextId++, onend, chunks: [], done: false, started: false, scheduled: 0, ended: 0, key: text, fromCache: false };
    const hit = cache.get(text);
    if (hit) { cache.delete(text); cache.set(text, hit); u.fromCache = true; hit.forEach(schedule); u.done = true; checkEnd(u); return true; }
    u.t0 = performance.now();
    worker.postMessage({ type: 'synth', id: u.id, text, seed: 0, steps: V.steps });
    return true;
  };
  /* Çalanı kes (onend çağrılmaz; çağıran durumu kendisi sıfırlar). */
  V.stop = function () {
    if (audio) { const a = audio; audio = null; try { a.pause(); } catch (e) {} }
    for (const s of sources) { s.onended = null; try { s.stop(); } catch (e) {} }
    if (cur && cur.native) { try { NAT().stopSpeak().catch(() => {}); } catch (e) {} }
    else if (cur && worker) worker.postMessage({ type: 'stop', id: nextId });       // kesilen cümlenin üretimi sıradakini bekletmesin
    sources = []; cur = null; nextTime = 0;
  };
  V.speaking = function () { return !!cur || !!audio; };
  V.cacheSize = function () { return cache.size; };

  V.steps = 4; try { const st = parseInt(localStorage.getItem('umay.steps') || '4', 10); if (st >= 2 && st <= 8) V.steps = st; } catch (e) {}
  V.lastFirstMs = 0;
  window.UmayVoice = V;
})();
