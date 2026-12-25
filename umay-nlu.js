/* UMAY anlama modülü: söylenen cümleyi komuta çevirir. Saf JS'tir, internete ihtiyaç duymaz; test/nlu.test.mjs ile denetlenir. */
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
    if (n < 0) return 'eksi ' + numWord(-n);
    if (n < 10) return ONE_W[n];
    const p = [];
    if (n >= 1000) { if (n >= 2000) p.push(numWord(Math.floor(n / 1000))); p.push('bin'); n %= 1000; }
    if (n >= 100) { if (n >= 200) p.push(ONE_W[Math.floor(n / 100)]); p.push('yüz'); n %= 100; }
    if (n >= 10) p.push(TEN_W[Math.floor(n / 10)]);
    if (n % 10) p.push(ONE_W[n % 10]);
    return p.join(' ');
  }
  /* UmayNav.distWords ile aynı yuvarlama (hazır ses kayıtları buna göre) */
  function distWords(d) {
    if (d > 1025) { const h = Math.round(d / 500); return h % 2 === 0 ? numWord(h / 2) + ' kilometre' : numWord((h - 1) / 2) + ' buçuk kilometre'; }
    return numWord(d < 300 ? Math.max(10, Math.round(d / 10) * 10) : Math.min(1000, Math.round(d / 50) * 50)) + ' metre';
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

  /* ---------- hitap ve duraksama sözleri ---------- */
  const WAKE = /^(hey |ey |he |alo |merhaba |selam )?(umay|umayy|umai|umey|omay|humay|umaya|kumay|umayi|umaycim|umaycigim) /;
  const HES = new Set(['ee', 'eee', 'eeee', 'ii', 'iii', 'hmm', 'hm', 'sey', 'yani', 'acaba', 'kanka', 'abi', 'hadi', 'haydi', 'ya', 'lutfen', 'simdi', 'hemen', 'bi', 'zahmet', 'rica']);
  function strip(T) {
    const s = T.map((x) => x.n).join(' ') + ' ';
    const m = s.match(WAKE);
    if (m && m[0].length < s.length) T = T.slice(m[0].trim().split(' ').length);
    while (T.length > 1 && HES.has(T[0].n)) T = T.slice(1);
    while (T.length > 1 && HES.has(T[T.length - 1].n)) T = T.slice(0, -1);
    return T;
  }

  /* ---------- gidilecek yer ---------- */
  const CATS = [
    [/^(nobetci )?eczane(ler|si)?$/, 'amenity=pharmacy', 'Eczane'], [/^(hastane|hastahane|acil servis)(si)?$/, 'amenity=hospital', 'Hastane'],
    [/^(super ?)?market(ler)?$/, 'shop=supermarket', 'Market'], [/^bakkal$/, 'shop=convenience', 'Bakkal'], [/^(firin|pastane)$/, 'shop=bakery', 'Fırın'],
    [/^(otobus )?dura(k|gi)$/, 'highway=bus_stop', 'Otobüs durağı'], [/^(metro|metro istasyonu|metro duragi)$/, 'station=subway', 'Metro istasyonu'],
    [/^(tren istasyonu|gar|tren gari)$/, 'railway=station', 'Tren istasyonu'], [/^banka(si)?$/, 'amenity=bank', 'Banka'], [/^(atm|bankamatik|bankomat|para cekme makinesi)$/, 'amenity=atm', 'ATM'],
    [/^(cami|camii|mescit)$/, 'amenity=place_of_worship', 'Cami'], [/^park(i)?$/, 'leisure=park', 'Park'], [/^(kafe|cafe|kahveci)$/, 'amenity=cafe', 'Kafe'],
    [/^(restoran|restorant|lokanta)$/, 'amenity=restaurant', 'Restoran'], [/^(tuvalet|wc|umumi tuvalet)$/, 'amenity=toilets', 'Tuvalet'], [/^(karakol|polis|polis merkezi)$/, 'amenity=police', 'Karakol'],
    [/^(postane|ptt)$/, 'amenity=post_office', 'Postane'], [/^(taksi|taksi duragi)$/, 'amenity=taxi', 'Taksi durağı'], [/^kutuphane$/, 'amenity=library', 'Kütüphane'],
    [/^(berber|kuafor)$/, 'shop=hairdresser', 'Berber'], [/^(benzinci|benzinlik|petrol)$/, 'amenity=fuel', 'Benzinlik']
  ];
  function category(name) { const k = norm(name); const c = CATS.find((x) => x[0].test(k)); return c ? { tag: c[1], label: c[2] } : null; }
  const LEAD = new Set(['beni', 'bizi', 'bana', 'buradan', 'burdan', 'bulundugum', 'lutfen', 'simdi', 'hemen', 'ben', 'biz', 'en', 'yakin', 'yakinda', 'yakindaki', 'yakinimdaki', 'yakinlarda', 'yakinlardaki', 'bir', 'bi', 'su', 'hadi', 'haydi', 'tamam', 'umay', 'acaba']);
  /* "Kızılay'a" → "Kızılay", "eczaneye" → "eczane", "meydanına" → "meydanı", "durağa" → "durak" */
  function undative(w) {
    const ap = w.search(/['’`´]/); if (ap > 0) return w.slice(0, ap);
    if (w.length > 4 && /[aeıioöuü]y[ae]$/i.test(w)) return w.slice(0, -2);
    if (w.length > 5 && /[ıiuü]n[ae]$/i.test(w)) return w.slice(0, -2);
    if (w.length >= 3 && /[^aeıioöuü][ae]$/i.test(w)) return w.slice(0, -1).replace(/ğ$/, 'k');
    return w;
  }
  function cleanDest(T, dative) {
    T = T.slice();
    while (T.length && LEAD.has(T[0].n)) T.shift();
    while (T.length && /^(icin|kadar|dogru|tarafina|bir|bi|yolu|yolunu|adresine|lutfen)$/.test(T[T.length - 1].n)) T.pop();
    if (!T.length) return '';
    const w = T.map((x) => x.raw.replace(/[.,!?;:"“”]+$/g, ''));
    if (dative) w[w.length - 1] = undative(w[w.length - 1]);
    return w.join(' ').trim();
  }
  const GO_V = '(?:gitmek ist(?:iyorum|iyom|erim|iyoruz)|gidece(?:gim|giz|m)|gidicem|gidicez|gitmem (?:lazim|gerek|gerekiyor)|gitmeliyim|gidelim|gidiyorum|gidiyoruz|gitsek|git|gitmek|gotur(?:ur musun|sene|ebilir misin|un)?|ulastir|yonlendir(?:ir misin)?|nasil (?:giderim|gidilir|gidebilirim|gidecegim|gidicem|gideriz|ulasirim)|yol tarifi(?: ver(?:ir misin)?| al| baslat| ac)?|navigasyon(?:u)?(?: ac| baslat)?|rota (?:ciz|olustur|baslat)|yolunu (?:goster|tarif et|bul|anlat)|yolu (?:goster|tarif et))';
  const GO = new RegExp('^(.+?) (' + GO_V + ')$');
  function parseNav(T, t) {
    if (/\b(navigasyon|navigasyonu|yol tarifini|rota|rotayi|yonlendirme|yonlendirmeyi|tarifi)\b.*\b(kapat|kapa|durdur|bitir|iptal|kes|birak)\b/.test(t) || /^(vardim|geldim ulastim|gitmekten vazgectim|gitmeyecegim|gitmiyorum)$/.test(t)) return { type: 'navstop' };
    if (/(ne kadar|kac metre|kac kilometre|kac dakika|cok mu)( daha)?( yol(um|umuz)?)? (kaldi|var|surer)/.test(t) || /^(nereye|ne tarafa|hangi yone|hangi tarafa|nerden|nereden) (donecegim|donucem|donuyorum|donmeliyim|gidecegim|gidicem|gideyim|donecem)$/.test(t) || /(siradaki|sonraki) (donus|adim)|tarifi (tekrarla|tekrar et|tekrar soyle)|yolu tekrar/.test(t)) return { type: 'navinfo' };
    if (/^(yol tarifi( ver| al| ac| baslat)?|navigasyon(u)?( ac| baslat)?|bir yere gitmek istiyorum|bi yere gitmek istiyorum|beni bir yere gotur|gitmek istiyorum|rota olustur)$/.test(t)) return { type: 'goto', name: '' };
    if (/\b(ekran|ekrana|geri|ana sayfa|ana sayfaya|asagi|asagiya|yukari|yukariya|sayfaya|youtube|spotify|whatsapp|instagram)\b/.test(t)) return null;
    let m = t.match(GO);
    if (m) {
      const k = m[1].split(' ').length, dat = !/^(yolunu|yolu|yol|navigasyon|rota)/.test(m[2]) || !/ icin$/.test(m[1]);
      const name = cleanDest(T.slice(0, k), dat && !/ icin$/.test(m[1]));
      if (name) return { type: 'goto', name };
    }
    m = t.match(/^(?:bana )?(?:en yakin|yakin(?:da|larda|imda|daki|lardaki|imdaki)?|buralarda|etrafta) (?:bir |bi )?(.+?)(?: (?:nerede|nerde|neresi|bul|goster|var mi|ariyorum|lazim|hangisi|ne tarafta))?$/);
    if (m) { const T2 = T.filter((x) => m[1].split(' ').includes(x.n)); const name = cleanDest(T2, false); if (name) return { type: 'goto', name }; }
    m = t.match(/^(.+?) (?:nerede|nerde|ariyorum|lazim|var mi)$/);
    if (m && /^(eczane|nobetci eczane|hastane|market|bakkal|metro|banka|cami|postane|ptt|karakol|kafe|restoran|lokanta|taksi)$/.test(m[1])) return { type: 'goto', name: m[1] };
    return null;
  }

  /* ---------- tehdit modu ---------- */
  function parseThreat(t) {
    if (/titresim|dusme|alarm|sik uyar|seyre|azalt|arttir|artir|ses tusu/.test(t)) return null;
    const noun = /\b(teh[dt]i[tdr]\w*|tedit|tahdit|tehit|tehlike\w*|engel\w*|uyari\w*|nesne\w*|algilama\w*|koruma\w*|guvenlik mod\w*|tarama\w*|cevre algi\w*|gozcu\w*)\b/.test(t);
    const off = /\b(kapat|kapa|kapatir misin|kapansin|durdur|bitir|sustur|sus|kes|birak|yeter|istemiyorum|soyleme|uyarma|devre disi|pasif)\b/.test(t);
    if (noun && off) return { type: 'threat', on: false };
    if (/^(beni )?(artik )?(uyarma|engelleri soyleme|sus artik|sus|sessiz ol)$/.test(t)) return { type: 'threat', on: false };
    if (/\b(teh[dt]i[tdr]|tedit|tahdit|tehit) mod/.test(t)) return { type: 'threat', on: true };
    if (noun && /\b(ac|acar misin|acsana|acik|acin|baslat|baslasin|basla|aktif|etkinlestir|gec|calistir|devreye|soyle|soyler misin|algila|algilamaya|tani|haber ver|uyar|goster|tara|var mi)\b/.test(t)) return { type: 'threat', on: true };
    if (/^(beni uyar|beni koru|onumdekileri soyle|onume cikanlari soyle|etrafi tara|etrafimi tara|cevreyi tara|cevremi tara|etrafi kontrol et|onumu kontrol et|yurumeye basliyorum|yuruyorum|gozum ol|goz kulak ol|bana goz ol)$/.test(t)) return { type: 'threat', on: true };
    return null;
  }

  const SMALL = [
    [/seni kim (yapti|yaratti|gelistirdi|tasarladi)|kim yapti seni/, 'maker'], [/ne yapiyorsun|napiyorsun|napiyon/, 'doing'],
    [/seni (cok )?seviyorum|harikasin|supersin|cok iyisin|aferin/, 'love'], [/(saka|fikra) (yap|anlat|patlat)|beni guldur/, 'joke'],
    [/(orada|burada|orda|burda) misin|beni duyuyor musun|duyuyor musun|sesim geliyor mu/, 'here'], [/adinin anlami|umay ne demek|ismin ne demek/, 'name'],
    [/korkuyorum|kayboldum|ne yapacagimi bilmiyorum/, 'lost'], [/gercek misin|insan misin|robot musun/, 'real']
  ];

  function parseSms(T) {
    const si = T.findIndex((x) => SMS_N.has(x.n));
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

  function parse(raw, now) {
    const T = strip(toks(raw));
    const t = T.map((x) => x.n).join(' ');
    if (!t) return { type: 'none' };
    if (/^(umay|hey umay)$/.test(t)) return { type: 'hello' };
    // Mesajın içindeki sözler başka komut sanılmasın: "anneme mesaj at neredeyim diye"
    if (!/\bacil\b/.test(t) && T.some((x) => SMS_N.has(x.n)) && T.some((x) => SMS_V.has(x.n))) return parseSms(T);
    if (/^(iptal|vazgec|bos ver|kapat|dur)$/.test(t)) return { type: 'cancel' };
    if (/(hizli ses|ses hizli|sesi hizlandir|robot ses)/.test(t) && !/konus/.test(t)) return { type: 'voicemode', fast: true };
    if (/(dogal ses|ses dogal|sesi dogal|eski ses|guzel ses)/.test(t)) return { type: 'voicemode', fast: false };
    if (/(onay (isteme|sorma|almadan)|bundan sonra (sorma|onay)|sormadan (gonder|yap|ara|at)|onaysiz)/.test(t)) return { type: 'prefs', noConfirm: true };
    if (/(her seferinde sor|onay iste|onay sor|yine sor|tekrar sor)/.test(t)) return { type: 'prefs', noConfirm: false };
    {
      const th = parseThreat(t); if (th) return th;
    }
    if (/\b(pil|sarj|batarya)/.test(t)) return { type: 'battery' };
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
      const nv = parseNav(T, t); if (nv) return nv;
    }
    if (/acil (durum )?kisi/.test(t)) return { type: 'setsos' };
    if (/^(yardim cagir|yardim et|yardim edin|acil durum|acil yardim|acil mesaj|imdat|beni kurtar|kurtar beni)\b/.test(t)) return { type: 'sos' };
    if (/\bneredeyim|\bnerdeyim|konumum|bulundugum yer|konumumu soyle/.test(t)) return { type: 'where' };
    if (/^(tanitim|tanitimi|turu|tur baslat|ilk kurulum|kurulum|rehber)/.test(t)) return { type: 'tour' };
    if (/neler yapabil|ne yapabil|ne ise yar|nasil kullan|komutlar|ozelliklerin|yardim|kendini tanit/.test(t)) return { type: /kendini tanit/.test(t) ? 'tour' : 'help' };
    if (/\balarm/.test(t)) return Object.assign({ type: 'alarm' }, parseAlarmTime(T, t, now));
    if (/saat kac|saati soyle|su an saat|saat ne/.test(t)) return { type: 'time' };
    if (/bugun gunlerden|gunlerden ne|bugun ayin|bugunun tarihi|tarih(i)? (ne|soyle)|bugun tarih/.test(t)) return { type: 'date' };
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

    if (T.some((x) => SMS_N.has(x.n))) return parseSms(T);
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
    if (/tesekkur|sag ol|eyvallah/.test(t) && T.length <= 5) return { type: 'thanks' };
    if (/\bkimsin|adin ne|sen nesin/.test(t)) return { type: 'who' };
    if (/nasilsin|naber|ne haber|iyi misin/.test(t) && T.length <= 5) return { type: 'how' };
    if (T.length <= 7) for (const [re, key] of SMALL) if (re.test(t)) return { type: 'small', key };
    return { type: 'unknown', text: raw };
  }

  function yesNo(raw) {
    const t = norm(raw);
    if (/\b(hayir|iptal|vazgec|olmaz|yapma|istemiyorum|dur)\b/.test(t)) return false;
    if (/\b(evet|tamam|olur|onay|onayliyorum|onayla|gonder|ara|yolla|aynen|dogru|peki)\b/.test(t)) return true;
    return null;
  }

  /* ---------- yanlış duyulan kelimeleri onarma ---------- */
  const VOCAB = ('tehdit modunu modu engelleri engel uyarilari onumde etrafimda karsimda etrafi goruyorsun anlat neredeyim navigasyon gitmek istiyorum gotur eczane hastane market durak ' +
    'eczaneye hastaneye markete duraga tarifi saati soyle batarya sarj yuzde sesi kapat baslat durdur alarm dakika sonra okur musun yaziyi tabelayi etiketi elimdeki parayi renk yapabilirsin ' +
    'tanitimi yuruyus paylas konumumu bildirimleri mesajlarimi yakin bugun gunlerden tarih otobus trafik isigi').split(' ');
  const VSET = new Set(VOCAB);
  function repair(raw) {
    let ch = false;
    const w = toks(raw).map((x) => {
      if (x.n.length < 4 || VSET.has(x.n)) return x.raw;
      const lim = x.n.length >= 7 ? 2 : 1; let best = null, bd = 9, tie = false;
      for (const v of VOCAB) { if (Math.abs(v.length - x.n.length) > lim) continue; const d = lev(x.n, v); if (d < bd) { bd = d; best = v; tie = false; } else if (d === bd) tie = true; }
      if (best && bd <= lim && !tie) { ch = true; return best; }
      return x.raw;
    });
    return ch ? w.join(' ') : raw;
  }
  const NO_REPAIR = new Set(['unknown', 'none', 'sos', 'call', 'sms', 'ui', 'agent', 'open', 'cancel', 'prefs', 'setsos', 'saveplace']);
  /* Tanıyıcının bütün tahminlerine bakar: önce olduğu gibi, olmazsa onarılmış haliyle. {c, text, names, fixed} */
  function understand(alts, now) {
    alts = alts.filter(Boolean);
    let c = null, text = alts[0] || '', fixed = false;
    for (const a of alts) {
      const p = parse(a, now); if (p.type === 'unknown' || p.type === 'none') continue;
      if (!c) { c = p; text = a; }
      if (p.type !== 'open') { c = p; text = a; break; }                  // "aç" biten her cümle uygulama açmaya benzer: daha belirgin tahmin varsa o geçer
    }
    if (!c) for (const a of alts) { const f = repair(a); if (f === a) continue; const p = parse(f, now); if (!NO_REPAIR.has(p.type)) { c = p; text = a; fixed = true; break; } }
    if (!c) c = parse(text, now);
    const names = [];
    for (const a of alts) { const p = parse(a, now); if (p.type === c.type && p.name && !names.includes(p.name)) names.push(p.name); }
    return { c, text, names, fixed };
  }
  /* Sonu değişmeyecek kısa komutlar: söylenir söylenmez, sessizlik beklemeden çalıştırılabilir. */
  const INSTANT = new Set(['threat', 'time', 'date', 'battery', 'navstop', 'navinfo', 'where', 'cancel', 'walk']);
  function instant(text) { const c = parse(text); return INSTANT.has(c.type) && toks(text).length <= 6; }
  /* Yapay zekaya sormadan çalıştırılacak kadar kesin mi? Uzun cümlelerde kelime kalıbı yanıltabilir. */
  function certain(c, text) {
    if (c.type === 'unknown' || c.type === 'none') return false;
    const n = toks(text).length;
    if (c.type === 'sms' || c.type === 'goto' || c.type === 'saveplace' || c.type === 'agent') return n <= 25;
    if (c.type === 'call' || c.type === 'open') return n <= 5;
    return n <= 9;
  }

  const U = { available: false, active: false, norm, parse, yesNo, matchNames, pickBest, numWord, distWords, repair, understand, instant, certain, category, cleanDest: (s) => cleanDest(toks(s), /['’](?:y?[ae]|n[ae])$/i.test(s)) };
  root.UmayCmd = U;
  if (typeof module !== 'undefined' && module.exports) module.exports = U;
})(typeof window !== 'undefined' ? window : globalThis);
