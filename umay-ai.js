/* UMAY yapay zeka beyni: söylenen cümleyi Gemini'ye gönderir, hangi işin istendiğini ve kısa cevabı JSON olarak alır.
   Anahtar APK derlenirken GitHub gizli değişkeninden ai-config.js içine yazılır (depoda yoktur).
   Anahtar yoksa ya da internet yoksa available=false olur; voice-cmd.js yerel çözümleyiciye düşer. */
(function (root) {
  'use strict';
  const MODELS = ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-3.6-flash', 'gemini-3.8-flash', 'gemini-2.5-flash-lite'];
  const ACTIONS = ['call', 'sms', 'alarm', 'open_app', 'volume', 'time', 'date', 'battery', 'navigate', 'translate', 'whatsapp', 'search', 'tap', 'type_text', 'scroll', 'back', 'home', 'read_screen', 'agent', 'look', 'chat', 'help', 'cancel'];
  const SCHEMA = {
    type: 'OBJECT',
    properties: {
      action: { type: 'STRING', enum: ACTIONS },
      name: { type: 'STRING' }, text: { type: 'STRING' },
      hour: { type: 'INTEGER' }, minute: { type: 'INTEGER' }, minutes_from_now: { type: 'INTEGER' },
      kind: { type: 'STRING' }, app: { type: 'STRING' }, query: { type: 'STRING' }, direction: { type: 'INTEGER' }, destination: { type: 'STRING' },
      target_language: { type: 'STRING' }, target_code: { type: 'STRING' },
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
- navigate: yol tarifi/navigasyon. destination = gidilecek yer.
- translate: çeviri. text = çevrilecek metin (kullanıcı söylemediyse boş bırak), target_language = hedef dilin Türkçe adı (ör. "İngilizce"), target_code = BCP-47 kodu (ör. "en"), reply = SADECE çeviri metni.
- whatsapp: WhatsApp ile mesaj. name = kişi, text = mesaj metni (söylenmediyse boş).
- search: bir uygulamada arama (YouTube, Spotify, Google, Harita, Trendyol). app = uygulama, query = aranacak şey.
- agent: telefondaki bir uygulamada birden çok adımlı iş ("şuna gir şunu yap", "Instagram'da şu kişiye bak", "ayarlardan wifi'yi aç"). text = hedefin tam cümlesi.
- look: kullanıcı kameraya bakılmasını istiyor. kind = scene (önümde/etrafımda ne var), money (elimdeki para), color (bu ne renk), read (şunu oku, ne yazıyor, tabela/etiket/menü).
- tap: ekrandaki bir yazıya/düğmeye dokun, text = yazısı. type_text: açık yazı alanına yaz, text = yazı. scroll: direction 1 aşağı, -1 yukarı. back: geri. home: ana ekran. read_screen: ekrandakini oku.
- chat: sohbet, bilgi sorusu ya da yukarıdakilere uymayan her şey. reply = kısa, doğal, kibar cevap.
- help: neler yapabildiğini sorarsa. cancel: vazgeçerse.
Kurallar: reply her zaman Türkçe (translate hariç), komut cevapları en fazla 2 kısa cümle, sohbet/bilgi cevapları en fazla 4 cümle, sesli okunacağı için sade; sayıları rakamla değil yazıyla yaz; emoji, madde işareti ve biçimlendirme kullanma.
Bilmediğin ya da emin olmadığın şeyi uydurma; "emin değilim" de. Tıbbi, hukuki ya da güvenlikle ilgili konularda kullanıcıyı uzmana yönlendir.`;

  const U = { history: [], last: null };
  Object.defineProperty(U, 'key', { get: () => (root.UMAY_AI && root.UMAY_AI.key) || '' });
  Object.defineProperty(U, 'available', { get: () => !!U.key && navigator.onLine !== false && !(U.disabledUntil && Date.now() < U.disabledUntil) });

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
      const r = await fetch('https://generativelanguage.googleapis.com/v1beta/models/' + model + ':generateContent', {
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
  async function runModel(model, contents, opt, valid) {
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
    return new Promise((resolve, reject) => {
      let i = 0, running = 0, done = false, lastErr = null, timer = null;
      function fatal(e) { return e && (e.status === 401 || e.status === 403); }
      function launch() {
        if (done || i >= models.length) { if (!done && running === 0) { done = true; reject(lastErr || new Error('cevap alınamadı')); } return; }
        const m = models[i++]; running++;
        clearTimeout(timer); timer = setTimeout(launch, 2200);
        runModel(m, contents, opt, valid).then((r) => { if (!done) { done = true; clearTimeout(timer); U.last = m; resolve(r); } },
          (e) => { lastErr = e; running--; if (done) return; if (fatal(e)) { done = true; clearTimeout(timer); reject(e); return; } launch(); });
      }
      launch();
    });
  }

  function modelOrder() { return U.last ? [U.last].concat(MODELS.filter((m) => m !== U.last)) : MODELS.slice(); }
  function guard(e) {
    if (e && e.status === 429) U.disabledUntil = Date.now() + 45000;
    if (e && (e.status === 401 || e.status === 403)) U.disabledUntil = Date.now() + 600000;
  }

  /* text: kullanıcının söylediği cümle. Döner: {action, name, text, ..., reply} */
  U.ask = async function (text) {
    if (!U.key) throw new Error('anahtar yok');
    const contents = U.history.slice(-14).concat([{ role: 'user', parts: [{ text }] }]);
    try {
      const r = await hedged(modelOrder(), contents, { sys: SYS, schema: SCHEMA, tokens: 450 }, (x) => x && ACTIONS.includes(x.action));
      U.history.push({ role: 'user', parts: [{ text }] }, { role: 'model', parts: [{ text: r.reply || ('[' + r.action + ']') }] });
      if (U.history.length > 24) U.history = U.history.slice(-24);
      return r;
    } catch (e) { guard(e); throw e; }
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
    if (!U.key) throw new Error('anahtar yok');
    const txt = 'Hedef: ' + goal + '\nYapılanlar: ' + (steps.length ? steps.join(' → ') : 'henüz yok') + '\nEkran:\n' + screen;
    try { return await hedged(modelOrder(), [{ role: 'user', parts: [{ text: txt }] }], { sys: ASYS, schema: ASCHEMA, tokens: 200, temp: 0.2, timeout: 9000 }, (x) => x && AOPS.includes(x.op)); }
    catch (e) { guard(e); throw e; }
  };

  /* Kamera karesine bakar. kind: scene | money | color | read. Döner: {reply, text, lang, tr} */
  const VSCHEMA = { type: 'OBJECT', properties: { reply: { type: 'STRING' }, text: { type: 'STRING' }, lang: { type: 'STRING' }, tr: { type: 'STRING' } }, required: ['reply'] };
  const VSYS = {
    base: 'Sen UMAY\'sın: görme engelli bir kullanıcının telefon kamerasından gelen fotoğrafa bakıp sesli cevap veriyorsun. Cevap Türkçe, doğal, sade; sayıları yazıyla yaz; emoji ve biçimlendirme yok. Emin olmadığın şeyi uydurma, "net göremiyorum" de.',
    scene: 'Önündeki sahneyi kısa anlat: en fazla 4 cümle. Önce kullanıcının yürüyüşü için önemli olanlar (engel, merdiven, kapı, insan, araç, zemin), sonra genel ortam. Yönleri "solunuzda, önünüzde, sağınızda" ile ver. reply alanına yaz.',
    money: 'Fotoğraftaki Türk lirası banknot ve madeni paraları say ve toplam tutarı söyle. Net göremiyorsan ya da emin değilsen bunu açıkça söyle; tahmin yürütme. Para yoksa "para göremiyorum" de. reply alanına yaz.',
    color: 'Merkeze en yakın nesnenin rengini ve ne olduğunu söyle (ör. "koyu mavi bir tişört"). Birden çok renk varsa kısaca say. reply alanına yaz.',
    read: 'Fotoğraftaki yazıları (tabela, etiket, menü, ilaç kutusu, belge) oku. text = görünen yazının tamamı sırasıyla, lang = yazının dili (BCP-47: tr, en, de...). Yazı Türkçe değilse tr = Türkçe çevirisi, Türkçeyse tr = boş. Yazı yoksa text boş bırak, reply = "Yazı göremedim". İlaç kutusunda tıbbi tavsiye verme, yalnızca yazanı oku. reply = text alanının çok kısa özeti.'
  };
  U.look = async function (kind, b64) {
    if (!U.key) throw new Error('anahtar yok');
    const k = VSYS[kind] ? kind : 'scene';
    const contents = [{ role: 'user', parts: [{ inlineData: { mimeType: 'image/jpeg', data: b64 } }, { text: kind === 'read' ? 'Yazıyı oku.' : kind === 'money' ? 'Bu parayı say.' : kind === 'color' ? 'Bu ne renk?' : 'Önümde ne var?' }] }];
    try { return await hedged(modelOrder(), contents, { sys: VSYS.base + '\n' + VSYS[k], schema: VSCHEMA, tokens: 700, timeout: 14000 }, (x) => x && typeof x.reply === 'string'); }
    catch (e) { guard(e); throw e; }
  };
  /* Bağlantıyı önceden ısıt (ilk sorgu gecikmesini azaltır). */
  U.warm = function () {
    if (!U.key || navigator.onLine === false) return;
    try { fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=1', { headers: { 'x-goog-api-key': U.key } }).catch(() => {}); } catch (e) {}
  };
  U.reset = function () { U.history = []; };
  root.UmayAI = U;
})(typeof window !== 'undefined' ? window : globalThis);
