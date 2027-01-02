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
  /* Rehberde en iyi eşleşme: {best} ya da {ambiguous:[...]} ya da {}. partial: söylenen isim yalnızca kısmen tuttu
     ("Ahmet Eren" dendi, rehberde sadece "Ahmet" var): çağıran, kullanıcıya sormadan bunu kullanmamalı. */
  const TITLE = new Set(['abi', 'abim', 'abiye', 'abiyi', 'abla', 'ablaya', 'ablayi', 'ablam', 'hanim', 'hanima', 'hanimi', 'bey', 'beye', 'beyi', 'teyze', 'teyzeye', 'teyzeyi', 'amca', 'amcaya', 'amcayi', 'dayi', 'dayiya', 'dayiyi', 'hoca', 'hocaya', 'hocayi', 'hocam', 'kardes', 'kardesim', 'kanka', 'kankam', 'kankama', 'kankami', 'arkadasim', 'arkadasima', 'arkadasimi', 'doktor', 'usta', 'ustaya']);
  function pickBest(query, items) {
    let m = matchNames(query, items), partial = false;
    if (!m.length) {
      const all = norm(query).split(' ').filter(Boolean), core = all.filter((w) => !TITLE.has(w));
      if (core.length && core.length < all.length) m = matchNames(core.join(' '), items);          // "Ali abi" → "Ali"
      if (!m.length && core.length > 1) {
        const got = new Map();
        for (const w of core) if (w.length >= 3) for (const x of matchNames(w, items)) {
          const k = norm(x.item.name || x.item.label);
          if (!got.has(k) || got.get(k).score < x.score) got.set(k, x);
        }
        m = Array.from(got.values()).sort((a, b) => b.score - a.score); partial = m.length > 0;
      }
    }
    if (!m.length) return {};
    const top = m.filter((x) => m[0].score - x.score < 0.01);
    if (top.length > 1) return { ambiguous: top.slice(0, 3).map((x) => x.item), partial };
    return { best: m[0].item, partial };
  }
  /* Kişi adının nerede bittiğini rehbere bakarak bulur: ["Ayşe","Teyze'ye","geç","kalacağım"] → 2. Bulamazsa 0. */
  function nameLen(words, items) {
    let k = 0;
    for (let n = 1; n <= Math.min(4, words.length); n++) if (matchNames(words.slice(0, n).join(' '), items).length) k = n; else if (k) break;
    if (k && words[k] && TITLE.has(norm(words[k]))) k++;
    return k;
  }

  /* ---------- komut çözümleme ---------- */
  const FILLER = new Set(['lutfen', 'bana', 'beni', 'su', 'bir']);
  const CALL_V = new Set(['ara', 'arar', 'arayabilir', 'arasana', 'arayin', 'aramak', 'arasan', 'arayalim']);
  const SMS_N = new Set(['mesaj', 'sms', 'mesaji', 'mesajini', 'mesaja']);
  /* "gönder, gönderir misin, gönderirmisin, göndersene, göndermeni istiyorum": hepsi aynı istek. "gönderme" ve "gönderdi" değil. */
  const ASK = '(?:misin|misiniz|musun|musunuz)?';
  const SMS_V = new RegExp('^(?:gonder(?:ir|ebilir|sene|iver|iverir|in|elim|eyim|mek|men|meni|menizi)?|yolla(?:r|yabilir|sana|yiver|yin|yalim|yayim|mak|man|mani|manizi)?|ilet(?:ir|ebilir|sene|iver|in|elim|mek|men|meni|menizi)?|at(?:ar|abilir|sana|iver|in|alim|ayim|mak|man|mani|manizi)?|yaz(?:ar|abilir|sana|iver|alim|ayim|mak|man|mani|manizi)?)' + ASK + '$');
  const WA_W = /^(whats?ap|vh?ats?ap|wats?ap|vots?ap|wh?ats|vats)/;
  /* Emri kibarlaştıran sözler: mesajın kendisi değildir. */
  const POLITE = /^(?:m[iu]s[iu]n(?:[iu]z)?|lutfen|acaba|istiyorum|isterim|isterdim|lazim|gerek|gerekiyor|umay|kanka|zahmet|olmazsa|rica|ederim|olur|tamam|mi|mu|bi|hemen|simdi|artik|hadi|haydi|diye|sunu|soyle|su|mesaji|mesaj|yaz|yazarak)$/;
  /* Mesaj metnini temizler: baştaki/sondaki emir kalıntıları gider, geriye yalnızca kibarlık sözü kaldıysa metin yok demektir. */
  function cleanText(T) {
    T = T.slice();
    while (T.length && /^m[iu]s[iu]n([iu]z)?$/.test(T[0].n)) T.shift();
    if (T.length && T.every((x) => POLITE.test(x.n))) return '';
    const s = () => T.map((x) => x.n).join(' ') + ' ';
    const cut = s().match(/^(?:(?:lutfen )?(?:istiyorum|isterim|isterdim) |lutfen (?=su |sunu |soyle ))?(?:(?:ve )?(?:ona |icine |icinde |icerigi |mesajda |mesaj )?(?:de ki|sunu yaz|sunu de|soyle yaz|soyle de|su mesaji yaz|su sekilde|sunu soyle|sunu|soyle(?= [^b]))|mesaj su|metin su) /) || s().match(/^(?:istiyorum|isterim|lazim) /);
    if (cut) T = T.slice(cut[0].trim().split(' ').length);
    const tail = s().match(/ (?:diye(?: (?:yaz\w*|gonder\w*|at|ilet|soyle))?(?: m[iu]s[iu]n(?:[iu]z)?)?|yazar m[iu]s[iu]n|gonderir m[iu]s[iu]n|atar m[iu]s[iu]n|yaz) $/);
    if (tail && T.length > tail[0].trim().split(' ').length) T = T.slice(0, T.length - tail[0].trim().split(' ').length);
    return T.map((x) => x.raw).join(' ').replace(/^[\s:,.;"“”-]+/, '').replace(/["“”]+$/, '').trim();
  }

  /* "açar mısın / açabilir misin / açarmısın / açsana / açmanı istiyorum" → "aç". Bütün komut kalıpları yalnızca yalın emri tanısa yeter. */
  const VERB = {};
  ('aç:açar,açabilir,açsana,açıver,açman,açmanı|kapat:kapatır,kapatabilir,kapatsana,kapatman,kapatmanı|ara:arar,arayabilir,arasana,arayıver,araman,aramanı|oku:okur,okuyabilir,okusana,okuman,okumanı|söyle:söyler,söyleyebilir,söylesene,söylemen,söylemeni|' +
    'götür:götürür,götürebilir,götürsene,götürmen,götürmeni|bul:bulur,bulabilir,bulsana,bulman,bulmanı|kur:kurar,kurabilir,kursana,kurman,kurmanı|başlat:başlatır,başlatabilir,başlatsana,başlatman,başlatmanı|durdur:durdurur,durdurabilir,durdursana,durdurman|' +
    'göster:gösterir,gösterebilir,göstersene,göstermen,göstermeni|anlat:anlatır,anlatabilir,anlatsana,anlatman,anlatmanı|kaydet:kaydeder,kaydedebilir,kaydetsene,kaydetmen,kaydetmeni|paylaş:paylaşır,paylaşabilir,paylaşsana,paylaşman,paylaşmanı|bak:bakar,bakabilir,baksana,bakman,bakmanı|' +
    'kıs:kısar,kısabilir,kıssana,kısman,kısmanı|artır:artırır,artırabilir,artırsana|azalt:azaltır,azaltabilir,azaltsana|yükselt:yükseltir,yükseltebilir,yükseltsene|çal:çalar,çalabilir,çalsana|ver:verir,verebilir,versene,vermen,vermeni|çalıştır:çalıştırır,çalıştırabilir,çalıştırsana|' +
    'tarif et:tarif eder,tarif edebilir|telefon et:telefon eder,telefon edebilir').split('|').forEach((x) => { const [k, l] = x.split(':'); l.split(',').forEach((f) => { if (!f.includes(' ')) VERB[norm(f)] = { n: norm(k), raw: k }; }); });
  const MOD = /^m[iu]s[iu]n([iu]z)?$/;
  function polite(T) {
    const out = [];
    for (let i = 0; i < T.length; i++) {
      const x = T[i], nx = T[i + 1], glued = x.n.match(/^(.+?)m[iu]s[iu]n(?:[iu]z)?$/);
      if (glued && VERB[glued[1]]) { out.push(VERB[glued[1]]); continue; }
      const v = VERB[x.n];
      if (v && nx && MOD.test(nx.n)) { out.push(v); i++; continue; }
      if (v && /(ma|me)n[iu]?$/.test(x.n) && nx && /^(istiyorum|isterim|isterdim|lazim|gerek|gerekiyor|rica)$/.test(nx.n)) { out.push(v); i++; if (T[i + 1] && T[i + 1].n === 'ederim') i++; continue; }
      if (v && /(sana|sene|iver)$/.test(x.n)) { out.push(v); continue; }
      out.push(x);
    }
    return out;
  }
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

  const bare = (x) => { const m = String(x.raw).match(/^(.+?)['’`´]/); return m ? m[1] : String(x.raw).replace(/[.,!?;:"“”]+$/g, ''); };
  const DAT = (x) => /['’`´](?:y|n)?[ae]\W*$/i.test(x.raw) || (x.n.length > 3 && /[ae]$/.test(x.n) && !/['’`´]/.test(x.raw));
  const NOT_NAME = /^(su|bu|bir|bi|lutfen|bana|sana|hemen|simdi|yeni|sms|uzerinden|uzerinde|uygulamasindan|uygulamasi|ile|ac|acip|gir|girip|ve|hadi|haydi|ya|umay|kisa|sesli|adli|kisisine|kisiye|isimli|numarasina)$/;
  /* Mesajdan önceki sözler: "Ahmet Eren'e WhatsApp'tan yarın geliyorum diye" → isim + (varsa) mesaj metni */
  function splitPre(P) {
    let T = P.filter((x, i) => !WA_W.test(x.n) && !(i && WA_W.test(P[i - 1].n) && /^(tan|dan|ten|den|ta|da|te|de|a|i|ile|uzerinden|uygulamasindan)$/.test(x.n)));
    while (T.length && NOT_NAME.test(T[0].n)) T.shift();
    const diye = T.findIndex((x) => /^(diye|seklinde)$/.test(x.n)); if (diye > 0) T = T.slice(0, diye);
    let k = T.findIndex((x) => /['’`´](?:y|n)?[ae]\W*$/i.test(x.raw)) + 1;                    // kesme işaretli yönelme eki en güvenilir işaret
    if (!k) { k = T.findIndex(DAT) + 1; while (k && T[k] && TITLE.has(T[k].n)) k++; }
    if (!k || (diye < 0 && T.slice(k).every((x) => NOT_NAME.test(x.n)))) k = k || T.length;
    const clean = (a) => a.filter((x) => !NOT_NAME.test(x.n));
    const rest = T.slice(k);
    return { name: clean(T.slice(0, k)), rest: rest.every((x) => NOT_NAME.test(x.n)) ? [] : rest, words: T.filter((x, i) => i < k || !NOT_NAME.test(x.n)) };
  }
  function parseSms(T) {
    const si = T.findIndex((x) => SMS_N.has(x.n)), wa = T.some((x) => WA_W.test(x.n));
    let sj = T.findIndex((x, j) => j > si && SMS_V.test(x.n));
    if (sj < 0) for (let j = 0; j < si; j++) if (SMS_V.test(T[j].n)) { sj = j; break; }
    let pre = splitPre(si >= 0 ? T.slice(0, si).filter((x, j) => j !== sj) : T.slice(0, sj)), text = '';
    if (sj > si) {
      let after = T.slice(sj + 1);
      while (after.length && MOD.test(after[0].n)) after = after.slice(1);
      if (!pre.name.length && after.length && !after.every((x) => POLITE.test(x.n))) {      // "mesaj gönder Ahmet'e geliyorum"
        while (after.length > 1 && (POLITE.test(after[0].n) || WA_W.test(after[0].n))) after = after.slice(1);
        const p = splitPre(after); let k = after.findIndex(DAT) + 1; if (!k) k = 1;
        pre = { name: p.name.length < after.length ? p.name : after.slice(0, k), rest: [], words: [] };
        after = after.slice(after.indexOf(pre.name[pre.name.length - 1]) + 1);
      }
      text = cleanText(after);
      if (!text && si >= 0) text = cleanText(T.slice(si + 1, sj).filter((x) => !WA_W.test(x.n) && !DAT(x) || T.slice(si + 1, sj).length > 2));      // "Ahmet'e mesaj, geliyorum, gönder"
    }
    if (!text && pre.rest.length) text = cleanText(pre.rest);
    const out = { type: 'sms', wa, name: pre.name.map((x) => norm(bare(x))).join(' '), text };
    if (pre.name.length) out.show = pre.name.map(bare).join(' ');
    if (pre.rest.length && text) out.words = pre.words.map((x) => x.raw);                     // isim nerede bitiyor: çalıştırırken rehberle kesinleştirilir
    return out;
  }
  /* "mesaj" kelimesi geçmeyen istek: "Ahmet'e WhatsApp'tan geliyorum yaz", "anneme geç kalacağım diye yaz" */
  function smsNoNoun(T, t) {
    if (/\b(konum\w*|foto\w*|resim\w*|resmi|video\w*|dosya\w*|para|lira|ekran\w*|arama\w*|kutu\w*|buraya|oraya|not|nota|notlara|google\w*|youtube\w*|adres\w*|ses kaydi|bana|kac|ne|nasil|mail\w*|eposta)\b/.test(t)) return null;
    let e = T.length; while (e > 1 && (MOD.test(T[e - 1].n) || /^(lutfen|istiyorum|lazim|gerekiyor)$/.test(T[e - 1].n))) e--;
    const v = e - 1, wa = T.some((x) => WA_W.test(x.n));
    if (v < 1) return null;
    const p0 = T.slice(0, v), ap = p0.some((x) => /['’`´](?:y|n)?[ae]\W*$/i.test(x.raw)), diye = p0.length > 2 && p0[p0.length - 1].n === 'diye';
    if (SMS_V.test(T[v].n) && (wa || ((ap || diye) && /^(yaz|gonder|yolla|ilet)/.test(T[v].n)))) {
      const c = parseSms(T.slice(0, v + 1)); if (c.name) return c;
    }
    const w = T.findIndex((x, j) => j > 0 && SMS_V.test(x.n));                                 // "Ahmet'e WhatsApp'tan yaz geliyorum"
    if (wa && w > 0 && T.findIndex((x) => WA_W.test(x.n)) < w) { const c = parseSms(T); if (c.name) return c; }
    return null;
  }

  function parse(raw, now) {
    const T0 = strip(toks(raw)), t0 = T0.map((x) => x.n).join(' ');
    // Notlar en başta: "not al yarın Ahmet'e mesaj at" bir not, mesaj değil
    {
      const V = '(?:al|alir|alabilir|alsana|et|eder|edebilir|ekle|ekler|ekleyebilir)(?: m[iu]s[iu]n(?:[iu]z)?)?';
      if (/\bnotlar(im|imi|i|imda)?\b/.test(t0)) { if (/\b(sil|temizle|siler|temizler)\b/.test(t0)) return { type: 'notesclear' }; if (/\b(oku|okur|soyle|soyler|say|ne|neler|var|dinlet)\b/.test(t0)) return { type: 'notes' }; }
      let m = t0.match(new RegExp('^(?:(?:bana|bunu|sunu|bir|lutfen) )*not ' + V + '( |$)'));
      if (m) return { type: 'note', text: T0.slice(m[0].trim().split(' ').length).map((x) => x.raw).join(' ').replace(/^[\s:,.-]+/, '') };
      m = t0.match(new RegExp('^(.+?)(?: diye)?(?: bir)? not ' + V + '$'));
      if (m) return { type: 'note', text: T0.slice(0, m[1].split(' ').length).map((x) => x.raw).join(' ') };
    }
    // Mesajın içindeki sözler başka komut sanılmasın: "anneme mesaj at neredeyim diye"
    if (!/\bacil\b/.test(t0) && !/onay|sormadan/.test(t0)) {
      const si = T0.findIndex((x) => SMS_N.has(x.n));
      if (si >= 0 && T0.some((x) => SMS_V.test(x.n))) return parseSms(T0);
      const li = T0.findIndex((x) => /^(konumumu|konumu|yerimi)$/.test(x.n));                    // "Ahmet'e WhatsApp'tan konumumu gönder"
      if (si < 0 && li > 0 && T0.slice(li + 1).some((x) => SMS_V.test(x.n) || /^paylas/.test(x.n))) { const c = parseSms(T0.slice(0, li).concat([{ n: 'gonder', raw: 'gönder' }])); if (c.name) return Object.assign(c, { loc: true, text: '' }); }
      if (si < 0) { const c = smsNoNoun(T0, t0); if (c) return c; }
    }
    const T = polite(T0), t = T.map((x) => x.n).join(' ');
    if (!t) return { type: 'none' };
    if (/^(umay|hey umay)$/.test(t)) return { type: 'hello' };
    if (/^(iptal|vazgec|bos ver|kapat|dur)$/.test(t)) return { type: 'cancel' };
    if (/^acil (durum\w*|mesaj\w*) (iptal|durdur|gonderme|vazgec)/.test(t)) return { type: 'cancel' };
    if (/^(tekrarla\w*|tekrar (et|eder misin|edebilir misin|soyle|oku)|bir daha (soyle|oku|anlat)|ne (dedin|demistin|soyledin)|(son )?soyledigini (tekrarla|tekrar et|tekrar soyle)|(seni )?(anlamadim|duyamadim|duymadim|kacirdim)( tekrar (et|soyle|eder misin))?)$/.test(t)) return { type: 'repeat' };
    if (/\bhava(nin)? (durumu|nasil|kac derece|soguk mu|sicak mi)|\bhava\b.*\b(nasil|nasil olacak|kac derece)\b|\b(yagmur|kar) (yagacak|yagiyor|yagar|var) m|semsiye (al|lazim|gerek)|(disarisi|bugun|yarin) (kac derece|soguk mu|sicak mi)/.test(t)) return { type: 'weather', day: /\byarin\b/.test(t) ? 1 : 0 };
    if (/^(durum (ozeti|raporu|ne|nedir)|(durumu|gunu) ozetle|gun(un|umun) ozeti|genel durum|bana durum ver|her sey yolunda mi)$/.test(t)) return { type: 'status' };
    if (/\bsalla\w*/.test(t) && /\b(kapat|kapa|kes|istemiyorum)\b/.test(t)) return { type: 'tune', what: 'shake', dir: 0, on: false };
    if (/\bsalla\w*/.test(t) && /\b(ac|acik|baslat)\b/.test(t)) return { type: 'tune', what: 'shake', dir: 0, on: true };
    if (/(hizli ses|ses hizli|sesi hizlandir|robot ses)/.test(t) && !/konus/.test(t)) return { type: 'voicemode', fast: true };
    if (/(dogal ses|ses dogal|sesi dogal|eski ses|guzel ses)/.test(t)) return { type: 'voicemode', fast: false };
    if (/(onay (isteme|sorma|almadan)|bundan sonra (sorma|onay)|sormadan (gonder|yap|ara|at)|onaysiz)/.test(t)) return { type: 'prefs', noConfirm: true };
    if (/(her seferinde sor|onay iste|onay sor|yine sor|tekrar sor)/.test(t)) return { type: 'prefs', noConfirm: false };
    {
      const th = parseThreat(t); if (th) return th;
    }
    if (/\b(pil|sarj|batarya)/.test(t)) return { type: 'battery' };
    if (/(paylasimi|takibi|konum paylasimini)\s+(durdur|bitir|kapat|iptal)/.test(t)) return { type: 'stopshare' };
    if (/(konumumu|yerimi)\s+(paylas|takip ettir|izlet|gonder|at$|yolla)|konum paylas|beni takip ettir/.test(t)) return { type: 'share' };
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
    if (/(bunu oku|sunu oku|yaziyi oku|tabelayi oku|etiketi oku|menuyu oku|ne yaziyor|burada ne yaziyor|kutuyu oku|belgeyi oku)/.test(t)) return { type: 'look', kind: 'read' };
    {
      const tn = (what, dir, on) => ({ type: 'tune', what, dir, on });
      if (/titresim/.test(t)) return /kapat|kapa|kes|istemiyorum/.test(t) ? tn('vib', 0, false) : /\b(ac|acik)\b/.test(t) ? tn('vib', 0, true) : { type: 'unknown', text: raw };
      if (/kontrast/.test(t)) return tn('contrast', 0, !/kapat|kapa|kes/.test(t));
      if (/(buyuk yazi|yazilari buyut|yaziyi buyut)/.test(t)) return tn('big', 0, !/kapat|kapa|kes/.test(t));
      if (/yazilari kucult|yaziyi kucult/.test(t)) return tn('big', 0, false);
      if (/^(ses\w*|konusma\w*) (artik )?((gozluk\w*|telefon\w*)( hoparlor\w*)?|hoparlor\w*) (ver|al|cikar|gelsin|ciksin|gecir|aktar|olsun|duyayim)$|^(gozluk\w*|telefon\w*|hoparlor\w*) konus$|^gozluk hoparlor\w* (ac|kapat|kapa|kullan)$/.test(t)) return tn('out', 0, !/telefon|kapat|kapa/.test(t));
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
    if (/^(yardim cagir|yardim et|yardim edin|acil durum|acil yardim|acil mesaj|imdat|beni kurtar|kurtar beni)\b/.test(t)) {
      if (/\b(dustum|kalkamiyorum|yaralandim|yaralandi|bayil\w*|kaza|saldir\w*|yangin|kanama\w*|kalbim|nefes)\b/.test(t) || (T.length <= 5 && !/\b(nedir|nasil|ne demek|kim|neden)\b/.test(t) && (!/^yardim ed?[ti]n?\b/.test(t) || T.length <= 3))) return { type: 'sos' };
      if (/^yardim (et|edin) /.test(t)) { const r = parse(T.slice(2).map((x) => x.raw).join(' '), now); return r.type === 'unknown' ? { type: 'unknown', text: raw } : r; }      // "yardım et, şunu oku": acil durum değil
      return { type: 'unknown', text: raw };
    }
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

    if (T.some((x) => SMS_N.has(x.n))) return parseSms(T0);
    // arama
    const ci = T.findIndex((x, i) => CALL_V.has(x.n) || (x.n === 'telefon' && T[i + 1] && /^(et|ac)$/.test(T[i + 1].n)));
    if (ci >= 0) {
      const ok = (x, i, a) => !FILLER.has(x.n) && !WA_W.test(x.n) && !/^(telefonla|telefondan|cepten|hemen|simdi|istiyorum|et|ac|tan|dan|uzerinden|goruntulu|sesli|umay|misin|musun|kisisini|adli)$/.test(x.n);
      let nameT = T.slice(0, ci).filter(ok);
      if (!nameT.length) nameT = T.slice(ci + 1).filter(ok);
      const c = { type: 'call', name: nameT.map((x) => norm(bare(x))).join(' ') };
      if (nameT.length) c.show = nameT.map(bare).join(' ');
      return c;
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
    if (/\b(hayir|yok|iptal|vazgec\w*|olmaz|olmasin|yapma|gonderme|yollama|arama|atma|istemiyorum|istemem|dur|yanlis|degil|bosver|bos ver)\b/.test(t)) return false;
    if (/\b(evet|evt|he|hee|hi hi|tamam|tamamdir|olur|olsun|onay|onayliyorum|onayla|gonder|gonderebilirsin|ara|arayabilirsin|yolla|at|yap|aynen|dogru|peki|tabii?|tabiki|elbette|kesinlikle|gidelim|baslat|ac|ok|okey)\b/.test(t)) return true;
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
  const LOOSE = new Set(['help', 'battery', 'where', 'look', 'tune', 'volume', 'small', 'time', 'date', 'tour', 'share', 'notifs', 'weather', 'how', 'thanks', 'hello', 'alarm']);
  /* ai: yapay zeka hazır. O zaman kelimesi geçtiği için tutan uzun cümleler ("bu ilacı nasıl kullanacağım") yerelde tahmin edilmez, yapay zekaya sorulur. */
  function certain(c, text, ai) {
    if (c.type === 'unknown' || c.type === 'none') return false;
    const n = polite(strip(toks(text))).length;
    if (ai && LOOSE.has(c.type) && n > (c.type === 'help' ? 4 : 6)) return false;
    if (c.type === 'note' || c.type === 'sos') return true;
    if (c.type === 'sms' && !c.name) return n <= 6;
    if (c.type === 'sms' || c.type === 'goto' || c.type === 'saveplace' || c.type === 'agent') return n <= 40;
    if (c.type === 'call' || c.type === 'open') return n <= 5;
    return n <= 9;
  }

  /* "saat kaç ve pil ne kadar", "tehdit modunu aç sonra beni eczaneye götür" → iki ayrı iş. İçinde serbest metin olan (mesaj, not) cümleler bölünmez. */
  const LEFT = new Set(['threat', 'time', 'date', 'battery', 'where', 'volume', 'walk', 'navstop', 'navinfo', 'tune', 'look', 'weather', 'status', 'notifs']), RIGHT = new Set([...LEFT, 'goto', 'call', 'alarm', 'open', 'share', 'notes']);
  function split(raw) {
    const w = toks(raw); if (w.length < 4) return null;
    if (/^(sms|note)$/.test(parse(raw).type)) return null;
    for (let i = 1; i < w.length - 1; i++) {
      if (!/^(ve|sonra|ardindan|ayrica)$/.test(w[i].n)) continue;
      const j = /^(sonra|ardindan|ayrica|bir)$/.test(w[i + 1].n) && i + 2 < w.length ? i + 2 : i + 1;
      const a = w.slice(0, i).map((x) => x.raw).join(' '), b = w.slice(j).map((x) => x.raw).join(' '), pa = parse(a), pb = parse(b);
      if (!LEFT.has(pa.type) || !RIGHT.has(pb.type) || (pa.type === pb.type && pa.type !== 'look')) continue;
      return [a].concat(split(b) || [b]);
    }
    return null;
  }
  /* İnternet yokken anlaşılamayan cümleye en yakın bilinen komut; emin değilse ''. */
  const SAMPLES = ['tehdit modunu aç', 'tehdit modunu kapat', 'önümde ne var', 'neredeyim', 'saat kaç', 'bugün günlerden ne', 'pil ne kadar', 'hava nasıl', 'mesajlarımı oku', 'konumumu paylaş', 'navigasyonu kapat', 'ne kadar kaldı', 'yürüyüş modunu aç', 'yürüyüş modunu kapat', 'bunu oku', 'bu ne renk', 'bu kaç lira', 'kapıyı bul',
    'sesi aç', 'sesi kıs', 'daha yavaş konuş', 'daha hızlı konuş', 'notlarımı oku', 'durum özeti', 'en yakın eczane', 'kayıtlı yerlerim', 'acil durum kişisini belirle', 'neler yapabilirsin'];
  function suggest(alts) {
    let best = '', bs = 0;
    for (const a of (alts || []).filter(Boolean)) {
      const w = norm(a).split(' ').filter((x) => x.length > 1); if (!w.length || w.length > 7) continue;
      for (const s of SAMPLES) {
        const k = norm(s).split(' ').filter((x) => x.length > 1), sim = (x, l) => Math.max(...l.map((y) => 1 - lev(x, y) / Math.max(x.length, y.length)));
        const len = k.reduce((z, x) => z + x.length, 0), fwd = k.reduce((z, x) => z + sim(x, w) * x.length, 0) / len, back = w.reduce((z, x) => z + sim(x, k) * x.length, 0) / w.reduce((z, x) => z + x.length, 0);
        const v = (fwd + back) / 2; if (v > bs) { bs = v; best = s; }
      }
    }
    return bs >= 0.68 ? best : '';
  }
  /* Söylenene harf olarak en çok benzeyen n isim: yapay zekaya bütün rehberi değil, yalnızca adayları göstermek için. */
  function near(query, names, n) {
    const w = norm(query).split(' ').filter((x) => x.length > 1); if (!w.length) return [];
    return names.filter(Boolean).map((x) => { const k = norm(x).split(' ').filter(Boolean); return { x, s: k.length ? Math.max(...w.map((a) => Math.max(...k.map((b) => 1 - lev(a, b) / Math.max(a.length, b.length))))) : 0 }; })
      .filter((o) => o.s > 0.3).sort((a, b) => b.s - a.s).slice(0, n || 30).map((o) => o.x);
  }

  const U = { available: false, active: false, split, suggest, near, norm, parse, yesNo, matchNames, pickBest, nameLen, cleanText: (s) => cleanText(toks(s)), numWord, distWords, repair, understand, instant, certain, category, cleanDest: (s) => cleanDest(toks(s), /['’](?:y?[ae]|n[ae])$/i.test(s)) };
  root.UmayCmd = U;
  if (typeof module !== 'undefined' && module.exports) module.exports = U;
})(typeof window !== 'undefined' ? window : globalThis);
