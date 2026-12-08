/* UMAY yapay zeka beyni: söylenen cümleyi Gemini'ye gönderir, hangi işin istendiğini ve kısa cevabı JSON olarak alır.
   Anahtar APK derlenirken GitHub gizli değişkeninden ai-config.js içine yazılır (depoda yoktur).
   Anahtar yoksa ya da internet yoksa available=false olur; voice-cmd.js yerel çözümleyiciye düşer. */
(function (root) {
  'use strict';
  const MODELS = ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-3.8-flash'];
  const ACTIONS = ['call', 'sms', 'alarm', 'open_app', 'volume', 'time', 'date', 'battery', 'navigate', 'translate', 'whatsapp', 'search', 'tap', 'type_text', 'scroll', 'back', 'home', 'read_screen', 'chat', 'help', 'cancel'];
  const SCHEMA = {
    type: 'OBJECT',
    properties: {
      action: { type: 'STRING', enum: ACTIONS },
      name: { type: 'STRING' }, text: { type: 'STRING' },
      hour: { type: 'INTEGER' }, minute: { type: 'INTEGER' }, minutes_from_now: { type: 'INTEGER' },
      app: { type: 'STRING' }, query: { type: 'STRING' }, direction: { type: 'INTEGER' }, destination: { type: 'STRING' },
      target_language: { type: 'STRING' }, target_code: { type: 'STRING' },
      reply: { type: 'STRING' }
    },
    required: ['action', 'reply']
  };
  const SYS = `Sen UMAY'sın: görme engelli kullanıcılar için yön bulma gözlüğünün sesli asistanı. Kullanıcı telefonunu sesle yönetiyor.
Kullanıcının söylediği cümle konuşma tanıma çıktısıdır; yazım hataları ve yanlış duyulmuş kelimeler olabilir, niyeti anlamaya çalış.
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
- tap: ekrandaki bir yazıya/düğmeye dokun, text = yazısı. type_text: açık yazı alanına yaz, text = yazı. scroll: direction 1 aşağı, -1 yukarı. back: geri. home: ana ekran. read_screen: ekrandakini oku.
- chat: sohbet, bilgi sorusu ya da yukarıdakilere uymayan her şey. reply = kısa, doğal, kibar cevap.
- help: neler yapabildiğini sorarsa. cancel: vazgeçerse.
Kurallar: reply her zaman Türkçe (translate hariç), en fazla 2 kısa cümle, sesli okunacağı için sade; sayıları rakamla değil yazıyla yaz; emoji, madde işareti ve biçimlendirme kullanma.
Bilmediğin ya da emin olmadığın şeyi uydurma; "emin değilim" de. Tıbbi, hukuki ya da güvenlikle ilgili konularda kullanıcıyı uzmana yönlendir.`;

  const U = { history: [], last: null };
  Object.defineProperty(U, 'key', { get: () => (root.UMAY_AI && root.UMAY_AI.key) || '' });
  Object.defineProperty(U, 'available', { get: () => !!U.key && navigator.onLine !== false && !(U.disabledUntil && Date.now() < U.disabledUntil) });

  function nowText() {
    const d = new Date();
    return 'Şu an: ' + d.toLocaleString('tr-TR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' }) + '.';
  }
  async function call(model, contents, useSchema) {
    const ctl = new AbortController(); const tm = setTimeout(() => ctl.abort(), 8000);
    try {
      const gen = { responseMimeType: 'application/json', temperature: 0.3, maxOutputTokens: 500 };
      if (useSchema) gen.responseSchema = SCHEMA;
      const r = await fetch('https://generativelanguage.googleapis.com/v1beta/models/' + model + ':generateContent', {
        method: 'POST', signal: ctl.signal,
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': U.key },
        body: JSON.stringify({ systemInstruction: { parts: [{ text: SYS + '\n' + nowText() }] }, contents, generationConfig: gen })
      });
      const body = await r.json().catch(() => ({}));
      if (!r.ok) { const e = new Error((body.error && body.error.message) || ('HTTP ' + r.status)); e.status = r.status; throw e; }
      const t = body.candidates && body.candidates[0] && body.candidates[0].content && body.candidates[0].content.parts && body.candidates[0].content.parts.map((p) => p.text || '').join('');
      if (!t) throw new Error('boş cevap');
      return JSON.parse(t.replace(/^```json\s*|```$/g, ''));
    } finally { clearTimeout(tm); }
  }

  /* text: kullanıcının söylediği cümle. Döner: {action, name, text, ..., reply} */
  U.ask = async function (text) {
    if (!U.key) throw new Error('anahtar yok');
    const contents = U.history.slice(-8).concat([{ role: 'user', parts: [{ text }] }]);
    const order = U.last ? [U.last].concat(MODELS.filter((m) => m !== U.last)) : MODELS;
    let lastErr = null;
    for (const m of order) {
      for (const schema of [true, false]) {
        try {
          const r = await call(m, contents, schema);
          if (!r || !ACTIONS.includes(r.action)) throw new Error('geçersiz cevap');
          U.last = m;
          U.history.push({ role: 'user', parts: [{ text }] }, { role: 'model', parts: [{ text: r.reply || '' }] });
          if (U.history.length > 16) U.history = U.history.slice(-16);
          return r;
        } catch (e) {
          lastErr = e;
          if (e.status === 429) { U.disabledUntil = Date.now() + 60000; throw e; }   // kota doldu: bir dakika yerel çözümleyici
          if (e.status === 401 || e.status === 403) { U.disabledUntil = Date.now() + 600000; throw e; }
          if (e.status === 404) break;                   // model adı yok: sıradaki modele geç
          if (e.name === 'AbortError') throw e;
          if (!(e.status === 400 && schema)) { if (e.status !== 400) break; }
        }
      }
    }
    throw lastErr || new Error('cevap alınamadı');
  };
  U.reset = function () { U.history = []; };
  root.UmayAI = U;
})(typeof window !== 'undefined' ? window : globalThis);
