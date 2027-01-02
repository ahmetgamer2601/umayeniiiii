/* UMAY konuşma yöneticisi: dinler, umay-nlu.js ile anlar, gerekirse yapay zekaya sorar, işi yapar ve cevaplar.
   Yalnızca Android uygulamasında (yerel eklenti varken) çalışır. */
(function (root) {
  'use strict';
  const U = root.UmayCmd, L = root.UmayLines;
  const { norm, parse, yesNo, pickBest, numWord, distWords } = U;

  /* ---------- tarayıcı / uygulama tarafı ---------- */
  const N = () => root.Capacitor && root.Capacitor.isNativePlatform && root.Capacitor.isNativePlatform() && root.Capacitor.Plugins && root.Capacitor.Plugins.UmayNative;
  const A = () => root.UmayApp;
  let aiWarned = false, busy = false, stopAll = false, skip = null, sayGen = 0, contactCache = null, contactAt = 0, btn = null, recent = '', lastCmd = '', sosArm = false;
  const AI = () => !!(root.UmayAI && UmayAI.available);

  /* Ses yönlendirme: 1) hazır doğal kayıt (anında) 2) doğal Antalia (varsayılan) 3) Android sesi. "Hızlı ses" modunda 2 atlanır. */
  const FAST = () => { try { return localStorage.getItem('umay.voice') === 'fast'; } catch (e) { return false; } };
  const state = (v) => { try { root.dispatchEvent(new CustomEvent('umay:state', { detail: v })); } catch (e) {} };
  /* Konuşur ve bitince döner. Kullanıcı düğmeye dokunursa (skip) hemen kesilir. */
  async function say(text, quiet) {
    if (stopAll || !text) return;
    if (!quiet) { A().show(text, 'umay'); if (!/\?$|^Duyamadım/.test(text)) recent = text; }
    state('speaking');
    const cut = new Promise((r) => { skip = r; });
    const t0 = Date.now(), n0 = text.length;
    const how = await Promise.race([voice(text), cut]);
    skip = null;
    if (logRec) (logRec.say = logRec.say || []).push({ how: how || 'kesildi', ms: Date.now() - t0, n: n0, ilk: how === 'antalia' && root.UmayVoice ? root.UmayVoice.lastFirstMs : undefined });     // ilk: sesin başlaması kaç ms sürdü
  }
  async function voice(text) {
    const rate = A().rate ? A().rate() : 1, n = N(), gen = ++sayGen;
    const V = root.UmayVoice;
    const lim = (p, ms) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('zaman aşımı')), ms))]);
    const max = 8000 + n0(text);
    if (n && n.speak) { try { await lim(n.speak({ text, lang: 'tr', rate, clipOnly: true }), max); return 'klip'; } catch (e) {} }
    if (gen !== sayGen) return '';
    if (!FAST() && V && !V.failed) {
      for (let i = 0; i < 25 && V.loading && !V.ready; i++) await new Promise((r) => setTimeout(r, 100));   // doğal ses birazdan hazırsa bekle
      if (gen !== sayGen) return '';
      if (V.ready) {
        const ok = await new Promise((res) => {
          let acc = false; try { acc = A().say(text, (err) => res(!err)); } catch (e) { acc = false; }
          if (!acc) { res(false); return; }
          setTimeout(() => res(true), max);
        });
        if (ok) return 'antalia';
      }
    }
    if (gen !== sayGen) return '';
    if (n && n.speak) { try { await lim(n.speak({ text, lang: 'tr', rate }), max); return 'android'; } catch (e) {} }
    return new Promise((res) => {
      let ok = false; try { ok = A().say(text, () => res('tarayıcı')); } catch (e) { ok = false; }
      if (!ok) res('');
      setTimeout(() => res('tarayıcı'), max);
    });
  }
  const n0 = (t) => t.length * 130;
  async function hush() { sayGen++; try { A().stopSpeech(); } catch (e) {} try { await N().stopSpeak(); } catch (e) {} if (skip) skip('kesildi'); }

  /* Uzun süren iş (yapay zeka, harita) beklenirken "hemen bakıyorum" gibi hazır bir cümle söyler; cevap erken gelirse söylemez. */
  async function during(kind, job) {
    let done = false; const p = Promise.resolve(job); const mark = () => { done = true; };
    p.then(mark, mark);
    const settled = p.then(() => {}, () => {});
    state('thinking');
    await Promise.race([settled, new Promise((r) => setTimeout(r, 250))]);
    if (!done) {
      await say(L.pick(L[kind], kind), true);
      if (!done) { state('thinking'); await Promise.race([settled, new Promise((r) => setTimeout(r, 4500))]); }
      if (!done && !stopAll) { await say(L.pick(L.wait, 'wait'), true); if (!done) state('thinking'); }
    }
    return p;
  }
  function saveLog(rec) {
    try {
      const a = JSON.parse(localStorage.getItem('umay.cmdlog') || '[]'); a.push(rec);
      localStorage.setItem('umay.cmdlog', JSON.stringify(a.slice(-40)));
    } catch (e) {}
  }
  U.getLog = function () { try { return localStorage.getItem('umay.cmdlog') || '[]'; } catch (e) { return '[]'; } };
  function vib() { try { if (navigator.vibrate) navigator.vibrate(70); } catch (e) {} }
  let lastAlts = [], logRec = null;
  const CMD_WORDS = ['Umay', 'not al', 'notlarımı oku', 'hava nasıl', 'tekrar söyle', 'durum özeti', 'acil durum kişisini belirle', 'tehdit modunu aç', 'tehdit modunu kapat', 'önümde ne var', 'neredeyim', 'gitmek istiyorum', 'en yakın eczane', 'navigasyonu kapat', 'ne kadar kaldı', 'ara', 'mesaj gönder', 'alarm kur', 'saat kaç', 'sesi aç', 'sesi kıs', 'evet', 'hayır', 'tamam', 'iptal', 'pil ne kadar'];
  function bias() {
    const names = (contactCache || []).slice(0, 150).map((c) => c.name).filter(Boolean);
    return CMD_WORDS.concat(names);
  }
  let preAI = null, gFail = 0, heardCb = null;
  /* Telefonun canlı tanıyıcısı: konuşurken yazıyı gösterir, kesin bir komut duyunca beklemeden bitirir. */
  async function google(kind) {
    const t0 = Date.now(); let timer = null, shown = '';
    heardCb = (t) => {
      if (t === shown) return; shown = t; A().show(t, 'user'); clearTimeout(timer);
      if (kind === 'command' && U.instant(t)) timer = setTimeout(() => { try { N().endListen(); } catch (e) {} }, 450);
    };
    try {
      const r = await N().listen({ lang: 'tr-TR', offline: !navigator.onLine, bias: bias(), silenceMs: kind === 'dictate' ? 1500 : kind === 'short' ? 600 : 900 });     // mesaj yazdırırken nefes payı bırak
      gFail = 0;
      lastAlts = ((r && r.alternatives) || []).filter(Boolean);
      if (!lastAlts.length && r && r.text) lastAlts = [r.text];
      if (logRec) logRec.listen.push({ ms: Date.now() - t0, heard: lastAlts.slice(0, 4), mode: 'tanıyıcı' });
      return lastAlts[0] || '';
    } finally { clearTimeout(timer); heardCb = null; }
  }
  /* Yedek yol: ses kaydı → Whisper (Groq) ya da Gemini. */
  async function recorded(kind) {
    const t0 = Date.now();
    const rec = await N().recordUtterance({ maxMs: 15000, startTimeoutMs: 6000, silenceMs: kind === 'dictate' ? 1100 : 750 });
    const tRec = Date.now() - t0; lastAlts = [];
    if (!rec.speech) { if (logRec) logRec.listen.push({ ms: tRec, heard: [], mode: 'ses', silent: true }); return ''; }
    A().show('Anlıyorum…'); state('thinking');
    const names = (contactCache || []).slice(0, 60).map((c) => c.name).filter(Boolean).join(', '), t1 = Date.now();
    let heard = '', mode = '';
    if (UmayAI.gkey) {
      try { heard = await UmayAI.transcribe(rec.b64, names); mode = 'groq-whisper'; } catch (e) { if (logRec) logRec.aiErr = 'whisper: ' + ((e && e.message) || e); if (!UmayAI.hasGemini) throw e; }
    }
    if (!mode) {
      const r = await UmayAI.hear(rec.b64, names, kind === 'command' ? 'command' : 'dictate');
      heard = String((r && r.heard) || '').trim(); mode = 'gemini-ses';
      if (kind === 'command' && heard) preAI = { text: heard, r };
    }
    lastAlts = heard ? [heard] : [];
    if (logRec) logRec.listen.push({ ms: tRec, aiMs: Date.now() - t1, audioMs: rec.ms, heard: lastAlts, mode });
    return heard;
  }
  /* kind: 'short' (evet/hayır), 'command', 'name' (kişi, yer adı), 'dictate' (mesaj metni) */
  async function listenOnce(kind) {
    if (stopAll) return '';
    preAI = null; lastAlts = [];
    const canRec = () => root.UmayAI && UmayAI.available && N().recordUtterance;
    const order = gFail >= 2 && canRec() ? [recorded, google] : [google, recorded];
    let err = null;
    for (const f of order) {
      if (f === recorded && !canRec()) continue;
      vib(); A().show('Sizi dinliyorum…', 'listen'); state('listening');
      try { const t = await f(kind); return stopAll ? '' : t; }
      catch (e) { err = e; if (f === google) gFail++; if (/izni/i.test(String(e && e.message))) break; }
      if (stopAll) return '';
    }
    throw err || new Error('dinlenemedi');
  }
  async function listen(kind) {
    kind = kind || 'name';
    let t = await listenOnce(kind);
    if (!t && !stopAll) { await say('Sizi duyamadım. Tekrar söyler misiniz?'); t = await listenOnce(kind); }
    if (t) A().show(t, 'user');
    return t;
  }
  async function ask(q) {
    const sf = say;
    await sf(q);
    if (stopAll) return false;
    let t = await listenOnce('short'); let r = yesNo(t);
    if (r === null && lastAlts.length) for (const a of lastAlts) { r = yesNo(a); if (r !== null) break; }
    if (r === null && !stopAll) { await sf('Evet ya da hayır der misiniz?'); t = await listenOnce('short'); r = yesNo(t); if (r === null) for (const a of lastAlts) { r = yesNo(a); if (r !== null) break; } }
    return r === true;
  }
  async function contacts() {
    if (contactCache && Date.now() - contactAt < 300000) return contactCache;
    const r = await N().contacts(); contactCache = r.list || []; contactAt = Date.now(); return contactCache;
  }
  async function pickContact(queries, shown) {
    const qs = (Array.isArray(queries) ? queries : [queries]).filter(Boolean);
    const list = await contacts();
    if (!list.length) { await say('Rehberinize erişemedim ya da rehber boş. Rehber iznini kontrol edin.'); return null; }
    let r = {}, part = null;
    for (const q of qs) { r = pickBest(q, list); if ((r.best || r.ambiguous) && !r.partial) break; if (r.partial && !part) part = r; r = {}; }
    if (!r.best && !r.ambiguous && part) {                    // ismin yalnızca bir kısmı tuttu: yanlış kişiye gitmesin diye sor
      if (part.ambiguous) r = part;
      else if (await ask((shown || qs[0]) + ' adında birini bulamadım. ' + part.best.name + ' olabilir mi?')) return part.best;
      else return null;
    }
    if (r.ambiguous) {
      const names = r.ambiguous.map((c) => c.name);
      await say('Birkaç kişi buldum: ' + names.join(', ') + '. Hangisi?');
      const t = await listen(); if (!t) return null;
      const nth = norm(t).match(/\b(birinci|ilk|ikinci|ucuncu|sonuncu)/), at = nth ? { birinci: 0, ilk: 0, ikinci: 1, ucuncu: 2, sonuncu: r.ambiguous.length - 1 }[nth[1]] : -1;
      let r2 = r.ambiguous[at] ? { best: r.ambiguous[at] } : {}; if (!r2.best) for (const q of [t].concat(lastAlts)) { r2 = pickBest(q, r.ambiguous); if (r2.best || r2.ambiguous) break; }
      if (!r2.best) { await say('Hangisi olduğunu anlayamadım. Kişinin adını ve soyadını söyleyerek tekrar deneyin.'); return null; }     // tahminle yanlış kişiye gitmesin
      r = r2;
    }
    if (!r.best && AI() && !stopAll) {                          // yerel arama bulamadı: yapay zeka adaylar arasından önerir, kararı kullanıcı verir
      const w = shown || qs[0], cand = U.near(qs.join(' '), list.map((c) => c.name), 30);
      const nm = cand.length ? await during('think', UmayAI.pickName(w, cand, 'rehber kaydı')).catch(() => '') : '';
      const hit = nm && list.find((c) => c.name === nm);
      if (hit && await ask(hit.name + ' mı demek istediniz?')) return hit;
      if (hit) return null;
    }
    if (!r.best) { const w = shown || qs[0]; await say((w ? w + ' adında ' : '') + 'bir kişi bulamadım.'); return null; }
    return r.best;
  }
  function getPrefs() { try { return JSON.parse(localStorage.getItem('umay.prefs') || '{}'); } catch (e) { return {}; } }
  function setPrefs(o) { try { localStorage.setItem('umay.prefs', JSON.stringify(Object.assign(getPrefs(), o))); } catch (e) {} }
  const dot = (s) => (/[.!?]$/.test(s) ? s : s + '.');
  const needAsk = () => !getPrefs().noConfirm;
  function getNotes() { try { return JSON.parse(localStorage.getItem('umay.notes') || '[]'); } catch (e) { return []; } }
  function setNotes(l) { try { localStorage.setItem('umay.notes', JSON.stringify(l.slice(-100))); } catch (e) {} }
  function getPlaces() { try { return JSON.parse(localStorage.getItem('umay.places') || '[]'); } catch (e) { return []; } }
  function timeWords(h, m) { return numWord(h) + (m ? ' ' + numWord(m) : (h === 0 ? '' : '')); }

  const mins = (s) => { const m = Math.max(1, Math.round(s / 60)); return m >= 60 ? numWord(Math.floor(m / 60)) + ' saat' + (m % 60 ? ' ' + numWord(m % 60) + ' dakika' : '') : numWord(m) + ' dakika'; };
  const SAVED = { eve: 'ev', evim: 'ev', evime: 'ev', evimize: 'ev', is: 'is yeri', ise: 'is yeri', 'is yerim': 'is yeri', 'is yerime': 'is yeri', isyerim: 'is yeri', okulum: 'okul' };
  /* Yeri bulur, doğru yer mi diye sorar, yürüyüş yönlendirmesini başlatır. */
  async function goTo(name) {
    const n = N();
    if (!name) {
      await say('Nereye gitmek istiyorsunuz?'); const t = await listen(); if (!t) return;
      const u = U.understand([t].concat(lastAlts)); if (u.c.type === 'cancel') return say('Tamam, vazgeçtim.');
      name = u.c.type === 'goto' && u.c.name ? u.c.name : U.cleanDest(t);
    }
    if (!name) return;
    if (!(await A().ensure())) return say('Kamerayı açamadım. Kamera iznini kontrol edin.');
    let to = null; const k = SAVED[norm(name)] || norm(name);
    const saved = getPlaces().find((p) => norm(p.name) === k);
    if (saved) to = { name: saved.name, lat: saved.lat, lon: saved.lng };
    else if (k === 'ev' || k === 'is yeri') return say(k === 'ev' ? 'Evinizin yeri kayıtlı değil. Evdeyken, burayı ev olarak kaydet deyin.' : 'İş yerinizin konumu kayıtlı değil. Oradayken, burayı iş yeri olarak kaydet deyin.');
    for (let round = 0; !to && round < 2; round++) {
      const cat = U.category(name); let r;
      try { r = await during('find', n.navFind({ q: cat ? cat.label : name, tag: cat ? cat.tag : '' })); }
      catch (e) {
        if (logRec) logRec.navErr = String((e && e.message) || e);
        if (/izni/i.test(String(e && e.message))) return say('Konum izni gerekiyor. Lütfen izin verin.');
        if (await ask('Harita bilgisine ulaşamadım. Google Haritalar uygulamasında açayım mı?')) return n.navigate({ dest: name });
        return say('Tamam, vazgeçtim.');
      }
      if (!r.found) return say('Konumunuzu bulamadım. Telefonun konumu açık mı kontrol edin.');
      const list = (r.list || []).slice(0, 3);
      if (!list.length) {
        if (round) return say('Bu yeri bulamadım.');
        await say('Bu yeri bulamadım. Adını daha açık söyler misiniz?'); const t = await listen(); if (!t) return;
        const u = U.understand([t].concat(lastAlts)); if (u.c.type === 'cancel') return say('Tamam, vazgeçtim.');
        name = u.c.type === 'goto' && u.c.name ? u.c.name : U.cleanDest(t); continue;
      }
      for (let i = 0; i < list.length && !to; i++) {
        const p = list[i];
        if (await ask((i ? 'Peki, ' : '') + p.name + (p.addr ? ', ' + p.addr : '') + '. Buraya ' + distWords(p.dist) + ' uzaklıkta. Oraya gidelim mi?')) to = p;
        else if (stopAll) return;
      }
      if (!to) return say('Tamam, vazgeçtim.');
    }
    if (!to) return;
    if (to.dist > 6000 && await ask('Burası yürümek için uzak. Toplu taşıma için Google Haritalar uygulamasında açayım mı?')) return n.navigate({ dest: to.lat + ',' + to.lon });
    if (stopAll) return;
    let r;
    try { r = await during('route', n.navStart({ name: to.name, lat: to.lat, lon: to.lon })); }
    catch (e) {
      if (logRec) logRec.navErr = String((e && e.message) || e);
      if (await ask('Yürüyüş yolunu çizemedim. Google Haritalar uygulamasında açayım mı?')) return n.navigate({ dest: to.lat + ',' + to.lon });
      return say('Tamam, vazgeçtim.');
    }
    await say(to.name + ' için yol hazır. Toplam ' + distWords(r.total) + ', yaklaşık ' + mins(r.seconds) + '.' + (r.street ? ' ' + r.street + ' üzerinden başlıyoruz.' : ''));
    if (!A().alertsOn()) await say('Engelleri de söylememi isterseniz tehdit modunu aç deyin.');
    await say('Karşıya geçerken önce araç seslerini dinleyin.');
  }
  async function known(names) { try { const l = await contacts(); return names.some((q) => { const r = pickBest(q, l); return r.best || r.ambiguous; }); } catch (e) { return true; } }
  /* Yerel çözüm tutmadı (rehberde/uygulamalarda yok): aynı cümleyi yapay zekaya sor. */
  function retryAI(c) { return viaAI(c.retry, lastAlts, Object.assign({}, c, { retry: null }), c.name ? [c.name] : []); }

  /* Komutu çalıştırır. true dönerse sohbet sürer (cevaptan sonra yeniden dinlenir). */
  async function runCmd(c, names) {
    const n = N();
    switch (c.type) {
      case 'cancel': { const s = n.sosCancel ? await n.sosCancel().catch(() => ({})) : {}; return s && s.was ? undefined : say('Tamam.'); }
      case 'none': return say('Tamam.');
      case 'help': return say('Tehdit modunu açıp önünüzdeki engelleri söyleyebilir, sizi istediğiniz yere adım adım götürebilirim. Ayrıca yeni mesajlarınızı okuyabilir, konumunuzu yakınınızla paylaşabilir, kameraya bakıp önünüzde ne olduğunu, parayı, rengi ya da yazıyı söyleyebilir, birini arayabilir, WhatsApp mesajı atabilir, konumunuzu söyleyebilir, acil durum mesajı gönderebilir, mesaj gönderebilir, not alabilir, hava durumunu, saati, tarihi ve pil durumunu söyleyebilir, sesi açıp kısabilir, alarm kurabilir ve uygulama açabilirim.');
      case 'hello': await say(L.pick(L.small.hello, 'hello')); return true;
      case 'thanks': return say(L.pick(L.small.thanks, 'thanks'));
      case 'who': return say(L.small.who[0]);
      case 'how': await say(L.pick(L.small.how, 'how')); return true;
      case 'small': await say(L.pick(L.small[c.key], c.key)); return c.key === 'here' || c.key === 'lost';
      case 'threat': {
        if (!(await A().ensure())) return say('Kamerayı açamadım. Kamera iznini kontrol edin.');
        await A().setAlerts(c.on);
        return say(c.on ? 'Tehdit modu açık. Önünüzdeki engelleri söylüyorum.' : 'Tehdit modu kapalı. Engelleri artık söylemiyorum.');
      }
      case 'time': { const d = new Date(); return say('Saat ' + timeWords(d.getHours(), d.getMinutes()) + (d.getMinutes() ? '.' : ' tam.')); }
      case 'date': {
        const d = new Date();
        const mon = d.toLocaleDateString('tr-TR', { month: 'long' }), wd = d.toLocaleDateString('tr-TR', { weekday: 'long' });
        return say('Bugün ' + numWord(d.getDate()) + ' ' + mon + ', ' + wd + '.');
      }
      case 'battery': { const b = await n.battery(); return say('Pil yüzde ' + numWord(b.percent) + (b.charging ? ', şarj oluyor.' : '.')); }
      case 'volume': { await n.volume({ dir: c.dir, steps: 2 }); return say(c.dir > 0 ? 'Ses artırıldı.' : 'Ses azaltıldı.'); }
      case 'alarm': {
        let h = c.hour, m = c.minute;
        if (h === null) {
          await say('Saat kaça kurayım?');
          const t = await listen(); if (!t) return;
          const r = parse('alarm ' + t); if (r.hour === null && lastAlts.length) { for (const a of lastAlts) { const r2 = parse('alarm ' + a); if (r2.hour !== null) { Object.assign(r, r2); break; } } } if (r.hour === null) return say('Saati anlayamadım.');
          h = r.hour; m = r.minute;
        }
        await n.alarm({ hour: h, minute: m });
        return say(c.rel ? numWord(c.rel >= 60 && c.rel % 60 === 0 ? c.rel / 60 : c.rel) + (c.rel >= 60 && c.rel % 60 === 0 ? ' saat' : ' dakika') + ' sonrasına alarm kuruldu.' : 'Alarm ' + timeWords(h, m) + ' için kuruldu.');
      }
      case 'open': {
        const r = await n.apps(); const b = pickBest(c.name, (r.list || []).map((x) => ({ name: x.label, pkg: x.pkg })));
        let app = b.best || (b.ambiguous && b.ambiguous[0]);
        if (!app && c.retry) return retryAI(c);
        if (!app && AI()) {
          const l = (r.list || []), nm = await during('think', UmayAI.pickName(c.name, U.near(c.name, l.map((x) => x.label), 30), 'uygulama')).catch(() => ''), hit = nm && l.find((x) => x.label === nm);
          if (hit && await ask(hit.label + ' uygulamasını mı açayım?')) app = { name: hit.label, pkg: hit.pkg };
          else if (hit) return say('Tamam, vazgeçtim.');
        }
        if (!app) return say('Uygulamayı bulamadım.');
        await say(app.name + ' açılıyor.'); return n.launch({ pkg: app.pkg });
      }
      case 'call': {
        let q = c.name;
        if (!q) { await say('Kimi arayayım?'); q = await listen(); if (!q) return; }
        if (c.retry && c.name && !(await known(names))) return retryAI(c);
        const p = await pickContact(c.name ? names : [q], c.show); if (!p) return;
        if (!needAsk() || await ask(p.name + ' aranıyor. Onaylıyor musunuz?')) { return n.call({ number: p.number }); }
        return say('Tamam, vazgeçtim.');
      }
      case 'sms': {
        let q = c.name, msg = U.cleanText(c.text || ''), show = c.show;
        if (c.words && msg) {                                  // "Ayşe Teyze'ye geç kalacağım diye": ismin nerede bittiğine rehber karar verir
          const k = U.nameLen(c.words, await contacts());
          if (k && k < c.words.length) { q = c.words.slice(0, k).join(' '); msg = U.cleanText(c.words.slice(k).join(' ')); names = [q]; show = q; }
        }
        if (!q) { await say('Kime mesaj göndereyim?'); q = await listen(); if (!q) return; }
        if (c.retry && c.name && !(await known(names))) return retryAI(c);
        const p = await pickContact(c.name ? names : [q], show); if (!p) return;
        let read = '';
        if (c.loc) {
          let l; try { l = await n.location(); } catch (e) { return say('Konum izni gerekiyor. Lütfen izin verin.'); }
          if (!l || !l.found) return say('Konumunuzu bulamadım. Telefonun konumu açık mı kontrol edin.');
          msg = 'Konumum: https://maps.google.com/?q=' + l.lat + ',' + l.lng; read = 'şu anki konumunuz';
        }
        if (!msg) {
          await say('Mesajınız nedir?'); msg = await listen('dictate'); if (!msg) return;
          if (/^(iptal|vazgec|vazgectim|bos ver)$/.test(norm(msg))) return say('Tamam, vazgeçtim.');
        }
        read = read || msg;
        if (c.wa) {
          if (!needAsk() || await ask(p.name + ' kişisine WhatsApp mesajı: ' + dot(read) + ' Göndereyim mi?')) {
            const acc = await n.accessStatus().catch(() => ({ enabled: false }));
            if (acc.enabled) {
              await say('WhatsApp açılıyor.');
              try { await n.hideApp(); } catch (e) {}
              const r = await n.whatsappSend({ number: p.number, text: msg });
              try { await n.speak({ text: r.sent ? 'Mesaj gönderildi.' : 'Mesajı yazdım ama gönder tuşunu bulamadım. Lütfen kontrol edin.', lang: 'tr' }); } catch (e) {}
              return;
            }
            await n.openUrl({ url: 'https://wa.me/' + String(p.number).replace(/[^0-9]/g, '').replace(/^00/, '').replace(/^0?(5\d{9})$/, '90$1') + '?text=' + encodeURIComponent(msg), pkg: 'com.whatsapp' });
            return say('WhatsApp açıldı, mesaj yazıldı. Gönder tuşuna sizin basmanız gerekiyor. Kendim göndermem için erişilebilirlik izni verebilirsiniz; bunun için: ayarlardan UMAY Sesli Yönetim\'i açın demeniz yeterli.');
          }
          return say('Tamam, mesajı göndermedim.');
        }
        if (!needAsk() || await ask(p.name + ' kişisine mesaj: ' + dot(read) + ' SMS ücretli olabilir. Göndereyim mi?')) { await n.sms({ number: p.number, text: msg }); return say('Mesaj gönderildi.'); }
        return say('Tamam, mesajı göndermedim.');
      }
      case 'search': {
        let q = c.q;
        if (!q) { await say(c.appName + '\'da neyi arayayım?'); q = await listen(); if (!q) return; }
        const E = encodeURIComponent(q);
        const MAP = { youtube: ['https://www.youtube.com/results?search_query=' + E, 'com.google.android.youtube'], spotify: ['spotify:search:' + E, 'com.spotify.music'], google: ['https://www.google.com/search?q=' + E, null], maps: ['geo:0,0?q=' + E, null], trendyol: ['https://www.trendyol.com/sr?q=' + E, 'com.trendyol'] };
        const m = MAP[c.app] || MAP.google;
        await say(c.appName + '\'da ' + q + ' aranıyor.');
        try { await n.openUrl({ url: m[0], pkg: m[1] }); } catch (e) { return say('Uygulamayı açamadım.'); }
        return;
      }
      case 'ui': {
        const acc = await n.accessStatus().catch(() => ({ enabled: false }));
        if (!acc.enabled) {
          const yes = await ask('Diğer uygulamaları yönetmem için UMAY Sesli Yönetim erişilebilirlik izni gerekiyor. Ayarları açayım mı?');
          if (!yes) return say('Tamam.');
          await say('Ayarlar açılıyor. Yüklü uygulamalar ya da erişilebilirlik listesinde UMAY Sesli Yönetim\'i bulun, açın ve izin verin. Android uyarı gösterirse kısıtlanmış ayarlara izin ver deyin. Bittikten sonra UMAY\'a dönün.');
          return n.openAccessSettings();
        }
        let txt = (c.text || '').replace(/\s*(butonuna|butonu|dugmesine|düğmesine|tusuna|tuşuna|yazisina|yazısına)$/i, '');
        if (c.op === 'type' || c.op === 'tap') { if (!txt) { await say('Ne yazayım?'); txt = await listen(); if (!txt) return; } }
        await say(c.op === 'read' ? 'Ekrana bakıyorum.' : 'Tamam.');
        try { await n.hideApp(); } catch (e) {}
        const r = await n.uiAction({ op: c.op, text: txt, delay: 900 });
        if (!r.ok && c.op === 'tap' && AI()) return runCmd({ type: 'agent', goal: 'Ekranda "' + txt + '" yazan ya da bu anlama gelen düğmeyi bul ve ona bir kez dokun.' }, []);      // birebir yazı yok: ekran ajanı anlamca arasın
        let out = r.ok ? (c.op === 'read' ? (r.text || 'Ekranda okunabilir bir şey bulamadım.') : 'Yapıldı.') : (c.op === 'tap' ? txt + ' diye bir şey bulamadım.' : c.op === 'type' ? 'Yazı alanı bulamadım.' : 'Yapamadım.');
        try { await n.speak({ text: out, lang: 'tr' }); } catch (e) {}
        return;
      }
      case 'agent': {
        const goal = c.goal || '';
        if (!(root.UmayAI && UmayAI.available)) return say('Bu iş için internet ve yapay zeka gerekiyor.');
        const acc = await n.accessStatus().catch(() => ({ enabled: false }));
        if (!acc.enabled) {
          if (!(await ask('Diğer uygulamaları kullanmam için UMAY Sesli Yönetim erişilebilirlik izni gerekiyor. Ayarları açayım mı?'))) return say('Tamam.');
          await say('Ayarlar açılıyor. UMAY Sesli Yönetim\'i bulun, açın ve izin verin. Android uyarı gösterirse kısıtlanmış ayarlara izin ver deyin. Sonra UMAY\'a dönüp isteğinizi tekrar söyleyin.');
          return n.openAccessSettings();
        }
        await say('Tamam, başlıyorum.');
        try { await n.hideApp(); } catch (e) {}
        const steps = []; let finalSay = '';
        const SENS = /(gonder|send|ode|satin|sil|onayla|bagis|transfer|tamamla)/;
        for (let i = 0; i < 12; i++) {
          await new Promise((r) => setTimeout(r, 1300));
          const d = await n.uiAction({ op: 'dump' }); const screen = (d && d.text) || '';
          let st;
          try { st = await UmayAI.agentStep(goal, steps, screen || '(ekran okunamadı)'); } catch (e) { finalSay = 'Yapay zekaya ulaşamadım.'; break; }
          if (st.op === 'done' || st.op === 'fail') { finalSay = st.say || (st.op === 'done' ? 'Tamamlandı.' : 'Yapamadım.'); break; }
          if (st.op === 'wait') { steps.push('bekledim'); continue; }
          if (st.op === 'tap' && SENS.test(norm(st.text || ''))) {
            let ok = false;
            try {
              await n.speak({ text: (st.say || 'Bu işlemi yapayım mı') + '? ' + st.text + ' düğmesine basılacak. Onaylıyor musunuz?', lang: 'tr' });
              try { await n.showApp(); await new Promise((r) => setTimeout(r, 900)); } catch (e2) {}
              const t = await listenOnce('short'); ok = yesNo(t) === true;
              try { await n.hideApp(); } catch (e3) {}
            } catch (e) { ok = false; }
            if (!ok) { finalSay = 'Onay alamadım, durdum.'; break; }
          }
          const r = await n.uiAction({ op: st.op, text: st.text || '' });
          steps.push(st.op + (st.text ? ' ' + st.text : '') + (r && r.ok ? '' : ' (olmadı)'));
          if (i === 11) finalSay = 'Çok adım sürdü, burada durdum.';
        }
        try { await n.speak({ text: finalSay || 'Bitti.', lang: 'tr' }); } catch (e) {}
        return;
      }
      case 'look': {
        if (!(root.UmayAI && UmayAI.hasGemini)) return say('Kameraya bakmam için yapay zeka gerekiyor ama şu an ulaşamıyorum. İnternetinizi kontrol edip biraz sonra tekrar deneyin.');
        if (!(await A().ensure())) return say('Kamerayı açamadım. Kamera iznini kontrol edin.');
        let r;
        try {
          r = await during(c.kind === 'read' ? 'read' : 'look', (async () => {
            let snap = null;
            for (let i = 0; i < 4 && !snap; i++) { try { snap = await n.snapshot(); } catch (e) { await new Promise((x) => setTimeout(x, 700)); } }   // kamera yeni açılıyorsa bekle
            if (!snap) throw new Error('kare yok');
            return UmayAI.look(c.kind, snap.b64, c.target);
          })());
        } catch (e) { if (logRec) logRec.aiErr = String((e && e.message) || e); return say(lookErr(e)); }
        if (logRec) logRec.look = { kind: c.kind, reply: (r.reply || '').slice(0, 120) };
        if (root.UmayAI.note) UmayAI.note(c.kind === 'ask' ? c.target : 'Kameraya bak: ' + c.kind, 'Kamerada gördüğüm: ' + (r.text || r.reply || 'net değil'));
        if (c.kind !== 'read') { await say(r.reply || 'Net göremedim.'); return /^(scene|ask|find|product)$/.test(c.kind) && !A().alertsOn(); }      // devam sorusu sorulabilsin; tehdit modunda uyarılar susmasın diye hemen biter
        const txt = (r.text || '').trim();
        if (!txt) return say(r.reply || 'Yazı göremedim. Kamerayı biraz yaklaştırıp tekrar deneyin.');
        const lang = String(r.lang || 'tr').slice(0, 2).toLowerCase();
        if (lang === 'tr' || !(r.tr || '').trim()) return say('Şöyle yazıyor: ' + txt);
        const NAMES = { en: 'İngilizce', de: 'Almanca', fr: 'Fransızca', es: 'İspanyolca', it: 'İtalyanca', ar: 'Arapça', ru: 'Rusça', ja: 'Japonca', zh: 'Çince', ko: 'Korece' };
        A().show(txt);
        if (await ask('Yabancı dilde bir yazı görüyorum, ' + (NAMES[lang] || 'başka bir dil') + ' görünüyor. Türkçeye çevireyim mi?')) return say('Türkçesi: ' + r.tr);
        return say('Tamam.');
      }
      case 'voicemode':
        try { localStorage.setItem('umay.voice', c.fast ? 'fast' : 'natural'); } catch (e) {}
        return say(c.fast ? 'Hızlı ses açıldı. Hazır cümleler yine doğal, diğerlerini telefonun sesi okuyacak.' : 'Doğal ses açıldı.');
      case 'prefs':
        setPrefs({ noConfirm: !!c.noConfirm });
        return say(c.noConfirm ? 'Tamam, arama ve mesajlarda artık onay sormayacağım. Acil durum mesajları zaten onaysız gider. Geri almak için her seferinde sor deyin.' : 'Tamam, her seferinde onay isteyeceğim.');
      case 'share': {
        if (!(await A().ensure())) return say('Kamerayı açamadım. Kamera iznini kontrol edin.');
        let cur = await n.getSos().catch(() => ({}));
        if (!cur.number) { await say('Önce konumunuzun gideceği bir yakınınızı belirleyelim.'); await runCmd({ type: 'setsos' }, []); cur = await n.getSos().catch(() => ({})); if (!cur.number) return; }
        const acc = await n.accessStatus().catch(() => ({ enabled: false }));
        if (acc.enabled) {
          if (await ask(cur.name + ' kişisine WhatsApp ile bir saat boyunca on dakikada bir konumunuz gönderilecek. WhatsApp her seferinde kısa süre öne gelecek. Onaylıyor musunuz?')) {
            try { await n.shareStart({ number: cur.number, minutes: 60, channel: 'wa' }); } catch (e) { return say('Konum paylaşımı başlatılamadı.'); }
            return say('Konum paylaşımı başladı. Durdurmak için paylaşımı durdur deyin.');
          }
          return say('Tamam, paylaşmadım.');
        }
        if (await ask('Erişilebilirlik izni olmadığı için WhatsApp ile gönderemem. Yalnızca bir kez SMS gönderebilirim ve SMS ücretli olabilir. Bir kez göndereyim mi?')) {
          try { await n.shareStart({ number: cur.number, minutes: 1, channel: 'sms' }); } catch (e) { return say('Konum gönderilemedi.'); }
          return say('Konumunuz SMS ile gönderiliyor.');
        }
        return say('Tamam, göndermedim.');
      }
      case 'stopshare': { const r = await n.shareStop().catch(() => ({})); return say(r.was ? 'Konum paylaşımı durduruldu.' : 'Açık bir konum paylaşımı yok.'); }
      case 'notifs': {
        const na = await n.notifAccess().catch(() => ({ enabled: false }));
        if (!na.enabled) {
          if (!(await ask('Mesajlarınızı okumam için bildirim erişimi izni gerekiyor. Ayarları açayım mı?'))) return say('Tamam.');
          await say('Ayarlar açılıyor. UMAY\'ı bulun, açın ve izin verin. Android uyarı gösterirse kısıtlanmış ayarlara izin ver deyin. Sonra UMAY\'a dönün.');
          return n.openNotifSettings();
        }
        const l = ((await n.notifs()).list || []).slice(0, 5);
        if (!l.length) return say('Yeni mesajınız yok.');
        await say(l.length === 1 ? 'Bir yeni mesajınız var.' : numWord(l.length) + ' yeni mesajınız var.');
        for (const m of l) { await say(m.title + ': ' + m.text); }
        const f = l[0];
        if (await ask(f.title + ' kişisine cevap yazmak ister misiniz?')) {
          await say('Mesajınız nedir?'); const msg = await listen('dictate'); if (!msg) return;
          return runCmd({ type: 'sms', wa: /whatsapp/.test(f.pkg), name: norm(f.title), text: msg }, [norm(f.title)]);
        }
        return;
      }
      case 'walk': {
        if (!c.on) { walkOn = false; return say('Yürüyüş modu kapatıldı.'); }
        if (walkOn) return say('Yürüyüş modu zaten açık.');
        if (!(await A().ensure())) return say('Kamerayı açamadım. Kamera iznini kontrol edin.');
        if (!(root.UmayAI && UmayAI.hasGemini)) return say('Yürüyüş modu için internet gerekiyor.');
        walkOn = true;
        await say('Yürüyüş modu açık. Önemli bir şey görürsem kısaca söyleyeceğim. Kapatmak için yürüyüş modunu kapat deyin.');
        walkLoop();
        return;
      }
      case 'saveplace': {
        let r; try { r = await n.location(); } catch (e) { return say('Konum izni gerekiyor.'); }
        if (!r || !r.found) return say('Konumunuzu bulamadım. Telefonun konumu açık mı kontrol edin.');
        const list = getPlaces().filter((p) => norm(p.name) !== norm(c.name));
        list.push({ name: c.name, lat: r.lat, lng: r.lng, address: r.address || '' });
        try { localStorage.setItem('umay.places', JSON.stringify(list)); } catch (e) {}
        return say('Burayı ' + c.name + ' olarak kaydettim.' + (r.address ? ' ' + r.address + '.' : ''));
      }
      case 'places': {
        const l = getPlaces();
        return say(l.length ? 'Kayıtlı yerleriniz: ' + l.map((p) => p.name).join(', ') + '.' : 'Henüz kayıtlı yeriniz yok. Bir yerdeyken burayı ev olarak kaydet diyebilirsiniz.');
      }
      case 'goto': return goTo(c.name);
      case 'navstop': { const r = await n.navStop().catch(() => ({})); return say(r.was ? 'Navigasyon kapatıldı.' : 'Açık bir navigasyon yok.'); }
      case 'navinfo': {
        const r = await n.navSummary().catch(() => ({}));
        if (!r.on) return say('Açık bir navigasyon yok. Nereye gitmek istediğinizi söyleyebilirsiniz.');
        for (const t of r.texts) await say(t);
        return;
      }
      case 'tune': return say(await A().tune(c.what, c.dir, c.on));
      case 'where': {
        let r; try { r = await n.location(); } catch (e) { return say('Konum izni gerekiyor. Lütfen izin verin.'); }
        if (!r || !r.found) return say('Konumunuzu bulamadım. Telefonun konum özelliği açık mı kontrol edin.');
        return say(r.address ? 'Şu an ' + r.address + ' civarındasınız.' : 'Konumunuzu aldım ama adresini bulamadım. İnternet bağlantısı gerekebilir.');
      }
      case 'sos': {
        const cur = await n.getSos().catch(() => ({}));
        if (!cur.number) { await say('Acil durum kişisi ayarlı değil. Şimdi belirleyelim.'); return runCmd({ type: 'setsos' }, []); }
        if (c.confirm && !(await ask('Yakınınıza acil durum mesajı göndereyim mi?'))) return say('Tamam, göndermedim.');
        sosArm = true;
        await say('Acil durum mesajı gönderiliyor. Vazgeçmek için büyük düğmeye dokunun.');
        if (!sosArm || stopAll) { stopAll = false; return say('Acil durum mesajı iptal edildi.'); }
        sosArm = false;
        let r; try { r = await n.sosNow(); } catch (e) { return say('Mesaj gönderilemedi, SMS izni gerekiyor.'); }
        return say(r.code === 0 ? (r.name || 'Kişi') + ' kişisine acil durum mesajı gönderildi.' : 'Mesaj gönderilemedi. Lütfen telefonu kontrol edin.');
      }
      case 'setsos': {
        await say('Acil durumda kime haber verilsin?');
        const q = await listen(); if (!q) return;
        const p = await pickContact([q].concat(lastAlts)); if (!p) return;
        if (await ask(p.name + ' acil durum kişisi olarak kaydedilsin mi? Acil durumda ona konumunuzu SMS ile göndereceğim.')) {
          await n.setSos({ name: p.name, number: p.number });
          return say('Kaydettim. Telefonu üç dört kez güçlüce sallayarak ya da yardım çağır diyerek acil mesaj gönderebilirsiniz.');
        }
        return say('Tamam, kaydetmedim.');
      }
      case 'tour': return tour();
      case 'repeat': return say(c.last || 'Henüz bir şey söylemedim.');
      case 'note': {
        let txt = (c.text || '').trim();
        if (!txt) { await say('Ne not alayım?'); txt = await listen('dictate'); if (!txt || /^(iptal|vazgec|vazgectim|bos ver)$/.test(norm(txt))) return say('Tamam, vazgeçtim.'); }
        setNotes(getNotes().concat([{ t: txt, at: Date.now() }]));
        return say('Not aldım: ' + dot(txt));
      }
      case 'notes': {
        const l = getNotes(); if (!l.length) return say('Hiç notunuz yok. Not al deyip söylemeniz yeterli.');
        const s = l.slice(-10).reverse();
        await say(l.length === 1 ? 'Bir notunuz var.' : numWord(l.length) + ' notunuz var. En yenisinden başlıyorum.');
        for (let i = 0; i < s.length && !stopAll; i++) await say((s.length > 1 ? numWord(i + 1) + ': ' : '') + dot(s[i].t));
        return;
      }
      case 'notesclear': {
        if (!getNotes().length) return say('Hiç notunuz yok.');
        if (!(await ask('Bütün notlarınız silinecek. Emin misiniz?'))) return say('Tamam, silmedim.');
        setNotes([]); return say('Notlarınız silindi.');
      }
      case 'weather': {
        let l; try { l = await n.location(); } catch (e) { return say('Konum izni gerekiyor. Lütfen izin verin.'); }
        if (!l || !l.found) return say('Konumunuzu bulamadım. Telefonun konumu açık mı kontrol edin.');
        let w; try { w = await during('think', UmayAI.weather(l.lat, l.lng, c.day)); } catch (e) { if (logRec) logRec.aiErr = String((e && e.message) || e); return say('Hava durumunu alamadım. İnternet bağlantısını kontrol edin.'); }
        const deg = (x) => numWord(x) + ' derece', wet = w.rain >= 50 || (w.code >= 51 && w.code < 70) || (w.code >= 80 && w.code < 85) || w.code >= 95, snow = (w.code >= 71 && w.code <= 77) || w.code === 85 || w.code === 86;
        return say((c.day ? 'Yarın hava ' + w.sky + '.' : 'Şu an hava ' + w.sky + ', ' + deg(w.now) + '.') + ' En yüksek ' + deg(w.max) + ', en düşük ' + deg(w.min) + '. Yağış ihtimali yüzde ' + numWord(w.rain) + '.' +
          (snow || w.min <= 0 ? ' Yerler kaygan olabilir, dikkatli yürüyün.' : wet ? ' Yanınıza şemsiye alın, ıslak zemin kaygan olabilir.' : '') + (w.wind >= 40 ? ' Kuvvetli rüzgâr var, araç seslerini duymak zorlaşabilir.' : ''));
      }
      case 'status': {
        const d = new Date(), b = await n.battery().catch(() => null), nv = await n.navSummary().catch(() => ({})), s = await n.serviceStatus().catch(() => ({})), sos = await n.getSos().catch(() => ({}));
        const low = b && b.percent <= 20 && !b.charging;
        await say('Saat ' + timeWords(d.getHours(), d.getMinutes()) + '. ' + (b ? 'Pil yüzde ' + numWord(b.percent) + (b.charging ? ', şarj oluyor. ' : low ? ', şarj etmeniz iyi olur. ' : '. ') : '') +
          'Kamera ' + (s.running ? 'açık' : 'kapalı') + ', tehdit modu ' + (s.alerts ? 'açık' : 'kapalı') + '. ' + (nv.on ? 'Yol tarifi sürüyor. ' : '') + (AI() ? 'Yapay zeka hazır.' : 'Yapay zekaya şu an ulaşamıyorum, basit komutlar çalışıyor.'));
        return sos.number ? undefined : say('Acil durum kişiniz ayarlı değil. Belirlemek için, acil durum kişisini belirle deyin.');
      }
      case 'chat':
        await say(c.reply || 'Bunu tam anlayamadım, tekrar söyler misiniz?');
        return true;
      case 'translate': {
        let reply = c.reply, code = c.code || 'en';
        if (!c.text) {
          await say('Neyi çevireyim?');
          const t = await listen(); if (!t) return false;
          if (!(root.UmayAI && UmayAI.available)) { await say('Çeviri için internet gerekiyor.'); return false; }
          const r = await during('think', UmayAI.ask('"' + t + '" cümlesini ' + (c.lang || 'İngilizce') + ' diline çevir.'));
          reply = r.reply; code = r.target_code || code;
        }
        A().show(reply || '');
        if (!reply) { await say('Çeviremedim.'); return false; }
        if (/^tr/i.test(code)) await say(reply); else { try { await N().speak({ text: reply, lang: code }); } catch (e) { await say('Çeviri ekranda: ' + reply); } }
        return true;
      }
      default: {
        const g = U.suggest([c.text || ''].concat(lastAlts));             // yapay zekaya ulaşılamadı: en yakın bilinen komutu öner
        if (g && !stopAll && await ask('Şunu mu demek istediniz: ' + g + '?')) return runCmd(parse(g), []);
        if (g) return say('Tamam. Başka türlü söyleyebilirsiniz.');
        if (root.UmayAI && !UmayAI.key && !UmayAI.gkey) return say('Bu komutu anlayamadım. Örneğin: Ahmet\'i ara, anneme mesaj gönder, saat kaç.');
        return say(navigator.onLine === false ? 'İnternet olmadığı için bunu anlayamadım. Basit komutları söyleyebilirsiniz: ara, mesaj gönder, saat kaç, alarm kur.' : 'Bu komutu anlayamadım. Başka türlü söyler misiniz?');
      }
    }
  }

  function fromAI(r, local, names) {
    const t = r.action;
    const nm = (r.name || '').trim();
    if (t === 'call') return [{ type: 'call', name: nm }, nm ? [nm].concat(names) : names];
    if (t === 'sms') return [{ type: 'sms', name: nm, text: U.cleanText(r.text || ''), show: nm }, nm ? [nm].concat(names) : names];
    if (t === 'alarm') {
      if (r.minutes_from_now > 0) { const d = new Date(Date.now() + r.minutes_from_now * 60000); return [{ type: 'alarm', hour: d.getHours(), minute: d.getMinutes(), rel: r.minutes_from_now }, names]; }
      if (Number.isInteger(r.hour) && r.hour >= 0 && r.hour <= 23) return [{ type: 'alarm', hour: r.hour, minute: Number.isInteger(r.minute) ? r.minute : 0 }, names];
      return [{ type: 'alarm', hour: null, minute: 0 }, names];
    }
    if (t === 'open_app') return [{ type: 'open', name: r.app || nm }, names];
    if (t === 'volume') return [{ type: 'volume', dir: r.direction >= 0 ? 1 : -1 }, names];
    if (t === 'navigate') return [{ type: 'goto', name: r.destination || '' }, names];
    if (t === 'threat_on' || t === 'threat_off') return [{ type: 'threat', on: t === 'threat_on' }, names];
    if (t === 'nav_stop' || t === 'nav_info') return [{ type: t.replace('_', '') }, names];
    if (t === 'translate') return [{ type: 'translate', text: (r.text || '').trim(), code: r.target_code, lang: r.target_language, reply: r.reply }, names];
    if (t === 'whatsapp') return [{ type: 'sms', wa: true, name: nm, text: U.cleanText(r.text || ''), show: nm }, nm ? [nm].concat(names) : names];
    if (t === 'search') { const a = norm(r.app || 'google'); const k = /youtube|yutub/.test(a) ? ['youtube', 'YouTube'] : /spotif/.test(a) ? ['spotify', 'Spotify'] : /harita|maps/.test(a) ? ['maps', 'Harita'] : /trendyol/.test(a) ? ['trendyol', 'Trendyol'] : ['google', 'Google']; return [{ type: 'search', app: k[0], appName: k[1], q: (r.query || r.text || '').trim() }, names]; }
    if (t === 'tap') return [{ type: 'ui', op: 'tap', text: r.text || r.query || '' }, names];
    if (t === 'type_text') return [{ type: 'ui', op: 'type', text: r.text || '' }, names];
    if (t === 'scroll') return [{ type: 'ui', op: r.direction < 0 ? 'scroll_up' : 'scroll_down' }, names];
    if (t === 'back' || t === 'home') return [{ type: 'ui', op: t }, names];
    if (t === 'look') { const k = String(r.kind || ''); return [{ type: 'look', kind: /^ask|soru/.test(k) ? 'ask' : /money|para/.test(k) ? 'money' : /color|renk/.test(k) ? 'color' : /read|oku/.test(k) ? 'read' : /bus|otob/.test(k) ? 'bus' : /traffic|isik/.test(k) ? 'traffic' : /product|urun/.test(k) ? 'product' : /find|bul/.test(k) ? 'find' : 'scene', target: r.query || r.text || '' }, names]; }
    if (t === 'note') return [{ type: 'note', text: (r.text || '').trim() }, names];
    if (t === 'read_notes') return [{ type: 'notes' }, names];
    if (t === 'weather') return [{ type: 'weather', day: r.direction === 1 ? 1 : 0 }, names];
    if (t === 'repeat') return [{ type: 'repeat', last: recent }, names];
    if (t === 'set_emergency_contact') return [{ type: 'setsos' }, names];
    if (t === 'emergency') return [{ type: 'sos', confirm: true }, names];
    if (t === 'share') return [{ type: 'share' }, names];
    if (t === 'stop_share') return [{ type: 'stopshare' }, names];
    if (t === 'read_notifications') return [{ type: 'notifs' }, names];
    if (t === 'agent') return [{ type: 'agent', goal: r.text || '' }, names];
    if (t === 'read_screen') return [{ type: 'ui', op: 'read' }, names];
    if (t === 'chat') return [{ type: 'chat', reply: r.reply }, names];
    return [{ type: t }, names];                       // time, date, battery, help, cancel
  }

  async function viaAI(text, alts, c, names) {
    if (!AI()) return runCmd(c, names);
    let next = '';
    try {
      let r;
      if (preAI && norm(preAI.text) === norm(text)) { r = preAI.r; preAI = null; }
      else { const ta = Date.now(); r = await during('think', UmayAI.ask(text, alts, await context(alts))); if (logRec) logRec.aiMs = Date.now() - ta; }
      const m = fromAI(r, c, names); if (logRec) { logRec.ai = r; logRec.type = m[0].type; logRec.via = 'yapay zeka'; }
      c = m[0]; names = m[1]; next = norm(r.next) && norm(r.next) !== norm(text) ? r.next : ''; lastCmd = c.type;
    } catch (e) {
      const raw = String((e && e.message) || e); if (logRec) logRec.aiErr = raw;
      const why = e && e.status === 429 ? 'kullanım sınırı doldu' : e && (e.status === 401 || e.status === 403) ? 'anahtar geçersiz' : e && e.name === 'AbortError' ? 'yanıt çok geç geldi' : /Failed to fetch|NetworkError/i.test(raw) ? 'bağlantı kurulamadı' : 'bir hata oldu';
      A().status('Yapay zeka: ' + why + ' (' + raw.slice(0, 80) + ')', true);
      if (!aiWarned) { aiWarned = true; await say('Yapay zekaya ulaşamadım, ' + why + '. Basit komutlarla devam ediyorum.'); }
    }
    const more = await runCmd(c, names);
    if (!next || stopAll || depth >= 3) return more;
    depth++; lastAlts = [];
    try { return await handleText(next); } finally { depth--; }
  }
  let depth = 0;
  /* Yapay zekaya kullanıcının o anki durumunu kısaca anlatır: eksik ya da bozuk cümleyi bağlamdan çözsün. */
  async function context(alts) {
    const o = [], lim = (p) => Promise.race([p, new Promise((r) => setTimeout(() => r({}), 400))]).catch(() => ({}));
    const nv = await lim(N().serviceStatus ? N().serviceStatus() : Promise.resolve({}));
    o.push('tehdit modu ' + (A().alertsOn() ? 'açık' : 'kapalı'));
    if (nv && nv.nav) o.push('yol tarifi sürüyor' + (nv.nav.name ? ': ' + nv.nav.name : ''));
    if (walkOn) o.push('yürüyüş modu açık');
    const pl = getPlaces().map((p) => p.name); if (pl.length) o.push('kayıtlı yerler: ' + pl.join(', '));
    if (lastCmd) o.push('önceki iş: ' + lastCmd);
    const who = contactCache ? U.near([].concat(alts || []).join(' '), contactCache.map((c) => c.name), 60).filter((x) => x) : [];
    const good = who.slice(0, 8); if (good.length) o.push('rehberde benzer isimler: ' + good.join(', '));
    return o.join('; ');
  }

  /* Bir cümleyi anla ve çalıştır. true: sohbet sürsün.
     Bilinen komutlar yapay zekaya hiç sorulmadan, anında çalışır; yalnızca anlaşılmayan cümleler yapay zekaya gider. */
  async function handleText(text) {
    const parts = U.split(text);
    if (parts) { let more = false; for (const p of parts) { if (stopAll) break; lastAlts = []; more = await handleOne(p); } return more; }
    return handleOne(text);
  }
  /* Bir iş hata verirse yapay zeka ne olduğunu ve ne yapılabileceğini söyler; izin hataları olduğu gibi bildirilir. */
  async function handleOne(text) {
    try { return await handle(text); }
    catch (e) {
      const msg = String((e && e.message) || e);
      if (/izni|izin/i.test(msg) || stopAll || !AI()) throw e;
      if (logRec) logRec.error = msg;
      const h = await during('think', UmayAI.rescue(text, lastCmd, msg)).catch(() => '');
      if (!h) throw e;
      await say(h); return true;
    }
  }
  async function handle(text) {
    state('thinking');
    const last = recent;
    const alts = [text].concat(lastAlts.filter((a) => a !== text));
    const u = U.understand(alts), c = u.c;
    if (logRec) { logRec.type = c.type; logRec.via = u.fixed ? 'yerel (onarıldı)' : 'yerel'; logRec.heard = alts.slice(0, 4); }
    if (c.type === 'repeat') c.last = last;
    if (U.certain(c, u.text, AI())) {
      lastCmd = c.type;
      if (AI() && /^(call|sms|open)$/.test(c.type)) c.retry = u.text;
      const more = (await runCmd(c, u.names)) === true;
      if (root.UmayAI && UmayAI.note && !/^(look|repeat|cancel|sos)$/.test(c.type)) UmayAI.note(text, recent !== last ? recent : '[' + c.type + ']');
      return more;
    }
    return (await viaAI(text, alts, c, u.names)) === true;
  }

  async function listenQuiet() {
    try { return await listenOnce('command'); } catch (e) { return ''; }
  }

  async function converse(follow) {
    const text = follow ? await listenQuiet() : await listen('command');
    if (!text) { if (!follow && !stopAll) await say('Duyamadım. Hazır olunca düğmeye tekrar dokunun.'); return; }
    if (follow) A().show(text, 'user');
    let cur = text, turns = 0;
    while (cur && turns < 25 && !stopAll) {
      const more = await handleText(cur);
      turns++;
      if (!more || stopAll) break;
      cur = await listenQuiet();
      if (cur) A().show(cur, 'user');
      if (cur && /^(hayir|tesekkur|sag ol|bu kadar|yeter|kapat|tamam|iptal|hoscakal|gorusuruz|sohbeti bitir)/.test(norm(cur))) { if (/^(tesekkur|sag ol)/.test(norm(cur))) await say('Rica ederim.'); break; }
    }
  }

  /* Bakma işinin neden olmadığını söyler: kullanıcı neyi düzelteceğini bilsin. */
  function lookErr(e) {
    const m = String((e && e.message) || e), s = e && e.status;
    if (m === 'kare yok') return 'Kameradan görüntü alamadım. Kameranın bağlantısını kontrol edin.';
    if (s === 401 || s === 403 || /api.?key/i.test(m)) return 'Yapay zeka anahtarı kabul edilmedi.';
    if (s === 429) return 'Yapay zeka kotası doldu. Biraz sonra tekrar deneyin.';
    if (e && e.net) return 'İnternete ulaşamadım. Mobil verinin açık olduğunu kontrol edin.';
    return 'Görüntüyü yorumlayamadım. Tekrar dener misiniz?';
  }

  let walkOn = false;
  async function walkLoop() {
    const t0 = Date.now(); let last = '';
    while (walkOn && Date.now() - t0 < 20 * 60000) {
      await new Promise((r) => setTimeout(r, 9000));
      if (!walkOn) break;
      if (busy || U.active || !(root.UmayAI && UmayAI.hasGemini)) continue;
      try {
        const sn = await N().snapshot();
        const r = await UmayAI.look('walk', sn.b64);
        const tx = String((r && r.reply) || '').trim();
        if (tx && norm(tx) !== last && walkOn && !busy) {
          last = norm(tx);
          await session(() => say(tx));
        }
      } catch (e) {}
    }
    if (walkOn) { walkOn = false; await session(() => say('Yürüyüş modu süresi doldu.')); }
  }

  /* Konuşma süresince arka plan uyarıları susar: UMAY kullanıcının sözünü kesmez. */
  async function session(fn) {
    if (busy) return;
    busy = true; stopAll = false; U.active = true;
    const n = N(), mute = (m) => (n ? n.setMuted({ muted: m }).catch(() => {}) : null);
    const keep = setInterval(() => mute(true), 30000);
    try { await mute(true); try { A().stopSpeech(); } catch (e) {} await fn(); }
    catch (e) {
      const msg = String((e && e.message) || e); if (logRec) logRec.error = msg;
      A().status('Komut hatası: ' + msg, true);
      try { await say(/izni/i.test(msg) ? 'Bunun için izin gerekiyor. Lütfen izin verin.' : 'Bir sorun oldu. Tekrar dener misiniz?'); } catch (e2) {}
    } finally {
      clearInterval(keep); await mute(false);
      busy = false; U.active = false; stopAll = false; state('idle');
    }
  }
  U.busy = () => busy;

  const introEv = (d) => root.dispatchEvent(new CustomEvent('umay:intro', { detail: d }));
  /* Kendini tanıtır. first: ilk açılış, izinleri ve acil kişiyi de sorar. */
  async function tour(first) {
    const n = N();
    try { localStorage.setItem('umay.toured', '1'); } catch (e) {}
    await session(async () => {
      introEv({ on: true });
      try { for (let i = 0; i < L.intro.length && !stopAll; i++) { introEv({ i, n: L.intro.length, text: L.intro[i] }); await say(L.intro[i], true); } }
      finally { introEv({ on: false }); }
      stopAll = false;
      if (first !== true) return;
      await say('Şimdi izinler gerekiyor: kamera, mikrofon, rehber, konum ve mesaj. Telefon sizden izin isteyecek. Her soruya İzin ver deyin ya da yanınızdaki birinden yardım isteyin.');
      try { await n.requestAll(); } catch (e) {}
      A().ensure();
      const cur = await n.getSos().catch(() => ({}));
      if (!cur.number && await ask('Acil durumda haber verilecek bir kişi belirlemek ister misiniz?')) await runCmd({ type: 'setsos' }, []);
      if (!stopAll) await say('Hazırsınız. Ortadaki büyük düğmeye dokunup benimle konuşabilirsiniz. İyi yolculuklar.');
    });
  }
  U.tour = () => tour(false);
  U.skipIntro = async () => { stopAll = true; await hush(); };

  /* Büyük düğme. Boştayken: dinle. UMAY konuşurken: sözünü kes. Dinlerken ya da düşünürken: vazgeç. */
  let curState = 'idle';
  root.addEventListener('umay:state', (e) => { curState = e.detail; });
  U.tap = async function () {
    if (N() && N().sosCancel) { const s = await N().sosCancel().catch(() => ({})); if (s && s.was) { vib(); return; } }      // acil durum geri sayımı: düğme onu durdurur
    if (!busy) return run();
    vib();
    if (sosArm) { sosArm = false; return hush(); }
    if (curState === 'speaking' && skip) return hush();
    stopAll = true; await hush(); try { await N().stopListen(); } catch (e) {}
  };
  /* Ekrandaki kısayollar */
  U.quick = (c) => { if (busy) return; return session(async () => { logRec = null; const more = await runCmd(c, []); if (more) await converse(true); }); };

  async function run() {
    if (busy) return;
    const n = N(); if (!A() || !n) return;
    aiWarned = false; const t0 = Date.now(); logRec = { at: new Date().toISOString(), listen: [] };
    await session(async () => {
      if (!contactCache && localStorage.getItem('umay.toured')) contacts().catch(() => {});     // isim ipuçları arka planda hazırlansın, dinlemeyi geciktirmesin
      await converse();
    });
    if (logRec) { logRec.totalMs = Date.now() - t0; saveLog(logRec); logRec = null; }
  }

  function init() {
    const n = N(); if (!n) return;
    U.available = true;
    try { if (!FAST() && root.UmayVoice && root.UmayVoice.enabled) root.UmayVoice.load(); } catch (e) {}      // doğal ses ilk cevaba hazır olsun
    try { n.addListener('heard', (e) => { if (heardCb && e && e.text) heardCb(e.text); }); n.addListener('level', (e) => { root.UmayLevel = (e && e.v) || 0; }); } catch (e) {}
    const sb = document.getElementById('sosbtn');
    if (sb) {
      const lbl = sb.querySelector('b') || sb, txt = lbl.textContent; let armed = 0;
      sb.addEventListener('click', async () => {
        if (Date.now() - armed > 4000) {
          armed = Date.now(); vib(); lbl.textContent = 'Göndermek için tekrar dokunun';
          setTimeout(() => { if (Date.now() - armed >= 3900) lbl.textContent = txt; }, 4000); return;
        }
        armed = 0; lbl.textContent = txt;
        if (busy) { stopAll = true; await hush(); try { await N().stopListen(); } catch (e) {} for (let i = 0; i < 30 && busy; i++) await new Promise((r) => setTimeout(r, 100)); }
        session(() => runCmd({ type: 'sos' }, []));
      });
    }
    const ss = document.getElementById('sosset'); if (ss) ss.addEventListener('click', () => U.quick({ type: 'setsos' }));
    let first = false; try { first = !localStorage.getItem('umay.toured'); } catch (e) {}
    setTimeout(async () => {
      if (first) { await tour(true); return; }
      A().ensure();
      let talk = false; try { talk = (await N().takeLaunchTalk()).talk; } catch (e) {}
      if (talk) return run();
      if (A().introAlways()) return tour(false);
      session(() => say(L.greet[0]));
    }, 600);
    const talkCheck = async () => {
      try { const r = await N().takeLaunchTalk(); if (r && r.talk) setTimeout(run, 300); } catch (e) {}
    };
    root.addEventListener('umayTalk', talkCheck);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) talkCheck(); });
    try { if (root.UmayAI) { UmayAI.warm(); setInterval(() => UmayAI.warm(), 240000); } } catch (e) {}
    const lb = document.getElementById('cmdlog'), lbox = document.getElementById('cmdlogbox');
    if (lb && lbox) lb.addEventListener('click', () => { lbox.hidden = false; lbox.value = U.getLog(); lbox.focus(); lbox.select(); });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})(typeof window !== 'undefined' ? window : globalThis);
