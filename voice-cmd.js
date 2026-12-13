/* UMAY sesli komutlar: "Konuş" düğmesine basınca dinler, komutu anlar, gerekirse sesli onay ister.
   Yalnızca Android uygulamasında (yerel eklenti varken) çalışır. Komut çözümleme kısmı saf JS'tir ve Node'da test edilir. */
(function (root) {
  'use strict';

  /* ---------- metin yardımcıları ---------- */
  function norm(s) {
    return String(s || '').replace(/İ/g, 'i').replace(/I/g, 'ı').toLowerCase()
      .replace(/ı/g, 'i').replace(/ş/g, 's').replace(/ğ/g, 'g').replace(/ü/g, 'u').replace(/ö/g, 'o').replace(/ç/g, 'c')
      .replace(/[âä]/g, 'a').replace(/î/g, 'i').replace(/û/g, 'u')
      .replace(/['’`´]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
  }
  function toks(raw) {
    const out = [];
    String(raw || '').trim().split(/\s+/).forEach((w) => { const n = norm(w); if (n) out.push({ n, raw: w }); });
    return out;
  }
  const ONES = { bir: 1, iki: 2, uc: 3, dort: 4, bes: 5, alti: 6, yedi: 7, sekiz: 8, dokuz: 9 };
  const TENS = { on: 10, yirmi: 20, otuz: 30, kirk: 40, elli: 50, altmis: 60, yetmis: 70, seksen: 80, doksan: 90 };
  const ONE_W = ['sıfır', 'bir', 'iki', 'üç', 'dört', 'beş', 'altı', 'yedi', 'sekiz', 'dokuz'];
  const TEN_W = ['', 'on', 'yirmi', 'otuz', 'kırk', 'elli', 'altmış', 'yetmiş', 'seksen', 'doksan'];
  function numWord(n) {
    n = Math.round(n);
    if (n >= 100) return 'yüz';
    if (n < 10) return ONE_W[n];
    return TEN_W[Math.floor(n / 10)] + (n % 10 ? ' ' + ONE_W[n % 10] : '');
  }
  // "yedi otuz", "on iki", "yedi buçuk" gibi kelimeli sayıları okur: [değer, tüketilen] ya da null
  function readNum(t, i) {
    let v = 0, k = i, got = false;
    if (t[k] in TENS) { v = TENS[t[k]]; k++; got = true; }
    if (t[k] in ONES) { v += ONES[t[k]]; k++; got = true; }
    return got ? [v, k - i] : null;
  }

  /* ---------- rehber / uygulama eşleştirme ---------- */
  function stems(w) {
    const out = [];
    for (let k = 0; k <= 4; k++) { const s = w.slice(0, w.length - k); if (s.length >= 3) out.push(s); }
    if (!out.length) out.push(w);
    return out;
  }
  function lev(a, b) {
    const m = a.length, n = b.length; if (!m) return n; if (!n) return m;
    let prev = []; for (let j = 0; j <= n; j++) prev[j] = j;
    for (let i = 1; i <= m; i++) {
      const cur = [i];
      for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = cur;
    }
    return prev[n];
  }
  function scoreName(qWords, name) {
    const cw = norm(name).split(' ').filter(Boolean);
    if (!cw.length) return 0;
    let sc = 0;
    for (const q of qWords) {
      let best = 0;
      for (const c of cw) for (const s of stems(q)) {
        if (c.startsWith(s)) { const v = s.length - 0.5 * (c.length - s.length); if (v > best) best = v; }
        else if (s.length >= 4) {      // tanıyıcı ismi yanlış yazmış olabilir: 1 harf farkı kabul
          const d = lev(s, c.slice(0, s.length));
          if (d <= (s.length >= 7 ? 2 : 1)) { const v = s.length - 1.5 * d - 0.5 * Math.max(0, c.length - s.length); if (v > best) best = v; }
        }
      }
      if (best <= 0) return 0;
      sc += best;
    }
    return sc - 0.3 * Math.max(0, cw.length - qWords.length);
  }
  /* items: [{name, ...}] -> eşleşenler, iyiden kötüye (aynı isimli kayıtlar tek sayılır). */
  function matchNames(query, items) {
    const q = norm(query).split(' ').filter(Boolean);
    if (!q.length) return [];
    const seen = new Map();
    for (const it of items) {
      const sc = scoreName(q, it.name || it.label || '');
      if (sc <= 0) continue;
      const key = norm(it.name || it.label);
      if (!seen.has(key) || seen.get(key).score < sc) seen.set(key, { item: it, score: sc });
    }
    return Array.from(seen.values()).sort((a, b) => b.score - a.score);
  }
  /* Rehberde en iyi eşleşme: {best} ya da {ambiguous:[...]} ya da {} */
  function pickBest(query, items) {
    let m = matchNames(query, items);
    if (!m.length) {                           // "Ali abi" gibi fazladan kelime varsa tek tek dene
      const words = norm(query).split(' ').filter((w) => w.length >= 3);
      if (words.length > 1) {
        const all = new Map();
        for (const w of words) for (const x of matchNames(w, items)) {
          const k = norm(x.item.name || x.item.label);
          if (!all.has(k) || all.get(k).score < x.score) all.set(k, x);
        }
        m = Array.from(all.values()).sort((a, b) => b.score - a.score);
      }
    }
    if (!m.length) return {};
    const top = m.filter((x) => m[0].score - x.score < 0.01);
    if (top.length > 1) return { ambiguous: top.slice(0, 3).map((x) => x.item) };
    return { best: m[0].item };
  }

  /* ---------- komut çözümleme ---------- */
  const FILLER = new Set(['lutfen', 'bana', 'beni', 'su', 'bir']);
  const CALL_V = new Set(['ara', 'arar', 'arayabilir', 'arasana', 'arayin', 'aramak', 'arasan', 'arayalim']);
  const SMS_N = new Set(['mesaj', 'sms', 'mesaji', 'mesajini', 'mesaja']);
  const SMS_V = new Set(['gonder', 'gonderir', 'gonderebilir', 'gonderin', 'at', 'atar', 'atabilir', 'atsana', 'yaz', 'yazar', 'yazabilir', 'yolla', 'yollar', 'yollayabilir', 'gonderelim', 'atalim']);
  const OPEN_V = new Set(['ac', 'baslat', 'calistir']);
  const APP_W = new Set(['uygulamasini', 'uygulamasi', 'uygulama', 'programini', 'programi', 'lutfen', 'bana', 'bir', 'su']);

  const SUFFIX = /(ye|ya|de|da|te|ta|e|a)$/;
  function stripNum(w) { if (w in ONES || w in TENS) return w; const x = w.replace(SUFFIX, ''); return (x in ONES || x in TENS) ? x : w; }
  function parseAlarmTime(T, t, now) {
    // "10 dakika sonra", "bir saat sonra", "yarım saat sonra", "bir buçuk saat sonra"
    const w0 = t.split(' ');
    // Göreli süre: "10 dakika sonra", "bir dakika sonrasına", "5 dakikaya", "yarım saat sonra", "bir buçuk saat sonra"
    let ui = -1, unit = 1;
    for (let i = 1; i < w0.length; i++) {
      if (/^(dakika|dk)/.test(w0[i])) { ui = i; unit = 1; break; }
      if (/^saat/.test(w0[i]) && w0[i + 1] && /^sonra/.test(w0[i + 1])) { ui = i; unit = 60; break; }
    }
    if (ui > 0) {
      let q = null;
      const before = w0.slice(0, ui);
      const dg = before.join(' ').match(/(\d+)\s*$/);
      if (dg) q = parseInt(dg[1], 10);
      else if (before[before.length - 1] === 'yarim') q = 0.5;
      else {
        const wl = before.map(stripNum);
        for (let i = wl.length - 1; i >= 0; i--) { const r = readNum(wl, i); if (r) { q = r[0]; if (wl[i + r[1]] && wl[i + r[1]].indexOf('bucu') === 0) q += 0.5; break; } }
        if (q !== null && wl.length && wl[wl.length - 1] && wl[wl.length - 1].indexOf('bucu') === 0 && q === 0) q = 0.5;
      }
      if (q !== null && q > 0) {
        const d = new Date((now || new Date()).getTime() + Math.round(q * unit * 60000));
        return { hour: d.getHours(), minute: d.getMinutes(), rel: Math.round(q * unit) };
      }
    }
    let h = null, m = 0;
    const digits = t.match(/\d+/g);
    if (digits) {
      const a = parseInt(digits[0], 10);
      if (digits.length >= 2) { h = a; m = parseInt(digits[1], 10); }
      else if (a >= 100 && a <= 2359) { h = Math.floor(a / 100); m = a % 100; }
      else h = a;
    } else {
      const w = t.split(' ').map(stripNum);
      for (let i = 0; i < w.length; i++) {
        if (w[i] === 'bir' && w[i + 1] === 'alarm' && w[i - 1] !== 'saat') continue;
        const r = readNum(w, i);
        if (!r) continue;
        h = r[0]; i += r[1];
        if (w[i] && w[i].indexOf('bucu') === 0) m = 30;
        else { const r2 = readNum(w, i); if (r2) m = r2[0]; }
        break;
      }
    }
    if (h === null) return { hour: null, minute: 0 };
    if (/\b(aksam|ogleden sonra|gece)\b/.test(t) && h >= 1 && h < 12) h += 12;
    if (h > 23 || m > 59) return { hour: null, minute: 0 };
    return { hour: h, minute: m };
  }

  function parse(raw, now) {
    const T = toks(raw);
    const t = T.map((x) => x.n).join(' ');
    if (!t) return { type: 'none' };
    if (/^(iptal|vazgec|bos ver|kapat|dur)$/.test(t)) return { type: 'cancel' };
    if (/(hizli ses|ses hizli|sesi hizlandir|robot ses)/.test(t) && !/konus/.test(t)) return { type: 'voicemode', fast: true };
    if (/(dogal ses|ses dogal|sesi dogal|eski ses|guzel ses)/.test(t)) return { type: 'voicemode', fast: false };
    if (/(onay (isteme|sorma|almadan)|bundan sonra (sorma|onay)|sormadan (gonder|yap|ara|at)|onaysiz)/.test(t)) return { type: 'prefs', noConfirm: true };
    if (/(her seferinde sor|onay iste|onay sor|yine sor|tekrar sor)/.test(t)) return { type: 'prefs', noConfirm: false };
    if (/(paylasimi|takibi|konum paylasimini)\s+(durdur|bitir|kapat|iptal)/.test(t)) return { type: 'stopshare' };
    if (/(konumumu|yerimi)\s+(paylas|takip ettir|izlet)|konum paylas|beni takip ettir/.test(t)) return { type: 'share' };
    if (/(yeni )?mesajim var mi|mesajlarimi oku|bildirimleri oku|bildirimlerimi oku|kim yazdi|son mesajlar|mesajlari oku/.test(t)) return { type: 'notifs' };
    if (/dusme.*(kapat|kapa|kes)/.test(t)) return { type: 'tune', what: 'fall', dir: 0, on: false };
    if (/dusme.*\b(ac|acik|baslat)\b/.test(t)) return { type: 'tune', what: 'fall', dir: 0, on: true };
    if (/(yuruyus)/.test(t) && /(kapat|bitir|durdur|kapa)/.test(t)) return { type: 'walk', on: false };
    if (/(yuruyus)/.test(t) && /(ac|baslat|aktif)/.test(t)) return { type: 'walk', on: true };
    if (/(hangi otobus|otobusun numaras|otobus numaras|otobus geliyor|hangi hat|hangi tramvay|tramvay geliyor)/.test(t)) return { type: 'look', kind: 'bus' };
    if (/(isik ne renk|yaya isigi|trafik isigi|karsiya gec|yesil mi|kirmizi mi|isik yandi mi)/.test(t)) return { type: 'look', kind: 'traffic' };
    if (/(bu ne urun|bu urun ne|son kullanma|urunu oku|urun bilgisi|barkodu? oku|skt)/.test(t)) return { type: 'look', kind: 'product' };
    {
      const mf = t.match(/\b(kapiyi|kapi|asansoru|asansor|tuvaleti|tuvalet|wc|merdiveni|merdiven|cikisi|cikis|kasayi|kasa|duragi|durak|bankomati|atm)\b.*\b(bul|nerede|nerde|goster|var mi)\b/);
      if (mf) { const M = { kapiyi: 'kapı', kapi: 'kapı', asansoru: 'asansör', asansor: 'asansör', tuvaleti: 'tuvalet', tuvalet: 'tuvalet', wc: 'tuvalet', merdiveni: 'merdiven', merdiven: 'merdiven', cikisi: 'çıkış', cikis: 'çıkış', kasayi: 'kasa', kasa: 'kasa', duragi: 'durak', durak: 'durak', bankomati: 'ATM', atm: 'ATM' }; return { type: 'look', kind: 'find', target: M[mf[1]] || mf[1] }; }
    }
    if (/onumde ne var|etrafimda ne var|etrafi anlat|ne goruyorsun|karsimda ne var|burasi nasil bir yer|neye bakiyorum/.test(t)) return { type: 'look', kind: 'scene' };
    if (/(kac (lira|para)|bu (kac )?(lira|para)|parayi (say|oku|tani)|paramin tutari|elimdeki para)/.test(t)) return { type: 'look', kind: 'money' };
    if (/(bu ne renk|rengi ne|renk(i)? (ne|soyle)|ne renk)/.test(t)) return { type: 'look', kind: 'color' };
    if (/(bunu oku|yaziyi oku|tabelayi oku|etiketi oku|menuyu oku|ne yaziyor|burada ne yaziyor|kutuyu oku|belgeyi oku)/.test(t)) return { type: 'look', kind: 'read' };
    {
      const tn = (what, dir, on) => ({ type: 'tune', what, dir, on });
      if (/titresim/.test(t)) return /kapat|kapa|kes|istemiyorum/.test(t) ? tn('vib', 0, false) : /\b(ac|acik)\b/.test(t) ? tn('vib', 0, true) : { type: 'unknown', text: raw };
      if (/kontrast/.test(t)) return tn('contrast', 0, !/kapat|kapa|kes/.test(t));
      if (/(buyuk yazi|yazilari buyut|yaziyi buyut)/.test(t)) return tn('big', 0, !/kapat|kapa|kes/.test(t));
      if (/yazilari kucult|yaziyi kucult/.test(t)) return tn('big', 0, false);
      if (/ses tusu/.test(t) && /(kapat|kapa|kes|ac)/.test(t)) return tn('volkey', 0, !/kapat|kapa|kes/.test(t));
      if (/(daha )?yavas konus|konusmayi yavaslat|yavaslat/.test(t)) return tn('rate', -1);
      if (/(daha )?hizli konus|konusmayi hizlandir|hizlandir/.test(t)) return tn('rate', 1);
      if (/(uyarilari|uyarilar).*sik|daha sik uyar/.test(t)) return tn('rep', 1);
      if (/(seyrelt|seyrek|daha az uyar|uyarilari azalt|uyarilar azalt)/.test(t)) return tn('rep', -1);
      if (/(hassasiyet).*(artir|yukselt|arttir|yuksel)|daha hassas/.test(t)) return tn('thr', 1);
      if (/(hassasiyet).*(azalt|dusur|kis|dusuk)|daha az hassas/.test(t)) return tn('thr', -1);
    }
    {
      let m = t.match(/^(?:burayi|burasini|konumumu|konumu|su an(?:ki)? yeri|bulundugum yeri)\s+(.+?)\s+(?:olarak\s+)?(?:kaydet|isimlendir|ekle)$/);
      if (m) return { type: 'saveplace', name: m[1].replace(/\s+(olarak)$/, '') };
      m = t.match(/^(evimi|evi|is yerimi|isyerimi|okulumu|okulu)\s+(?:buraya\s+)?kaydet$/);
      if (m) return { type: 'saveplace', name: /^ev/.test(m[1]) ? 'ev' : /^okul/.test(m[1]) ? 'okul' : 'is yeri' };
      if (/^(kayitli yerler|yerlerimi say|kayitli yerlerim)/.test(t)) return { type: 'places' };
      m = t.match(/^(.+?)\s+(?:git|gidelim|gotur|goturur musun|yol tarifi(?: ver)?|yolunu goster)$/);
      if (m && !/\b(ekran|geri|ana|asagi|yukari|yaz|sayfa)\b/.test(m[1])) return { type: 'goto', name: m[1].replace(/\s+(icin|e|a|ye|ya|na|ne)$/, '') };
      m = t.match(/^(.+?)\s+(?:icin\s+)?yol tarifi/);
      if (m) return { type: 'goto', name: m[1] };
    }
    if (/acil (durum )?kisi/.test(t)) return { type: 'setsos' };
    if (/^(yardim cagir|yardim et|yardim edin|acil durum|acil yardim|imdat|beni kurtar)/.test(t)) return { type: 'sos' };
    if (/\bneredeyim|\bnerdeyim|konumum|bulundugum yer|konumumu soyle/.test(t)) return { type: 'where' };
    if (/^(tanitim|tanitimi|turu|tur baslat|ilk kurulum|kurulum|rehber)/.test(t)) return { type: 'tour' };
    if (/neler yapabilirsin|ne yapabilirsin|nasil kullan|komutlar|yardim/.test(t)) return { type: 'help' };
    if (/\balarm/.test(t)) return Object.assign({ type: 'alarm' }, parseAlarmTime(T, t, now));
    if (/saat kac|saati soyle|su an saat|saat ne/.test(t)) return { type: 'time' };
    if (/bugun gunlerden|gunlerden ne|bugun ayin|bugunun tarihi|tarih(i)? (ne|soyle)|bugun tarih/.test(t)) return { type: 'date' };
    if (/\b(pil|sarj|batarya)/.test(t)) return { type: 'battery' };
    if (/\bses(i|ini)?\s+(ac|yukselt|artir|arttir|cogalt)/.test(t)) return { type: 'volume', dir: 1 };
    if (/\bses(i|ini)?\s+(kis|azalt|dusur)/.test(t)) return { type: 'volume', dir: -1 };

    // ekran/uygulama içi komutlar
    if (/^(geri|geri git|geri don|geriye git)$/.test(t)) return { type: 'ui', op: 'back' };
    if (/^(ana ekran|ana sayfa|ana sayfaya git|ana ekrana|ana ekrana git|eve git|ana ekrana don)$/.test(t)) return { type: 'ui', op: 'home' };
    if (/\b(asagi)\b.*\b(kaydir|in|git)\b|^asagi$/.test(t)) return { type: 'ui', op: 'scroll_down' };
    if (/\b(yukari)\b.*\b(kaydir|cik|git)\b|^yukari$/.test(t)) return { type: 'ui', op: 'scroll_up' };
    if (/ekranda ne var|ekrani oku|ekrani soyle|ekrana bak/.test(t)) return { type: 'ui', op: 'read' };
    { const mt = t.match(/^(.+?)\s*(e|a|ye|ya)?\s+(dokun|tikla|bas)$/); if (mt && mt[1]) return { type: 'ui', op: 'tap', text: T.slice(0, mt[1].split(' ').length).map((x) => x.raw).join(' ') }; }
    if (/^yaz\s+\S/.test(t) && !T.some((x) => SMS_N.has(x.n))) return { type: 'ui', op: 'type', text: T.slice(1).map((x) => x.raw).join(' ') };
    // uygulama içinde arama: "youtube'a gir tarkan arat", "spotify'da sezen aksu ara"
    {
      const SA = [['youtube', /^(youtube|yutub|yutup)/, 'YouTube'], ['spotify', /^spotif/, 'Spotify'], ['google', /^(google|gugil|gogil)/, 'Google'], ['maps', /^(harita|maps)/, 'Harita'], ['trendyol', /^trendyol/, 'Trendyol']];
      const sai = T.findIndex((x) => SA.some((a) => a[1].test(x.n)));
      const hasV = T.some((x) => /^(arat|aratir|arasana|ara|bul|aranir)$/.test(x.n));
      if (sai >= 0 && hasV && !T.some((x) => SMS_N.has(x.n))) {
        const app = SA.find((a) => a[1].test(T[sai].n));
        const drop = /^(gir|girip|gire|ac|acip|de|da|icinde|icin|arat|aratir|arasana|ara|bul|bana|lutfen|su|sunu|bunu|bir|ve|sonra|aranir|uygulamasi|uygulamasina|ver)$/;
        const q = T.filter((x, i) => i !== sai && !drop.test(x.n)).map((x) => x.raw).join(' ').trim();
        return { type: 'search', app: app[0], appName: app[2], q };
      }
    }

    // "şuna gir şunu yap" türü çok adımlı iş
    if (T.length >= 4 && T.some((x) => /^(gir|girip)$/.test(x.n)) && T.some((x) => /^(yap|bak|bul|sec|ekle|oku|ac|kapat|degistir|ayarla)$/.test(x.n)) && !T.some((x) => SMS_N.has(x.n))) return { type: 'agent', goal: raw };

    // mesaj
    const si = T.findIndex((x) => SMS_N.has(x.n));
    if (si >= 0) {
      let sj = -1;
      for (let j = si + 1; j < T.length; j++) if (SMS_V.has(T[j].n)) { sj = j; break; }
      if (sj < 0 && si > 0) { for (let j = 0; j < si; j++) if (SMS_V.has(T[j].n)) { sj = j; break; } }
      const wa = T.some((x) => /^(whatsap|vatsap|watsap|votsap)/.test(x.n));
      const WAW = /^(whatsap|vatsap|watsap|votsap|ac|acip|gir|girip|de|da|den|dan|tan|ten|uzerinden|ile)/;
      let nameT = T.slice(0, si).filter((x) => !FILLER.has(x.n) && !SMS_V.has(x.n) && !WAW.test(x.n));
      let textT = [];
      if (sj > si) textT = T.slice(sj + 1);
      if (!nameT.length && sj >= 0) {            // "mesaj gönder Ahmet'e geliyorum"
        const rest = T.slice(sj + 1);
        if (rest.length) { nameT = [rest[0]]; textT = rest.slice(1); }
      }
      return { type: 'sms', wa, name: nameT.map((x) => x.n).join(' '), text: textT.map((x) => x.raw).join(' ').trim() };
    }
    // arama
    const ci = T.findIndex((x) => CALL_V.has(x.n));
    if (ci >= 0) {
      let nameT = T.slice(0, ci).filter((x) => !FILLER.has(x.n));
      if (!nameT.length) nameT = T.slice(ci + 1).filter((x) => !FILLER.has(x.n));
      return { type: 'call', name: nameT.map((x) => x.n).join(' ') };
    }
    // uygulama aç
    const oi = T.findIndex((x) => OPEN_V.has(x.n));
    if (oi >= 0 && (oi === T.length - 1 || oi === 0)) {
      const nameT = (oi === 0 ? T.slice(1) : T.slice(0, oi)).filter((x) => !APP_W.has(x.n));
      if (nameT.length) return { type: 'open', name: nameT.map((x) => x.n).join(' ') };
    }
    if (/^(merhaba|selam|gunaydin|iyi gunler|iyi aksamlar|iyi geceler)/.test(t)) return { type: 'hello' };
    if (/tesekkur|sag ol/.test(t)) return { type: 'thanks' };
    if (/\bkimsin|adin ne/.test(t)) return { type: 'who' };
    if (/nasilsin/.test(t)) return { type: 'how' };
    return { type: 'unknown', text: raw };
  }

  function yesNo(raw) {
    const t = norm(raw);
    if (/\b(hayir|iptal|vazgec|olmaz|yapma|istemiyorum|dur)\b/.test(t)) return false;
    if (/\b(evet|tamam|olur|onay|onayliyorum|onayla|gonder|ara|yolla|aynen|dogru|peki)\b/.test(t)) return true;
    return null;
  }

  const U = { available: false, active: false, norm, parse, yesNo, matchNames, pickBest, numWord };
  root.UmayCmd = U;
  if (typeof module !== 'undefined' && module.exports) { module.exports = U; return; }

  /* ---------- tarayıcı / uygulama tarafı ---------- */
  const N = () => root.Capacitor && root.Capacitor.isNativePlatform && root.Capacitor.isNativePlatform() && root.Capacitor.Plugins && root.Capacitor.Plugins.UmayNative;
  const A = () => root.UmayApp;
  let aiWarned = false, busy = false, contactCache = null, contactAt = 0, btn = null;

  /* Ses yönlendirme: 1) hazır doğal kayıt (anında) 2) doğal Antalia (varsayılan) 3) Android sesi. "Hızlı ses" modunda 2 atlanır. */
  const FAST = () => { try { return localStorage.getItem('umay.voice') === 'fast'; } catch (e) { return false; } };
  async function say(text) {
    A().show(text);
    const t0 = Date.now(), rate = A().rate ? A().rate() : 1;
    const n = N();
    const rec = (how) => { if (logRec) (logRec.say = logRec.say || []).push({ how, ms: Date.now() - t0, n: text.length, first: (window.UmayVoice && UmayVoice.lastFirstMs) || undefined }); };
    const withTimeout = (p) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('zaman aşımı')), 25000))]);
    if (n && n.speak) {
      try { await withTimeout(n.speak({ text, lang: 'tr', rate, clipOnly: true })); rec('klip'); return; } catch (e) {}
    }
    if (!FAST() && window.UmayVoice && UmayVoice.ready && !UmayVoice.failed) {
      const ok = await new Promise((res) => {
        let d = false; const f = () => { if (!d) { d = true; res(true); } };
        let acc = false; try { acc = A().say(text, f); } catch (e) { acc = false; }
        if (!acc) { res(false); return; }
        setTimeout(f, 25000);
      });
      if (ok) { rec('antalia'); return; }
    }
    if (n && n.speak) { try { await withTimeout(n.speak({ text, lang: 'tr', rate })); rec('android'); return; } catch (e) {} }
    return new Promise((res) => {
      let d = false; const f = () => { if (!d) { d = true; res(); } };
      let ok = false; try { ok = A().say(text, f); } catch (e) { ok = false; }
      if (!ok) f();
      setTimeout(f, 20000);
    });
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
  const CMD_WORDS = ['ara', 'mesaj gönder', 'alarm kur', 'saat kaç', 'sesi aç', 'sesi kıs', 'evet', 'hayır', 'tamam', 'iptal', 'pil ne kadar'];
  function bias() {
    const names = (contactCache || []).slice(0, 150).map((c) => c.name).filter(Boolean);
    return names.concat(CMD_WORDS);
  }
  let preAI = null;
  /* kind: 'short' (yerel tanıyıcı: evet/hayır), 'command' (ses -> Gemini: söylenen + işin kendisi), 'dictate' (ses -> Gemini: yalnızca yazıya dök) */
  async function listenOnce(kind) {
    vib(); A().show('Dinleniyor…');
    preAI = null;
    const t0 = Date.now();
    if ((kind === 'command' || kind === 'dictate') && window.UmayAI && UmayAI.available && N().recordUtterance) {
      try {
        const rec = await N().recordUtterance({ maxMs: 12000, startTimeoutMs: 6000, silenceMs: 900 });
        const tRec = Date.now() - t0;
        if (!rec.speech) { if (logRec) logRec.listen.push({ ms: tRec, heard: [], mode: 'ses', silent: true }); return ''; }
        A().show('Anlıyorum…');
        const names = (contactCache || []).slice(0, 120).map((c) => c.name).filter(Boolean).join(', ');
        const t1 = Date.now();
        if (UmayAI.gkey) {                                   // Groq Whisper: yarım saniyeye yakın, ardından yerel/hızlı çözümleme
          try {
            const gt = await UmayAI.transcribe(rec.b64, names);
            if (logRec) logRec.listen.push({ ms: tRec, aiMs: Date.now() - t1, audioMs: rec.ms, heard: gt ? [gt] : [], mode: 'groq-whisper' });
            if (gt) { lastAlts = [gt]; return gt; }
            return '';
          } catch (ge) { if (logRec) logRec.aiErr = 'whisper: ' + String((ge && ge.message) || ge); }
        }
        if (!UmayAI.hasGemini) throw new Error('Gemini yok');
        const r = await UmayAI.hear(rec.b64, names, kind);
        const heard = String((r && r.heard) || '').trim();
        lastAlts = heard ? [heard] : [];
        if (kind === 'command' && heard) preAI = { text: heard, r };
        if (logRec) logRec.listen.push({ ms: tRec, aiMs: Date.now() - t1, audioMs: rec.ms, heard: lastAlts, mode: 'gemini-ses' });
        return heard;
      } catch (e) {
        if (logRec) logRec.aiErr = String((e && e.message) || e);
        preAI = null; vib(); A().show('Dinleniyor…');
      }
    }
    const t2 = Date.now(); let offline = !navigator.onLine, r;
    try { r = await N().listen({ lang: 'tr-TR', offline, bias: bias() }); }
    catch (e) {
      if (offline) r = await N().listen({ lang: 'tr-TR', offline: false, bias: bias() });
      else throw e;
    }
    const alts = ((r && r.alternatives) || []).filter(Boolean);
    lastAlts = alts.length ? alts : (r && r.text ? [r.text] : []);
    if (logRec) logRec.listen.push({ ms: Date.now() - t2, heard: lastAlts.slice(0, 3), offline, mode: 'tanıyıcı' });
    return (r && r.text) || '';
  }
  async function listen(kind) {
    kind = kind || 'dictate';
    let t = await listenOnce(kind);
    if (!t) { await say('Sizi duyamadım. Tekrar söyler misiniz?'); t = await listenOnce(kind); }
    if (t) A().show('“' + t + '”');
    return t;
  }
  async function ask(q, sf) {
    sf = sf || say;
    await sf(q);
    let t = await listenOnce('short'); let r = yesNo(t);
    if (r === null && lastAlts.length) for (const a of lastAlts) { r = yesNo(a); if (r !== null) break; }
    if (r === null) { await sf('Evet ya da hayır der misiniz?'); t = await listenOnce('short'); r = yesNo(t); if (r === null) for (const a of lastAlts) { r = yesNo(a); if (r !== null) break; } }
    return r === true;
  }
  async function contacts() {
    if (contactCache && Date.now() - contactAt < 300000) return contactCache;
    const r = await N().contacts(); contactCache = r.list || []; contactAt = Date.now(); return contactCache;
  }
  async function pickContact(queries) {
    const qs = (Array.isArray(queries) ? queries : [queries]).filter(Boolean);
    const list = await contacts();
    if (!list.length) { await say('Rehberinize erişemedim ya da rehber boş. Rehber iznini kontrol edin.'); return null; }
    let r = {};
    for (const q of qs) { r = pickBest(q, list); if (r.best || r.ambiguous) break; }
    if (r.ambiguous) {
      const names = r.ambiguous.map((c) => c.name);
      await say('Hangisi: ' + names.join(', mı ') + ' mı?');
      const t = await listen(); if (!t) return null;
      let r2 = {}; for (const q of [t].concat(lastAlts)) { r2 = pickBest(q, r.ambiguous); if (r2.best || r2.ambiguous) break; }
      r = r2.best ? r2 : { best: (r2.ambiguous || r.ambiguous)[0] };
    }
    if (!r.best) { await say((qs[0] ? qs[0] + ' adında ' : '') + 'bir kişi bulamadım.'); return null; }
    return r.best;
  }
  function getPrefs() { try { return JSON.parse(localStorage.getItem('umay.prefs') || '{}'); } catch (e) { return {}; } }
  function setPrefs(o) { try { localStorage.setItem('umay.prefs', JSON.stringify(Object.assign(getPrefs(), o))); } catch (e) {} }
  const needAsk = () => !getPrefs().noConfirm;
  function getPlaces() { try { return JSON.parse(localStorage.getItem('umay.places') || '[]'); } catch (e) { return []; } }
  function timeWords(h, m) { return numWord(h) + (m ? ' ' + numWord(m) : (h === 0 ? '' : '')); }

  /* Komutu çalıştırır. true dönerse sohbet sürer (cevaptan sonra yeniden dinlenir). */
  async function runCmd(c, names) {
    const n = N();
    switch (c.type) {
      case 'cancel': case 'none': return say('Tamam.');
      case 'help': return say('Şunları yapabilirim: yeni mesajlarınızı okuyabilir, konumunuzu yakınınızla paylaşabilir, kameraya bakıp önünüzde ne olduğunu, parayı, rengi ya da yazıyı söyleyebilir, birini arayabilir, WhatsApp mesajı atabilir, konumunuzu söyleyebilir, acil durum mesajı gönderebilir, mesaj gönderebilir, saati, tarihi ve pil durumunu söyleyebilir, sesi açıp kısabilir, alarm kurabilir ve uygulama açabilirim.');
      case 'hello': return say('Merhaba, size nasıl yardımcı olabilirim?');
      case 'thanks': return say('Rica ederim.');
      case 'who': return say('Ben UMAY, görme engelliler için yön bulma asistanıyım.');
      case 'how': return say('İyiyim, teşekkür ederim. Size nasıl yardımcı olabilirim?');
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
        const app = b.best || (b.ambiguous && b.ambiguous[0]);
        if (!app) return say('Uygulamayı bulamadım.');
        await say(app.name + ' açılıyor.'); return n.launch({ pkg: app.pkg });
      }
      case 'call': {
        let q = c.name;
        if (!q) { await say('Kimi arayayım?'); q = await listen(); if (!q) return; }
        const p = await pickContact(c.name ? names : [q]); if (!p) return;
        if (!needAsk() || await ask(p.name + ' aranıyor. Onaylıyor musunuz?')) { return n.call({ number: p.number }); }
        return say('Tamam, vazgeçtim.');
      }
      case 'sms': {
        let q = c.name, msg = c.text;
        if (!q) { await say('Kime mesaj göndereyim?'); q = await listen(); if (!q) return; }
        const p = await pickContact(c.name ? names : [q]); if (!p) return;
        if (!msg) { await say('Mesajınız nedir?'); msg = await listen(); if (!msg) return; }
        if (c.wa) {
          if (!needAsk() || await ask(p.name + ' kişisine WhatsApp ile şu mesaj gönderilecek: ' + msg + '. Göndereyim mi?')) {
            const acc = await n.accessStatus().catch(() => ({ enabled: false }));
            if (acc.enabled) {
              await say('WhatsApp açılıyor.');
              try { await n.hideApp(); } catch (e) {}
              const r = await n.whatsappSend({ number: p.number, text: msg });
              try { await n.speak({ text: r.sent ? 'Mesaj gönderildi.' : 'Mesajı yazdım ama gönder tuşunu bulamadım. Lütfen kontrol edin.', lang: 'tr' }); } catch (e) {}
              return;
            }
            await n.openUrl({ url: 'https://wa.me/' + String(p.number).replace(/[^0-9]/g, '') + '?text=' + encodeURIComponent(msg), pkg: 'com.whatsapp' });
            return say('WhatsApp açıldı, mesaj yazıldı. Gönder tuşuna sizin basmanız gerekiyor. Kendim göndermem için erişilebilirlik izni verebilirsiniz; bunun için: ayarlardan UMAY Sesli Yönetim\'i açın demeniz yeterli.');
          }
          return say('Tamam, mesajı göndermedim.');
        }
        if (!needAsk() || await ask(p.name + ' kişisine şu mesaj gönderilecek: ' + msg + '. SMS ücretli olabilir. Göndereyim mi?')) { await n.sms({ number: p.number, text: msg }); return say('Mesaj gönderildi.'); }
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
        let out = r.ok ? (c.op === 'read' ? (r.text || 'Ekranda okunabilir bir şey bulamadım.') : 'Yapıldı.') : (c.op === 'tap' ? txt + ' diye bir şey bulamadım.' : c.op === 'type' ? 'Yazı alanı bulamadım.' : 'Yapamadım.');
        try { await n.speak({ text: out, lang: 'tr' }); } catch (e) {}
        return;
      }
      case 'agent': {
        const goal = c.goal || '';
        if (!(window.UmayAI && UmayAI.available)) return say('Bu iş için internet ve yapay zeka gerekiyor.');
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
        if (!(window.UmayAI && UmayAI.hasGemini)) return say('Kameraya bakmam için internet ve Gemini anahtarı gerekiyor.');
        let snap;
        vib(); A().show('Bakıyorum…');
        try { snap = await n.snapshot(); } catch (e) { return say('Kamera şu an kapalı. Önce Başlat düğmesine basın.'); }
        await say(c.kind === 'read' ? 'Okuyorum.' : 'Bakıyorum.');
        let r; try { r = await UmayAI.look(c.kind, snap.b64, c.target); } catch (e) { return say('Görüntüyü yorumlayamadım. Tekrar dener misiniz?'); }
        if (logRec) logRec.look = { kind: c.kind, reply: (r.reply || '').slice(0, 120) };
        if (c.kind !== 'read') return say(r.reply || 'Net göremedim.');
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
        if (!A().running()) return say('Konum paylaşımı için önce Başlat düğmesine basın.');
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
          await say('Mesajınız nedir?'); const msg = await listen(); if (!msg) return;
          return runCmd({ type: 'sms', wa: /whatsapp/.test(f.pkg), name: norm(f.title), text: msg }, [norm(f.title)]);
        }
        return;
      }
      case 'walk': {
        if (!c.on) { walkOn = false; return say('Yürüyüş modu kapatıldı.'); }
        if (walkOn) return say('Yürüyüş modu zaten açık.');
        if (!A().running()) return say('Yürüyüş modu için önce Başlat düğmesine basın.');
        if (!(window.UmayAI && UmayAI.hasGemini)) return say('Yürüyüş modu için internet gerekiyor.');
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
      case 'goto': {
        const l = getPlaces();
        const nm = norm(c.name).replace(/^(eve|evime|evimize)$/, 'ev').replace(/^(ise|is yerime)$/, 'is yeri').replace(/^(okula|okulum)$/, 'okul');
        const b = l.length ? pickBest(nm, l.map((p) => ({ name: p.name, p }))) : {};
        const hit = b.best || (b.ambiguous && b.ambiguous[0]);
        if (hit) {
          await say(hit.name + ' için yürüyüş tarifi açılıyor.');
          await n.navigate({ dest: hit.p.lat + ',' + hit.p.lng });
          return false;
        }
        await say(c.name + ' için yol tarifi açılıyor.');
        await n.navigate({ dest: c.name });
        return false;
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
        await say('Acil durum mesajı gönderiliyor.');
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
      case 'chat':
        await say(c.reply || 'Bunu tam anlayamadım, tekrar söyler misiniz?');
        return true;
      case 'navigate': {
        let d = c.dest;
        if (!d) { await say('Nereye gitmek istiyorsunuz?'); d = await listen(); if (!d) return false; }
        await say(d + ' için yol tarifi açılıyor.');
        await n.navigate({ dest: d });
        return false;
      }
      case 'translate': {
        let reply = c.reply, code = c.code || 'en';
        if (!c.text) {
          await say('Neyi çevireyim?');
          const t = await listen(); if (!t) return false;
          if (!(window.UmayAI && UmayAI.available)) { await say('Çeviri için internet gerekiyor.'); return false; }
          const r = await UmayAI.ask('"' + t + '" cümlesini ' + (c.lang || 'İngilizce') + ' diline çevir.');
          reply = r.reply; code = r.target_code || code;
        }
        A().show(reply || '');
        if (!reply) { await say('Çeviremedim.'); return false; }
        if (/^tr/i.test(code)) await say(reply); else { try { await N().speak({ text: reply, lang: code }); } catch (e) { await say('Çeviri ekranda: ' + reply); } }
        return true;
      }
      default:
        if (window.UmayAI && !UmayAI.key && !UmayAI.gkey) return say('Bu komutu anlayamadım. Örneğin: Ahmet\'i ara, anneme mesaj gönder, saat kaç.');
        return say(navigator.onLine === false ? 'İnternet olmadığı için bunu anlayamadım. Basit komutları söyleyebilirsiniz: ara, mesaj gönder, saat kaç, alarm kur.' : 'Bu komutu anlayamadım. Başka türlü söyler misiniz?');
    }
  }

  const QUICK = new Set(['voicemode', 'prefs', 'share', 'stopshare', 'notifs', 'walk', 'saveplace', 'places', 'goto', 'tune', 'look', 'sos', 'setsos', 'where', 'tour', 'agent', 'ui', 'search', 'none', 'cancel', 'help', 'time', 'date', 'battery', 'volume', 'hello', 'thanks', 'who', 'how']);
  function fromAI(r, local, names) {
    const t = r.action;
    const nm = (r.name || '').trim();
    if (t === 'call') return [{ type: 'call', name: nm }, nm ? [nm].concat(names) : names];
    if (t === 'sms') return [{ type: 'sms', name: nm, text: (r.text || '').trim() }, nm ? [nm].concat(names) : names];
    if (t === 'alarm') {
      if (r.minutes_from_now > 0) { const d = new Date(Date.now() + r.minutes_from_now * 60000); return [{ type: 'alarm', hour: d.getHours(), minute: d.getMinutes(), rel: r.minutes_from_now }, names]; }
      if (Number.isInteger(r.hour) && r.hour >= 0 && r.hour <= 23) return [{ type: 'alarm', hour: r.hour, minute: Number.isInteger(r.minute) ? r.minute : 0 }, names];
      return [{ type: 'alarm', hour: null, minute: 0 }, names];
    }
    if (t === 'open_app') return [{ type: 'open', name: r.app || nm }, names];
    if (t === 'volume') return [{ type: 'volume', dir: r.direction >= 0 ? 1 : -1 }, names];
    if (t === 'navigate') return [{ type: 'navigate', dest: r.destination || '' }, names];
    if (t === 'translate') return [{ type: 'translate', text: (r.text || '').trim(), code: r.target_code, lang: r.target_language, reply: r.reply }, names];
    if (t === 'whatsapp') return [{ type: 'sms', wa: true, name: nm, text: (r.text || '').trim() }, nm ? [nm].concat(names) : names];
    if (t === 'search') { const a = norm(r.app || 'google'); const k = /youtube|yutub/.test(a) ? ['youtube', 'YouTube'] : /spotif/.test(a) ? ['spotify', 'Spotify'] : /harita|maps/.test(a) ? ['maps', 'Harita'] : /trendyol/.test(a) ? ['trendyol', 'Trendyol'] : ['google', 'Google']; return [{ type: 'search', app: k[0], appName: k[1], q: (r.query || r.text || '').trim() }, names]; }
    if (t === 'tap') return [{ type: 'ui', op: 'tap', text: r.text || r.query || '' }, names];
    if (t === 'type_text') return [{ type: 'ui', op: 'type', text: r.text || '' }, names];
    if (t === 'scroll') return [{ type: 'ui', op: r.direction < 0 ? 'scroll_up' : 'scroll_down' }, names];
    if (t === 'back' || t === 'home') return [{ type: 'ui', op: t }, names];
    if (t === 'look') { const k = String(r.kind || ''); return [{ type: 'look', kind: /money|para/.test(k) ? 'money' : /color|renk/.test(k) ? 'color' : /read|oku/.test(k) ? 'read' : /bus|otob/.test(k) ? 'bus' : /traffic|isik/.test(k) ? 'traffic' : /product|urun/.test(k) ? 'product' : /find|bul/.test(k) ? 'find' : 'scene', target: r.query || r.text || '' }, names]; }
    if (t === 'share') return [{ type: 'share' }, names];
    if (t === 'stop_share') return [{ type: 'stopshare' }, names];
    if (t === 'read_notifications') return [{ type: 'notifs' }, names];
    if (t === 'agent') return [{ type: 'agent', goal: r.text || '' }, names];
    if (t === 'read_screen') return [{ type: 'ui', op: 'read' }, names];
    if (t === 'chat') return [{ type: 'chat', reply: r.reply }, names];
    return [{ type: t }, names];                       // time, date, battery, help, cancel
  }

  /* Bir cümleyi anla ve çalıştır. true: sohbet sürsün. */
  async function handleText(text) {
    const alts = [text].concat(lastAlts.filter((a) => a !== text));
    let c = parse(text), names = [];
    for (const a of alts) { const p = parse(a); if (c.type === 'unknown' || c.type === 'none') { if (p.type !== 'unknown' && p.type !== 'none') c = p; } }
    for (const a of alts) { const p = parse(a); if (p.type === c.type && p.name) names.push(p.name); }
    let via = 'yerel';
    if (!QUICK.has(c.type) && window.UmayAI && UmayAI.available) {
      try {
        let r;
        if (preAI && norm(preAI.text) === norm(text)) { r = preAI.r; preAI = null; if (logRec) logRec.preAI = true; }
        else { const ta = Date.now(); r = await UmayAI.ask(text); if (logRec) logRec.aiMs = Date.now() - ta; }
        const m = fromAI(r, c, names); c = m[0]; names = m[1]; via = 'yapay zeka';
        if (logRec) logRec.ai = r;
      } catch (e) {
        const raw = String((e && e.message) || e); if (logRec) logRec.aiErr = raw;
        const why = e && e.status === 429 ? 'kullanım sınırı doldu' : e && (e.status === 401 || e.status === 403) ? 'anahtar geçersiz' : e && e.status === 404 ? 'model bulunamadı' : e && e.name === 'AbortError' ? 'yanıt çok geç geldi' : /Failed to fetch|NetworkError/i.test(raw) ? 'bağlantı kurulamadı' : 'bir hata oldu';
        A().show('Yapay zeka: ' + why + ' (' + raw.slice(0, 80) + ')');
        if (!aiWarned) { aiWarned = true; try { await say('Yapay zekaya ulaşamadım, ' + why + '. Basit komutlarla devam ediyorum.'); } catch (e2) {} }
      }
    } else if (!QUICK.has(c.type) && window.UmayAI && !UmayAI.key && logRec) { logRec.aiErr = 'anahtar yok'; }
    if (logRec) { logRec.type = c.type; logRec.via = via; logRec.heard = alts.slice(0, 3); }
    return (await runCmd(c, names)) === true;
  }

  async function listenQuiet() {
    try { return await listenOnce('command'); } catch (e) { return ''; }
  }

  async function converse() {
    const text = await listen('command');
    if (!text) return;
    let cur = text, turns = 0;
    while (cur && turns < 25) {
      const more = await handleText(cur);
      turns++;
      if (!more) break;
      cur = await listenQuiet();
      if (cur) A().show('“' + cur + '”');
      if (cur && /^(hayir|tesekkur|sag ol|bu kadar|yeter|kapat|tamam|iptal|hoscakal|gorusuruz|sohbeti bitir)/.test(norm(cur))) { if (/^(tesekkur|sag ol)/.test(norm(cur))) await say('Rica ederim.'); break; }
    }
  }

  let walkOn = false;
  async function walkLoop() {
    const t0 = Date.now(); let last = '';
    while (walkOn && Date.now() - t0 < 20 * 60000) {
      await new Promise((r) => setTimeout(r, 9000));
      if (!walkOn) break;
      if (busy || U.active || !(window.UmayAI && UmayAI.hasGemini)) continue;
      try {
        const sn = await N().snapshot();
        const r = await UmayAI.look('walk', sn.b64);
        const tx = String((r && r.reply) || '').trim();
        if (tx && norm(tx) !== last && walkOn && !busy) {
          last = norm(tx);
          try { await N().setMuted({ muted: true }); } catch (e) {}
          try { await say(tx); } catch (e) {}
          try { await N().setMuted({ muted: false }); } catch (e) {}
        }
      } catch (e) {}
    }
    if (walkOn) { walkOn = false; try { await say('Yürüyüş modu süresi doldu.'); } catch (e) {} }
  }

  /* Sesli tanıtım ve kurulum: ilk açılışta kendiliğinden başlar, "tanıtım" diyerek ya da Ayarlar'dan yeniden çalışır. */
  async function tour() {
    if (busy) return;
    const n = N(); if (!n) return;
    busy = true; U.active = true;
    try { localStorage.setItem('umay.toured', '1'); } catch (e) {}
    const ts = async (t) => { A().show(t); try { await n.speak({ text: t, lang: 'tr' }); } catch (e) { await say(t); } };
    try {
      await ts('UMAY\'a hoş geldiniz. Ben görme engelliler için yön bulma asistanıyım. Şimdi kısa bir tanıtım yapacağım. Dilediğiniz an iptal diyerek çıkabilirsiniz.');
      await ts('Önce izinler gerekiyor: kamera, mikrofon, rehber, konum ve mesaj. Telefon sizden izin isteyecek. Her soruya İzin ver deyin ya da yanınızdaki birinden yardım isteyin.');
      try { await n.requestAll(); } catch (e) {}
      await ts('Bana şunları söyleyebilirsiniz: Ahmet\'i ara. Anneme mesaj gönder. WhatsApp\'tan mesaj at. Saat kaç. Alarm kur. Neredeyim. Yol tarifi. Ya da sohbet edebiliriz.');
      const cur = await n.getSos().catch(() => ({}));
      if (!cur.number && await ask('Acil durumda haber verilecek bir kişi belirlemek ister misiniz?', ts)) { await runCmd({ type: 'setsos' }, []); }
      const acc = await n.accessStatus().catch(() => ({ enabled: true }));
      if (!acc.enabled && await ask('Diğer uygulamaları sesle yönetmem için erişilebilirlik izni vermek ister misiniz?', ts)) {
        await ts('Ayarlar açılıyor. UMAY Sesli Yönetim\'i bulun, açın ve izin verin. Android uyarı gösterirse kısıtlanmış ayarlara izin ver deyin.');
        await n.openAccessSettings();
        return;
      }
      await ts('Tanıtım bitti. Başlat düğmesiyle çevre algılamayı açarsınız. Konuş düğmesiyle bana komut verirsiniz. Acil durumda telefonu güçlüce sallayın ya da yardım çağır deyin. İyi yolculuklar.');
    } catch (e) { try { A().status('Tanıtım hatası: ' + ((e && e.message) || e), true); } catch (e2) {} }
    finally { busy = false; U.active = false; }
  }
  U.tour = tour;

  async function run() {
    if (busy) return;
    const app = A(), n = N(); if (!app || !n) return;
    if (!app.running()) { app.status('Önce Başlat\'a basın.', true); return; }
    busy = true; U.active = true; if (btn) { btn.disabled = true; btn.textContent = 'Dinleniyor…'; }
    aiWarned = false; const t0 = Date.now(); logRec = { at: new Date().toISOString(), listen: [] };
    try { await n.setMuted({ muted: true }); } catch (e) {}   // arka plan servisinin uyarıları komut sırasında susar
    try {
      app.stopSpeech(); try { await n.stopSpeak(); } catch (e) {}
      if (!contactCache) { try { await contacts(); } catch (e) {} }   // isim ipuçları için; izin ilk seferde istenir
      await converse();
    }
    catch (e) {
      const msg = String((e && e.message) || e);
      if (logRec) logRec.error = msg;
      app.status('Komut hatası: ' + msg, true);
      try { await say(/izni/i.test(msg) ? 'Bunun için izin gerekiyor. Lütfen izin verin.' : 'Bir sorun oldu.'); } catch (e2) {}
    } finally {
      if (logRec) { logRec.totalMs = Date.now() - t0; saveLog(logRec); logRec = null; }
      try { await n.setMuted({ muted: false }); } catch (e) {}
      busy = false; U.active = false; if (btn) { btn.disabled = false; btn.textContent = 'Konuş'; }
    }
  }

  function init() {
    btn = document.getElementById('talk');
    if (!btn || !N()) return;
    U.available = true; btn.hidden = false;
    btn.addEventListener('click', run);
    const sb = document.getElementById('sosbtn');
    if (sb) {
      sb.hidden = false; let armed = 0;
      sb.addEventListener('click', async () => {
        if (Date.now() - armed > 4000) { armed = Date.now(); sb.textContent = 'Göndermek için tekrar dokunun'; setTimeout(() => { if (Date.now() - armed >= 3900) sb.textContent = 'Acil durum'; }, 4000); return; }
        armed = 0; sb.textContent = 'Acil durum';
        if (busy) return; busy = true;
        try { await runCmd({ type: 'sos' }, []); } catch (e) { try { await say('Gönderilemedi.'); } catch (e2) {} } finally { busy = false; }
      });
    }
    const tb = document.getElementById('tourbtn'); if (tb) tb.addEventListener('click', tour);
    const ss = document.getElementById('sosset'); if (ss) ss.addEventListener('click', async () => { if (busy) return; busy = true; try { await runCmd({ type: 'setsos' }, []); } catch (e) {} finally { busy = false; } });
    try { if (!localStorage.getItem('umay.toured')) setTimeout(tour, 2500); } catch (e) {}
    const talkCheck = async () => {
      try { const r = await N().takeLaunchTalk(); if (r && r.talk) setTimeout(run, 700); } catch (e) {}
    };
    window.addEventListener('umayTalk', talkCheck);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) talkCheck(); });
    setTimeout(talkCheck, 1800);
    try { if (window.UmayAI) { UmayAI.warm(); setInterval(() => UmayAI.warm(), 240000); } } catch (e) {}
    const lb = document.getElementById('cmdlog'), lbox = document.getElementById('cmdlogbox');
    if (lb && lbox) lb.addEventListener('click', () => { lbox.hidden = false; lbox.value = U.getLog(); lbox.focus(); lbox.select(); });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})(typeof window !== 'undefined' ? window : globalThis);
