/* UMAY arayüzü: konuşma küresi, tanıtım ekranı, navigasyon kartı ve kısayollar. */
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id), body = document.body;
  const native = !!(window.Capacitor && Capacitor.isNativePlatform && Capacitor.isNativePlatform());
  document.querySelectorAll('[data-native]').forEach((e) => { e.hidden = !native; });

  /* ---------- küre: logodaki akan çizgiler. Dinlerken sesinize, konuşurken UMAY'ın sesine göre dalgalanır ---------- */
  let state = 'idle', amp = 0.25, spin = 0, last = 0;
  const calm = window.matchMedia('(prefers-reduced-motion: reduce)');
  const COL = { idle: '95,211,211', listening: '232,246,247', thinking: '95,211,211', speaking: '95,211,211' };
  function sphere(cv, t, a, col, lines) {
    const c = cv.getContext('2d'), S = cv.width, R = S * 0.46, m = S / 2;
    c.clearRect(0, 0, S, S); c.lineWidth = S / 190; c.lineCap = 'round';
    for (let i = 1; i < lines; i++) {
      const v = -1 + 2 * i / lines, half = Math.sqrt(1 - v * v);
      c.beginPath();
      for (let k = 0; k <= 44; k++) {
        const u = (-1 + 2 * k / 44) * half, e = 1 - (u * u + v * v);
        const w = Math.sin(u * 3.1 + t) * 0.24 + Math.sin(u * 5.3 - t * 1.4 + v * 2) * 0.1 + Math.sin(u * 9 + t * 2.3 - v * 3) * 0.07 * a;
        const y = m + (v + w * e * (0.55 + a)) * R, x = m + u * R;
        if (k) c.lineTo(x, y); else c.moveTo(x, y);
      }
      c.strokeStyle = 'rgba(' + col + ',' + (0.3 + 0.62 * half) + ')'; c.stroke();
    }
  }
  function frame(now) {
    requestAnimationFrame(frame);
    const intro = !$('intro').hidden, gap = state === 'idle' && !intro ? 66 : 33;
    if (document.hidden || now - last < gap) return;
    const dt = Math.min(0.1, (now - last) / 1000); last = now;
    const lv = window.UmayLevel || 0;
    const want = state === 'listening' ? 0.25 + lv * 1.1 : state === 'speaking' ? 0.45 + 0.35 * Math.abs(Math.sin(now / 130) * Math.sin(now / 310)) : state === 'thinking' ? 0.4 : 0.2;
    amp += (want - amp) * 0.3;
    if (!calm.matches) spin += dt * (state === 'thinking' ? 4.5 : state === 'idle' ? 0.5 : 1.8);
    const col = body.classList.contains('hc') ? '255,225,77' : COL[state];
    if (intro) sphere($('introorb'), spin, amp, col, 34); else sphere($('orb'), spin, amp, col, 24);
  }
  requestAnimationFrame(frame);

  const LBL = { idle: 'Konuş', listening: 'Dinliyorum', thinking: 'Bakıyorum', speaking: 'Sustur' };
  function setState(v) {
    state = LBL[v] ? v : 'idle'; body.dataset.state = state;
    $('orbt').textContent = LBL[state]; $('talk').setAttribute('aria-label', state === 'listening' ? 'Dinliyorum, vazgeçmek için dokunun' : LBL[state]);
    if (state !== 'listening') window.UmayLevel = 0;
  }
  window.addEventListener('umay:state', (e) => setState(e.detail));

  /* ---------- düğmeler ---------- */
  const cmd = () => window.UmayCmd, app = () => window.UmayApp;
  $('talk').addEventListener('click', () => {
    if (cmd() && cmd().available) { cmd().tap(); return; }
    app().ensure(); app().status('Sesli komutlar Android uygulamasında çalışır.');
  });
  $('threat').addEventListener('click', () => {
    const on = !app().alertsOn();
    if (cmd() && cmd().available) { if (!cmd().busy()) cmd().quick({ type: 'threat', on }); return; }
    webThreat(on);
  });
  async function webThreat(on) { if (await app().ensure()) { await app().setAlerts(on); const t = on ? 'Tehdit modu açık. Önünüzdeki engelleri söylüyorum.' : 'Tehdit modu kapalı. Engelleri artık söylemiyorum.'; app().show(t, 'umay'); app().say(t); } }
  $('qgo').addEventListener('click', () => cmd().quick({ type: 'goto', name: '' }));
  $('navx').addEventListener('click', () => cmd().quick({ type: 'navstop' }));
  document.querySelectorAll('[data-q]').forEach((b) => b.addEventListener('click', () => cmd().quick(JSON.parse(b.dataset.q))));
  window.addEventListener('umay:alerts', (e) => {
    body.classList.toggle('threat', e.detail); $('threat').setAttribute('aria-pressed', String(e.detail));
    $('badge').textContent = e.detail ? 'Tehdit modu açık' : 'Tehdit modu kapalı';
  });

  /* ---------- navigasyon kartı ---------- */
  const ARROW = {
    right: 'M7 20v-7a3 3 0 0 1 3-3h8M14 5l5 5-5 5', left: 'M17 20v-7a3 3 0 0 0-3-3H6M10 5l-5 5 5 5',
    'slight right': 'M8 20v-6l8-8M9.500 5.500H17V13', 'slight left': 'M16 20v-6L8 6M14.500 5.500H7V13',
    'sharp right': 'M7 20V6l10 10M17 9v7.500H9.500', 'sharp left': 'M17 20V6L7 16M7 9v7.500h7.500',
    uturn: 'M7 20V10a5 5 0 0 1 10 0v7M13 13.500l4 4 4-4', arrive: 'M12 21s6.500-6 6.500-11.200a6.500 6.500 0 0 0-13 0C5.500 15 12 21 12 21zM12 9.700v.1', straight: 'M12 20V5M6 11l6-6 6 6'
  };
  const dist = (m) => (m >= 1000 ? (m / 1000).toFixed(1).replace('.', ',') + ' km' : Math.max(0, m) + ' m');
  window.addEventListener('umay:nav', (e) => {
    const n = e.detail; $('nav').hidden = !n; body.classList.toggle('navon', !!n); if (!n) return;
    $('navpath').setAttribute('d', ARROW[n.mod] || ARROW.straight);
    $('navd').textContent = dist(n.toNext);
    $('nava').textContent = n.mod === 'arrive' ? 'sonra hedefiniz' : 'sonra ' + n.action + (n.street ? ', ' + n.street : '');
    const wait = n.acc < 0 ? 'Konum bekleniyor' : n.fixAge > 15000 ? 'Konum sinyali kesildi' : 'Konum ±' + n.acc + ' m';
    $('navm').textContent = (n.name ? n.name + ', ' : '') + 'kalan ' + dist(n.remain) + ', ' + Math.max(1, Math.round(n.eta / 60)) + ' dk. ' + wait;
  });

  /* ---------- tanıtım ---------- */
  window.addEventListener('umay:intro', (e) => {
    const d = e.detail;
    if (d.on !== undefined) { $('intro').hidden = !d.on; if (d.on) $('introx').focus({ preventScroll: true }); return; }
    $('introt').textContent = d.text;
    $('introp').replaceChildren(...Array.from({ length: d.n }, (_, i) => { const x = document.createElement('i'); if (i <= d.i) x.className = 'on'; return x; }));
  });
  /* Tarayıcıda (uygulama dışında) aynı tanıtım, hazır ses kayıtlarıyla */
  let webStop = false;
  async function webIntro() {
    const L = window.UmayLines.intro, ev = (d) => window.dispatchEvent(new CustomEvent('umay:intro', { detail: d }));
    webStop = false; ev({ on: true }); setState('speaking');
    for (let i = 0; i < L.length && !webStop; i++) { ev({ i, n: L.length, text: L[i] }); await new Promise((r) => { if (!app().say(L[i], r)) setTimeout(r, 3500); window.__skip = r; }); }
    ev({ on: false }); setState('idle');
  }
  $('introx').addEventListener('click', () => { if (cmd() && cmd().available) cmd().skipIntro(); else { webStop = true; app().stopSpeech(); if (window.__skip) window.__skip(); } });
  $('tourbtn').addEventListener('click', () => { $('settings').close(); if (cmd() && cmd().available) cmd().tour(); else webIntro(); });
  if (native) $('introt').textContent = '';

  /* ---------- ayarlar ---------- */
  $('setbtn').addEventListener('click', () => $('settings').showModal());
  $('setx').addEventListener('click', () => $('settings').close());
  $('settings').addEventListener('click', (e) => { if (e.target === $('settings')) $('settings').close(); });
  $('sosset').addEventListener('click', () => $('settings').close());
  setState('idle');
})();
