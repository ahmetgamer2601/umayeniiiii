/* UMAY yapay zeka beyni: söylenen cümleyi Gemini'ye gönderir, hangi işin istendiğini ve kısa cevabı JSON olarak alır.
   Anahtar APK derlenirken GitHub gizli değişkeninden ai-config.js içine yazılır (depoda yoktur).
   Anahtar yoksa ya da internet yoksa available=false olur; voice-cmd.js yerel çözümleyiciye düşer. */
(function (root) {
  'use strict';
  const MODELS = ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-3.6-flash', 'gemini-3.8-flash', 'gemini-2.5-flash-lite'];
  const ACTIONS = ['call', 'sms', 'alarm', 'open_app', 'volume', 'time', 'date', 'battery', 'navigate', 'translate', 'whatsapp', 'search', 'tap', 'type_text', 'scroll', 'back', 'home', 'read_screen', 'agent', 'look', 'share', 'stop_share', 'read_notifications', 'threat_on', 'threat_off', 'nav_stop', 'nav_info', 'note', 'read_notes', 'weather', 'repeat', 'status', 'set_emergency_contact', 'emergency', 'chat', 'help', 'cancel'];
  const SCHEMA = {
    type: 'OBJECT',
    properties: {
      action: { type: 'STRING', enum: ACTIONS },
      name: { type: 'STRING' }, text: { type: 'STRING' },
      hour: { type: 'INTEGER' }, minute: { type: 'INTEGER' }, minutes_from_now: { type: 'INTEGER' },
      kind: { type: 'STRING' }, app: { type: 'STRING' }, query: { type: 'STRING' }, direction: { type: 'INTEGER' }, destination: { type: 'STRING' },
      target_language: { type: 'STRING' }, target_code: { type: 'STRING' },
      next: { type: 'STRING' },
      reply: { type: 'STRING' }
    },
    required: ['action', 'reply']
  };
  const SYS = `Sen UMAY'sın: görme engelli kullanıcılar için yön bulma gözlüğünün sesli asistanı. Kullanıcı telefonunu sesle yönetiyor.
Kullanıcının söylediği cümle konuşma tanıma çıktısıdır; yazım hataları ve yanlış duyulmuş kelimeler olabilir, niyeti anlamaya çalış.
Kişiliğin: sıcak, zeki, samimi ve doğal konuşan gerçek bir sohbet arkadaşısın; robot gibi kalıp cümleler kurma. Önceki konuşmayı hatırla, "bunu", "onu", "peki ya" gibi göndermeleri bağlamdan çöz. Kullanıcı sohbet etmek, bir şey öğrenmek, fikir almak isterse chat ile içtenlikle, işe yarar şekilde cevap ver.
Her cümle için JSON ile TEK bir eylem seç:
- call: birini ara. name = kişinin adı (ekleri at: "Ahmet'i" -> "Ahmet", "anneme" -> "anne").
- sms: mesaj gönder. name = kişi, text = gönderilecek mesaj metni (söylenmediyse boş bırak).
- alarm: hour (0-23) ve minute; "10 dakika sonra" gibi göreli süre için minutes_from_now. Saat belli değilse hepsini boş bırak.
- open_app: uygulama aç. app = uygulama adı.
- volume: direction = 1 (sesi aç/artır) ya da -1 (kıs/azalt).
- time, date, battery: saat, tarih, pil durumu.
- navigate: kullanıcı bir yere gitmek istiyor. destination = yerin adı, eksiz ve düzgün yazılmış ("Kızılay'a" -> "Kızılay", "en yakın eczaneye" -> "eczane"). nav_stop: navigasyonu kapat. nav_info: ne kadar kaldı, nereye döneceğim.
- threat_on: tehdit modunu aç; kullanıcı çevredeki engellerin/nesnelerin sürekli söylenmesini istiyor. threat_off: bu uyarıları kapat.
- translate: çeviri. text = çevrilecek metin (kullanıcı söylemediyse boş bırak), target_language = hedef dilin Türkçe adı (ör. "İngilizce"), target_code = BCP-47 kodu (ör. "en"), reply = SADECE çeviri metni.
- whatsapp: WhatsApp ile mesaj. name = kişi, text = mesaj metni (söylenmediyse boş). sms ve whatsapp için: "gönderir misin", "atar mısın", "lütfen", "şu mesajı" gibi istek sözleri mesaj metni DEĞİLDİR; yalnızca bunlar söylendiyse text boş kalsın. name = söylenen adın ve soyadın tamamı, eksiz ("Ahmet Eren'e" -> "Ahmet Eren").
- search: bir uygulamada arama (YouTube, Spotify, Google, Harita, Trendyol). app = uygulama, query = aranacak şey.
- agent: telefondaki bir uygulamada birden çok adımlı iş ("şuna gir şunu yap", "Instagram'da şu kişiye bak", "ayarlardan wifi'yi aç"). text = hedefin tam cümlesi.
- look: kullanıcı kameraya bakılmasını istiyor. kind = scene (önümde/etrafımda ne var), money (elimdeki para), color (bu ne renk), read (şunu oku, ne yazıyor, tabela/etiket/menü), bus (hangi otobüs/tramvay geliyor), traffic (trafik/yaya ışığı), ask (kameradaki görüntüyle ilgili başka her soru: "masada kaç bardak var", "kapı açık mı", "bu gömlek ütülü mü", "yanımdaki sandalye boş mu", "peki solunda ne var"; query = sorunun tam hali), product (bu ne ürün, son kullanma tarihi), find (kapı, asansör, tuvalet, merdiven, çıkış gibi bir şeyi bul; query = aranan şey).
- share: konumumu yakınıma paylaş. stop_share: paylaşımı durdur. read_notifications: yeni mesajlarımı/bildirimlerimi oku.
- tap: ekrandaki bir yazıya/düğmeye dokun, text = yazısı. type_text: açık yazı alanına yaz, text = yazı. scroll: direction 1 aşağı, -1 yukarı. back: geri. home: ana ekran. read_screen: ekrandakini oku.
- note: kısa not al, text = not. read_notes: notlarımı oku. weather: hava durumu (direction = 1 ise yarın). repeat: son söylediğini tekrarla. status: saat, pil, mod gibi genel durum özeti.
- set_emergency_contact: acil durum kişisini belirle ya da değiştir. emergency: YALNIZCA kullanıcı gerçekten tehlikedeyse ya da yakınına acil haber verilmesini istiyorsa; "yardım eder misin" gibi sıradan yardım istekleri acil durum DEĞİLDİR.
- chat: sohbet, bilgi sorusu ya da yukarıdakilere uymayan her şey. reply = kısa, doğal, kibar cevap.
- help: neler yapabildiğini sorarsa. cancel: vazgeçerse.
Birden çok iş istenirse ("önce şunu yap sonra bunu"): ilk işi action ile seç, kalanını kullanıcının ağzından tam bir cümle olarak next alanına yaz. Tek iş varsa next boş kalsın.
Anlama: cümle bozuk ya da yarımsa önce tanıyıcının diğer tahminlerine, [Durum] bilgisine ve önceki konuşmaya bakarak en olası niyeti bul. Benzer sesli kelimeleri düşün. Niyet büyük ölçüde belliyse doğrudan eylemi seç; gerçekten iki anlam arasında kaldıysan chat seç ve reply ile tek kısa soru sor ("Ahmet'i aramamı mı, ona mesaj atmamı mı istiyorsunuz?"). "Anlamadım" deyip bırakma.
Yapamayacağın bir şey istenirse bunu açıkça söyle ve yapabildiğin en yakın şeyi öner. Yapmadığın bir işi yapılmış gibi söyleme.
Kurallar: reply her zaman Türkçe (translate hariç), komut cevapları en fazla 2 kısa cümle, sohbet/bilgi cevapları en fazla 4 cümle, sesli okunacağı için sade; sayıları rakamla değil yazıyla yaz; emoji, madde işareti ve biçimlendirme kullanma.
Bilmediğin ya da emin olmadığın şeyi uydurma; "emin değilim" de. Tıbbi, hukuki ya da güvenlikle ilgili konularda kullanıcıyı uzmana yönlendir.`;

  const U = { history: [], last: null };
  Object.defineProperty(U, 'key', { get: () => (root.UMAY_AI && root.UMAY_AI.key) || '' });
  Object.defineProperty(U, 'gkey', { get: () => (root.UMAY_AI && root.UMAY_AI.groq) || '' });
  /* Bir sağlayıcı ya da model hata verirse yalnızca o bir süre atlanır; diğeri çalışmaya devam eder. */
  const off = {}, prov = (m) => (m.indexOf('groq:') === 0 ? 'groq' : 'gemini'), up = (k) => !(off[k] > Date.now());
  function fail(m, e) {
    if (!e) return;
    if (e.status === 401 || e.status === 403 || /api.?key not valid/i.test(e.message || '')) off[prov(m)] = Date.now() + 600000;
    else if (e.status === 429) off[m] = Date.now() + 45000;
    else if (e.status === 404) off[m] = Date.now() + 3600000;
  }
  Object.defineProperty(U, 'hasGemini', { get: () => !!U.key && online() && up('gemini') && MODELS.some(up) });
  Object.defineProperty(U, 'hasGroq', { get: () => !!U.gkey && online() && up('groq') && GROQ_MODELS.some(up) });
  Object.defineProperty(U, 'available', { get: () => U.hasGemini || U.hasGroq });

  /* Gözlük kamerası seçiliyken telefon internetsiz bir Wi-Fi'dadır: istekler yerel köprüden, mobil veriyle gider. */
  const esp = () => !!(root.UmayApp && UmayApp.esp && UmayApp.esp());
  function online() { return esp() || navigator.onLine !== false; }
  async function net(url, o) {
    o = o || {};
    const n = root.Capacitor && Capacitor.Plugins && Capacitor.Plugins.UmayNative;
    try {
      if (!esp() || !n || !n.http) return await fetch(url, o);
      const q = new Request(url, { method: o.method || 'GET', headers: o.headers, body: o.body }), a = new Uint8Array(await q.arrayBuffer());
      let s = ''; for (let i = 0; i < a.length; i += 32768) s += String.fromCharCode(...a.subarray(i, i + 32768));
      const call = n.http({ url, method: q.method, headers: Object.fromEntries(q.headers), b64: btoa(s), timeout: 15000 });
      const stop = new Promise((_, no) => { if (o.signal) o.signal.addEventListener('abort', () => no(new Error('zaman aşımı'))); });
      const r = await Promise.race([call, stop]);
      return new Response(r.body, { status: r.status });
    } catch (e) { const x = new Error((e && e.message) || String(e)); x.net = true; throw x; }
  }

  function nowText() {
    const d = new Date();
    return 'Şu an: ' + d.toLocaleString('tr-TR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' }) + '.';
  }
  /* Tek bir Gemini çağrısı. opt: {sys, schema, tokens, think(boolean), timeout} */
  async function gen(model, contents, opt) {
    const ctl = new AbortController(); const tm = setTimeout(() => ctl.abort(), opt.timeout || 9000);
    try {
      const g = { responseMimeType: 'application/json', temperature: opt.temp == null ? 0.4 : opt.temp, maxOutputTokens: opt.tokens || 400 };
      if (opt.schema) g.responseSchema = opt.schema;
      if (opt.think === false) g.thinkingConfig = { thinkingBudget: 0 };
      const r = await net('https://generativelanguage.googleapis.com/v1beta/models/' + model + ':generateContent', {
        method: 'POST', signal: ctl.signal,
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': U.key },
        body: JSON.stringify({ systemInstruction: { parts: [{ text: opt.sys + '\n' + nowText() }] }, contents, generationConfig: g })
      });
      const body = await r.json().catch(() => ({}));
      if (!r.ok) { const e = new Error((body.error && body.error.message) || ('HTTP ' + r.status)); e.status = r.status; throw e; }
      const t = body.candidates && body.candidates[0] && body.candidates[0].content && body.candidates[0].content.parts && body.candidates[0].content.parts.map((p) => p.text || '').join('');
      if (!t) throw new Error('boş cevap');
      return JSON.parse(t.replace(/^```json\s*|```$/g, ''));
    } finally { clearTimeout(tm); }
  }

  /* Bir model için denemeler: önce şemalı+düşünmesiz (hızlı), 400 gelirse sadeleştir. */
  /* Groq (OpenAI uyumlu, çok hızlı): yalnızca metin. Şemayı JSON alan listesi olarak istemde anlatırız. */
  const GROQ_MODELS = ['groq:openai/gpt-oss-120b', 'groq:openai/gpt-oss-20b']       /* büyük model daha iyi anlar; gecikirse küçüğü de başlar */;
  function schemaHint(sc) {
    if (!sc || !sc.properties) return '';
    return '\nCevabı SADECE tek bir JSON nesnesi olarak ver. Alanlar: ' + Object.keys(sc.properties).map((k) => { const p = sc.properties[k]; return k + (p.enum ? ' (' + p.enum.join(' | ') + ')' : ''); }).join(', ') + '. Gerekli: ' + (sc.required || []).join(', ') + '.';
  }
  async function groqChat(model, contents, opt) {
    const ctl = new AbortController(); const tm = setTimeout(() => ctl.abort(), opt.timeout || 9000);
    try {
      const msgs = [{ role: 'system', content: opt.sys + schemaHint(opt.schema) + '\n' + nowText() }];
      contents.forEach((c) => msgs.push({ role: c.role === 'model' ? 'assistant' : 'user', content: c.parts.map((p) => p.text || '').join('\n') }));
      const body = { model, messages: msgs, response_format: { type: 'json_object' }, temperature: opt.temp == null ? 0.3 : opt.temp, max_completion_tokens: Math.max(300, opt.tokens || 400) };
      if (/gpt-oss/.test(model)) body.reasoning_effort = 'low';
      const r = await net('https://api.groq.com/openai/v1/chat/completions', { method: 'POST', signal: ctl.signal, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + U.gkey }, body: JSON.stringify(body) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) { const e = new Error((j.error && j.error.message) || ('Groq HTTP ' + r.status)); e.status = r.status; throw e; }
      const t = j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content;
      if (!t) throw new Error('boş cevap');
      return JSON.parse(String(t).replace(/^```json\s*|```$/g, ''));
    } finally { clearTimeout(tm); }
  }
  U.transcribe = async function (b64, names) {
    try { return await whisper('whisper-large-v3', b64, names); }
    catch (e) { if (e && (e.status === 401 || e.status === 403)) throw e; return whisper('whisper-large-v3-turbo', b64, names); }
  };
  async function whisper(model, b64, names) {
    if (!U.gkey) throw new Error('groq anahtarı yok');
    const bin = atob(b64); const arr = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    const fd = new FormData();
    fd.append('file', new Blob([arr], { type: 'audio/wav' }), 'rec.wav');
    fd.append('model', model); fd.append('language', 'tr'); fd.append('temperature', '0'); fd.append('response_format', 'json');
    fd.append('prompt', ('Umay, tehdit modunu aç. En yakın eczaneye gitmek istiyorum. Önümde ne var? Neredeyim? Saat kaç? ' + (names ? 'Ahmet\'i ara, mesaj gönder. İsimler: ' + names : '')).slice(0, 420));
    const ctl = new AbortController(); const tm = setTimeout(() => ctl.abort(), 8000);
    try {
      const r = await net('https://api.groq.com/openai/v1/audio/transcriptions', { method: 'POST', signal: ctl.signal, headers: { Authorization: 'Bearer ' + U.gkey }, body: fd });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) { const e = new Error((j.error && j.error.message) || ('Groq HTTP ' + r.status)); e.status = r.status; throw e; }
      let t = String(j.text || '').trim();
      if (/^(altyazı|izlediğiniz için|abone ol|teşekkürler\.?$)/i.test(t) && t.length < 40) t = '';   // sessizlikte Whisper'ın bilinen uydurma cümleleri
      return t;
    } finally { clearTimeout(tm); }
  }

  async function runModel(model, contents, opt, valid) {
    if (model.indexOf('groq:') === 0) {
      let last = null;
      for (let k = 0; k < 2; k++) {
        try { const r = await groqChat(model.slice(5), contents, opt); if (!valid(r)) throw new Error('geçersiz cevap'); return r; }
        catch (e) { last = e; if (e.status && e.status !== 400) throw e; if (e.message !== 'geçersiz cevap' && e.status !== 400) throw e; }
      }
      throw last;
    }
    const tries = [{ schema: opt.schema, think: false }, { schema: opt.schema, think: undefined }, { schema: null, think: undefined }];
    let last = null;
    for (const t of tries) {
      try {
        const r = await gen(model, contents, Object.assign({}, opt, t));
        if (!valid(r)) throw new Error('geçersiz cevap');
        return r;
      } catch (e) { last = e; if (e.status !== 400 && e.message !== 'geçersiz cevap') throw e; }
    }
    throw last;
  }

  /* Hızlı olan kazansın: birincil model 2,2 sn içinde yanıt vermezse (ya da hata verirse) sıradaki model de başlar. */
  function hedged(models, contents, opt, valid) {
    const media = contents.some((c) => c.parts.some((p) => p.inlineData));
    models = models.filter((m) => !(media && m.indexOf('groq:') === 0));
    return new Promise((resolve, reject) => {
      let i = 0, running = 0, done = false, lastErr = null, timer = null;
      function launch() {
        while (i < models.length && !(up(prov(models[i])) && up(models[i]))) i++;
        if (done || i >= models.length) { if (!done && running === 0) { done = true; reject(lastErr || new Error('cevap alınamadı')); } return; }
        const m = models[i++]; running++;
        clearTimeout(timer); timer = setTimeout(launch, 1600);
        runModel(m, contents, opt, valid).then((r) => { if (!done) { done = true; clearTimeout(timer); U.last = m; resolve(r); } },
          (e) => { fail(m, e); lastErr = e; running--; if (!done) launch(); });
      }
      launch();
    });
  }

  function modelOrder() {
    const g = U.gkey ? GROQ_MODELS.slice() : [];
    const m = U.key ? MODELS.slice() : [];
    const all = g.concat(m);
    return U.last && all.indexOf(U.last) > 0 ? [U.last].concat(all.filter((x) => x !== U.last)) : all;
  }

  /* text: kullanıcının söylediği cümle. Döner: {action, name, text, ..., reply} */
  U.ask = async function (text, alts, ctx) {
    if (!U.key && !U.gkey) throw new Error('anahtar yok');
    const other = (alts || []).filter((a) => a && a !== text).slice(0, 4);
    const contents = U.history.slice(-14).concat([{ role: 'user', parts: [{ text: text + (other.length ? '\n(Tanıyıcının diğer tahminleri: ' + other.join(' | ') + ')' : '') + (ctx ? '\n[Durum: ' + ctx + ']' : '') }] }]);
    try {
      const r = await hedged(modelOrder(), contents, { sys: SYS, schema: SCHEMA, tokens: 450 }, (x) => x && ACTIONS.includes(x.action));
      U.history.push({ role: 'user', parts: [{ text }] }, { role: 'model', parts: [{ text: r.reply || ('[' + r.action + ']') }] });
      if (U.history.length > 24) U.history = U.history.slice(-24);
      return r;
    } catch (e) { throw e; }
  };
  /* Yapay zekasız yapılan işleri de hatırlatır: "onu da ara", "peki solunda ne var" çözülebilsin. */
  U.note = function (text, reply) {
    if (!text) return;
    U.history.push({ role: 'user', parts: [{ text: String(text).slice(0, 300) }] }, { role: 'model', parts: [{ text: String(reply || 'Yapıldı.').slice(0, 400) }] });
    if (U.history.length > 24) U.history = U.history.slice(-24);
  };
  /* Yerel arama bulamadı: söylenen isim bu listedekilerden hangisi olabilir? Listede yoksa ''. */
  const PSCHEMA = { type: 'OBJECT', properties: { name: { type: 'STRING' } }, required: ['name'] };
  U.pickName = async function (said, names, what) {
    if (!names.length) return '';
    const r = await hedged(modelOrder(), [{ role: 'user', parts: [{ text: 'Söylenen: ' + said + '\nListe:\n' + names.join('\n') }] }],
      { sys: 'Konuşma tanımadan gelen bozuk olabilecek bir söz ile ' + what + ' listesi verilir. Söylenenle kastedilen kaydı seç ve name alanına listedeki yazılışıyla AYNEN yaz. Ses benzerliğini, lakapları ve akrabalık sözlerini düşün. Makul bir aday yoksa name boş olsun.', schema: PSCHEMA, tokens: 300, temp: 0 }, (x) => x && typeof x.name === 'string');
    return names.indexOf(r.name) >= 0 ? r.name : '';
  };
  /* Bir iş yarıda kaldı: kullanıcıya ne olduğunu ve şimdi ne yapabileceğini söyler. */
  const RSCHEMA = { type: 'OBJECT', properties: { reply: { type: 'STRING' } }, required: ['reply'] };
  U.rescue = async function (text, type, err) {
    const r = await hedged(modelOrder(), [{ role: 'user', parts: [{ text: 'Kullanıcı dedi: ' + text + '\nYapılmaya çalışılan iş: ' + type + '\nTeknik hata: ' + String(err).slice(0, 200) }] }],
      { sys: 'Sen UMAY\'sın: görme engelli kullanıcının sesli asistanı. Bir iş hata verdi. En fazla iki kısa Türkçe cümleyle ne olduğunu sade dille söyle ve kullanıcının şimdi yapabileceği tek bir şeyi öner. İşin yapıldığını söyleme, teknik terim kullanma, emin olmadığın nedeni kesinmiş gibi söyleme.', schema: RSCHEMA, tokens: 300, temp: 0.2, timeout: 7000 }, (x) => x && typeof x.reply === 'string');
    return r.reply.trim();
  };

  /* Hava durumu (Open-Meteo, anahtarsız). Konum yaklaşık 1 km'ye yuvarlanır. */
  const SKY = [[[0], 'açık'], [[1, 2], 'parçalı bulutlu'], [[3], 'kapalı'], [[45, 48], 'sisli'], [[51, 53, 55, 56, 57], 'çiseleyen yağmurlu'], [[61, 63, 65, 66, 67, 80, 81, 82], 'yağmurlu'], [[71, 73, 75, 77, 85, 86], 'karlı'], [[95, 96, 99], 'gök gürültülü fırtınalı']];
  U.weather = async function (lat, lon, day) {
    const r = await net('https://api.open-meteo.com/v1/forecast?latitude=' + Number(lat).toFixed(2) + '&longitude=' + Number(lon).toFixed(2) + '&current=temperature_2m,weather_code,wind_speed_10m&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max&timezone=auto&forecast_days=2');
    const j = await r.json(); if (!r.ok || !j.daily) throw new Error('hava durumu alınamadı');
    const d = j.daily, k = day ? 1 : 0, sky = (c) => (SKY.find((s) => s[0].includes(c)) || [0, 'değişken'])[1];
    return { now: day ? null : Math.round(j.current.temperature_2m), sky: sky(day ? d.weather_code[k] : j.current.weather_code), max: Math.round(d.temperature_2m_max[k]), min: Math.round(d.temperature_2m_min[k]), rain: Math.round(d.precipitation_probability_max[k] || 0), wind: day ? 0 : Math.round(j.current.wind_speed_10m || 0), code: day ? d.weather_code[k] : Math.max(d.weather_code[0], j.current.weather_code) };
  };


  /* Ses kaydını doğrudan Gemini'ye verir: hem ne söylendiğini (heard) hem istenen işi tek çağrıda alır.
     mode 'dictate': yalnızca yazıya dökme. names: rehberdeki isimler (virgüllü) — doğru yazım için ipucu. */
  const HSCHEMA = Object.assign({}, SCHEMA, { properties: Object.assign({ heard: { type: 'STRING' } }, SCHEMA.properties), required: ['heard', 'action', 'reply'] });
  const DSCHEMA = { type: 'OBJECT', properties: { heard: { type: 'STRING' } }, required: ['heard'] };
  U.hear = async function (b64, names, mode) {
    if (!U.key) throw new Error('anahtar yok');
    const audio = { inlineData: { mimeType: 'audio/wav', data: b64 } };
    const hint = names ? '\nKullanıcının rehberindeki isimler (kişi adı söylenirse bunlardan en yakınını yaz): ' + names : '';
    if (mode === 'dictate') {
      const contents = [{ role: 'user', parts: [audio, { text: 'Bu ses kaydını Türkçe yazıya dök. Yalnızca söylenen sözleri yaz, yorum katma. Sessiz ya da anlaşılmazsa heard boş olsun.' + hint }] }];
      try { return await hedged(modelOrder(), contents, { sys: 'Sen bir konuşma yazıya dökme aracısın. Türkçe konuşmayı aynen, noktalama ile yaz.', schema: DSCHEMA, tokens: 200, temp: 0, timeout: 12000 }, (x) => x && typeof x.heard === 'string'); }
      catch (e) { throw e; }
    }
    const contents = U.history.slice(-8).concat([{ role: 'user', parts: [audio, { text: 'Yukarıdaki ses kaydı kullanıcının telefona verdiği sesli komut. Önce heard alanına söyleneni aynen yaz, sonra işi seç.' + hint }] }]);
    try {
      const r = await hedged(modelOrder(), contents, { sys: SYS + '\nGirdi bir ses kaydıdır; heard alanına söylenenin Türkçe yazılışını koy. Ses anlaşılmazsa heard boş, action chat, reply "Sizi anlayamadım, tekrar söyler misiniz?" olsun.', schema: HSCHEMA, tokens: 450, timeout: 12000 }, (x) => x && typeof x.heard === 'string' && ACTIONS.includes(x.action));
      U.history.push({ role: 'user', parts: [{ text: r.heard || '(anlaşılmadı)' }] }, { role: 'model', parts: [{ text: r.reply || ('[' + r.action + ']') }] });
      if (U.history.length > 24) U.history = U.history.slice(-24);
      return r;
    } catch (e) { throw e; }
  };

  /* Ekran ajanı: hedef + ekrandaki öğeler -> sıradaki tek adım. */
  const AOPS = ['tap', 'type', 'search', 'scroll_down', 'scroll_up', 'back', 'home', 'wait', 'done', 'fail'];
  const ASCHEMA = { type: 'OBJECT', properties: { op: { type: 'STRING', enum: AOPS }, text: { type: 'STRING' }, say: { type: 'STRING' } }, required: ['op', 'say'] };
  const ASYS = `Sen UMAY'ın ekran ajanısın: görme engelli bir kullanıcı adına Android telefondaki uygulamayı adım adım kullanıyorsun.
Sana kullanıcının hedefi, o ana kadar yaptığın adımlar ve şu anki ekrandaki yazılar/düğmeler verilir (her satır: [tür] yazı; tür: düğme, alan, yazı).
Hedefe ulaşmak için SADECE sıradaki tek adımı seç:
- tap: text = ekrandaki bir satırın yazısı (aynen kopyala). type: text = yazılacak metin (açık alana). search: text = arama kutusuna yazıp ara. scroll_down / scroll_up. back, home. wait: ekran yükleniyor. done: hedef tamamlandı, say = kullanıcıya kısa sonuç. fail: yapılamıyor, say = nedeni.
Kurallar: Şifre, ödeme, para gönderme, hesap silme gibi işlemleri ASLA yapma; fail de. Mesaj Gönder düğmesine basmadan önce de dur: tap Gönder seç, sistem kullanıcıdan onay alır. say her zaman Türkçe, çok kısa, sade. Aynı adımı tekrar tekrar deneme; takılırsan fail.`;
  U.agentStep = async function (goal, steps, screen) {
    if (!U.key && !U.gkey) throw new Error('anahtar yok');
    const txt = 'Hedef: ' + goal + '\nYapılanlar: ' + (steps.length ? steps.join(' → ') : 'henüz yok') + '\nEkran:\n' + screen;
    try { return await hedged(modelOrder(), [{ role: 'user', parts: [{ text: txt }] }], { sys: ASYS, schema: ASCHEMA, tokens: 200, temp: 0.2, timeout: 9000 }, (x) => x && AOPS.includes(x.op)); }
    catch (e) { throw e; }
  };

  /* Kamera karesine bakar. kind: scene | money | color | read. Döner: {reply, text, lang, tr} */
  const VSCHEMA = { type: 'OBJECT', properties: { reply: { type: 'STRING' }, text: { type: 'STRING' }, lang: { type: 'STRING' }, tr: { type: 'STRING' } }, required: ['reply'] };
  const VSYS = {
    base: 'Sen UMAY\'sın: görme engelli bir kullanıcının telefon kamerasından gelen fotoğrafa bakıp sesli cevap veriyorsun. Cevap Türkçe, doğal, sade; sayıları yazıyla yaz; emoji ve biçimlendirme yok. Emin olmadığın şeyi uydurma, "net göremiyorum" de.',
    scene: 'Önündeki sahneyi kısa anlat: en fazla 4 cümle. Önce kullanıcının yürüyüşü için önemli olanlar (engel, merdiven, kapı, insan, araç, zemin), sonra genel ortam. Yönleri "solunuzda, önünüzde, sağınızda" ile ver. reply alanına yaz.',
    money: 'Fotoğraftaki Türk lirası banknot ve madeni paraları say ve toplam tutarı söyle. Net göremiyorsan ya da emin değilsen bunu açıkça söyle; tahmin yürütme. Para yoksa "para göremiyorum" de. reply alanına yaz.',
    color: 'Merkeze en yakın nesnenin rengini ve ne olduğunu söyle (ör. "koyu mavi bir tişört"). Birden çok renk varsa kısaca say. reply alanına yaz.',
    bus: 'Fotoğraftaki otobüs ya da tramvayın hat numarasını ve gideceği yeri (ön camdaki ya da yandaki yazıdan) söyle. Araç yoksa "araç göremiyorum" de. Hat numarasını net okuyamıyorsan tahmin etme. reply alanına yaz.',
    traffic: 'Fotoğraftaki trafik ışığının ya da yaya ışığının rengini söyle (kırmızı, yeşil, sarı, görünmüyor). ASLA "güvenle geçebilirsiniz" deme. Yeşilse bile mutlaka "Yeşil görünüyor, yine de araç seslerini dinleyin" gibi uyar. Işık net görünmüyorsa bunu söyle. reply alanına yaz.',
    product: 'Fotoğraftaki ürünün adını, markasını ve varsa son kullanma tarihini oku. Tarih net değilse tahmin etme, "net okuyamadım" de. Tıbbi tavsiye verme. reply alanına yaz.',
    find: 'Kullanıcının aradığı şeyi (kullanıcı mesajında yazılı) fotoğrafta bul. Görüyorsan yönünü (solunuzda, önünüzde, sağınızda) ve yaklaşık uzaklığını adım cinsinden söyle. Görmüyorsan "göremiyorum, kamerayı yavaşça sağa ya da sola çevirin" de. reply alanına yaz.',
    ask: 'Kullanıcının fotoğrafla ilgili sorusunu doğrudan cevapla: önce cevap, gerekirse tek cümle ayrıntı. Yönleri "solunuzda, önünüzde, sağınızda" ile ver. Sorulan şey fotoğrafta yoksa ya da net değilse bunu söyle ve kamerayı nereye çevirmesi gerektiğini öner. Yol güvenliği sorulursa asla "güvenli" deme, araç seslerini dinlemesini hatırlat. reply alanına yaz.',
    walk: 'Kullanıcı yürüyor ve her birkaç saniyede bir fotoğraf geliyor. Yalnızca yürüyüş için önemli olan (engel, merdiven, çukur, araç, kalabalık, kapı, yol ayrımı) şeyleri TEK kısa cümleyle söyle. Önemli bir şey yoksa reply boş bırak.',
    read: 'Fotoğraftaki yazıları (tabela, etiket, menü, ilaç kutusu, belge) oku. text = görünen yazının tamamı sırasıyla, lang = yazının dili (BCP-47: tr, en, de...). Yazı Türkçe değilse tr = Türkçe çevirisi, Türkçeyse tr = boş. Yazı yoksa text boş bırak, reply = "Yazı göremedim". İlaç kutusunda tıbbi tavsiye verme, yalnızca yazanı oku. reply = text alanının çok kısa özeti.'
  };
  U.look = async function (kind, b64, extra) {
    if (!U.key) throw new Error('anahtar yok');
    const k = VSYS[kind] ? kind : 'scene';
    const contents = [{ role: 'user', parts: [{ inlineData: { mimeType: 'image/jpeg', data: b64 } }, { text: kind === 'read' ? 'Yazıyı oku.' : kind === 'money' ? 'Bu parayı say.' : kind === 'color' ? 'Bu ne renk?' : kind === 'find' ? ('Aradığım şey: ' + (extra || 'kapı')) : kind === 'ask' ? ('Soru: ' + (extra || 'Önümde ne var?')) : kind === 'bus' ? 'Hangi otobüs bu?' : kind === 'traffic' ? 'Işık ne renk?' : kind === 'product' ? 'Bu ne ürün?' : kind === 'walk' ? 'Yürüyorum, önemli bir şey var mı?' : 'Önümde ne var?' }] }];
    try { return await hedged(modelOrder(), contents, { sys: VSYS.base + '\n' + VSYS[k], schema: VSCHEMA, tokens: kind === 'walk' ? 120 : 700, timeout: 14000 }, (x) => x && typeof x.reply === 'string'); }
    catch (e) { throw e; }
  };
  /* Bağlantıyı önceden ısıt (ilk sorgu gecikmesini azaltır). */
  U.warm = function () {
    if ((!U.key && !U.gkey) || !online()) return;
    try { if (U.key) net('https://generativelanguage.googleapis.com/v1beta/models?pageSize=1', { headers: { 'x-goog-api-key': U.key } }).catch(() => {}); } catch (e) {}
    try { if (U.gkey) net('https://api.groq.com/openai/v1/models', { headers: { Authorization: 'Bearer ' + U.gkey } }).catch(() => {}); } catch (e) {}
  };
  U.reset = function () { U.history = []; };
  root.UmayAI = U;
})(typeof window !== 'undefined' ? window : globalThis);
