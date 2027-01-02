// Çalıştırma: node test/nlu.test.mjs
import { createRequire } from 'node:module';
const U = createRequire(import.meta.url)('../umay-nlu.js');
let bad = 0;
const chk = (s, want) => {
  const u = U.understand(Array.isArray(s) ? s : [s]), c = u.c;
  const ok = Object.entries(want).every(([k, v]) => c[k] === v);
  if (!ok) { bad++; console.log('HATA', JSON.stringify(s), '→', JSON.stringify(c), 'beklenen', JSON.stringify(want)); }
};
const T = (on, ...l) => l.forEach((s) => chk(s, { type: 'threat', on }));
T(true, 'Umay tehdit modunu aç', 'tehdit modunu aç', 'tehdit modu', 'hey Umay tehdit modunu açar mısın', 'tehtit modunu aç', 'tehdit moduna geç', 'engelleri söyle', 'önümdekileri söyle', 'beni uyar',
  'nesneleri algılamaya başla', 'uyarıları aç', 'umay etrafı tara', 'engelleri söylemeye başla', 'tehlike modunu başlat', 'şey tehdit modunu açsana', 'tehdir modunu aç');
T(false, 'tehdit modunu kapat', 'Umay tehdit modunu kapat', 'uyarıları kapat', 'engelleri söyleme', 'sus', 'uyarıları durdur');
const G = (s, name) => chk(s, { type: 'goto', name });
G("Kızılay'a gitmek istiyorum", 'Kızılay'); G('beni eczaneye götür', 'eczane'); G('en yakın eczane nerede', 'eczane'); G('en yakın eczaneye git', 'eczane'); G("Umay beni Ankara Şehir Hastanesi'ne götür", 'Ankara Şehir Hastanesi');
G('Atatürk Bulvarına nasıl giderim', 'Atatürk Bulvarı'); G('eve git', 'ev'); G('durağa gitmek istiyorum', 'durak'); G('yakınlarda market var mı', 'market'); G('Taksim Meydanı için yol tarifi', 'Taksim Meydanı');
G("Migros'a yol tarifi ver", 'Migros'); G('yol tarifi ver', ''); G('navigasyonu aç', ''); G('bir yere gitmek istiyorum', ''); G('eczane nerede', 'eczane'); G('parka gidelim', 'park'); G('hastaneye gitmem lazım', 'hastane'); G('beni okula götürür müsün', 'okul');
G('eczaneye gidicem', 'eczane'); G('beni eve götür', 'ev');
for (const [s, t] of [['navigasyonu kapat', 'navstop'], ['ne kadar kaldı', 'navinfo'], ['kaç metre kaldı', 'navinfo'], ['nereye döneceğim', 'navinfo'], ['pil ne kadar kaldı', 'battery'], ['şarjım kaç', 'battery'], ['saat kaç', 'time'], ['umay saat kaç', 'time'],
  ['önümde ne var', 'look'], ['karşımda ne var', 'look'], ['bunu oku', 'look'], ['neredeyim', 'where'], ['yardım çağır', 'sos'], ['yardım et', 'sos'], ['imdat', 'sos'], ['yardım eder misin', 'help'], ['neler yapabiliyorsun', 'help'], ['kendini tanıt', 'tour'],
  ['sesi aç', 'volume'], ['titreşimi kapat', 'tune'], ['düşme algılamayı kapat', 'tune'], ['uyarıları azalt', 'tune'], ['daha hızlı konuş', 'tune'], ['geri git', 'ui'], ['geri', 'ui'], ['ana ekrana git', 'ui'], ['aşağı git', 'ui'], ['merhaba', 'hello'], ['umay', 'hello'],
  ['nasılsın', 'how'], ['bana bir şaka yap', 'small'], ['beni duyuyor musun', 'small'], ['whatsappı aç', 'open'], ["youtube'da tarkan aç ara", 'search'], ['mesajlarımı oku', 'notifs'], ['burayı ev olarak kaydet', 'saveplace'], ['tuvalet nerede', 'look'], ['kapıyı bul', 'look'],
  ['nerdeyim', 'where'], ['etrafımda ne var', 'look'], ['etrafi anlat', 'look'], ['Türkiye’nin başkenti neresi', 'unknown'], ['bana hayat hakkında bir şey anlat', 'unknown'], ['konumumu paylaş', 'share'], ['alarm kur', 'alarm'], ['iptal', 'cancel'], ['acil durum mesajı gönder', 'sos'],
  ['yürüyüş modunu aç', 'walk'], ['bugün günlerden ne', 'date'], ['neredeyın', 'where'], ['batarye kaç', 'battery']]) chk(s, { type: t });
chk("Ahmet'i ara", { type: 'call', name: 'ahmet' });
for (const q of ['sesi gözlükten ver', 'gözlükten konuş', 'ses artık gözlükten gelsin', 'sesi hoparlörden verir misin', 'gözlük hoparlörünü aç']) chk(q, { type: 'tune', what: 'out', on: true });
for (const q of ['sesi telefondan ver', 'telefondan konuş', 'sesi telefonun hoparlöründen ver', 'gözlük hoparlörünü kapat']) chk(q, { type: 'tune', what: 'out', on: false });
chk('anneme mesaj gönder neredeyim diye merak etme', { type: 'sms', name: 'anneme', text: 'neredeyim diye merak etme' });
chk("Ahmet'e WhatsApp'tan mesaj at eve gidiyorum", { type: 'sms', wa: true, text: 'eve gidiyorum' });
chk(['teyzem odunu aç', 'tehdit modunu aç'], { type: 'threat', on: true });
chk('10 dakika sonra alarm kur', { type: 'alarm', rel: 10 });
// mesaj: [cümle, isim, metin, whatsapp mı]
for (const [q, name, text, wa] of [
  ["Ahmet Eren'e WhatsApp'tan şu mesajı gönderir misin", 'ahmet eren', '', true], ['ahmet erene whatsapptan su mesajı gönderir mısın', 'ahmet erene', '', true], ["Ahmet'e WhatsApp'tan mesaj gönderirmisin", 'ahmet', '', true],
  ["Ahmet Eren'e WhatsApp'tan şu mesajı gönderir misin yarın geliyorum", 'ahmet eren', 'yarın geliyorum', true], ["Umay Ahmet'e mesaj atabilir misin lütfen", 'ahmet', '', false], ["Ahmet'e mesaj atar mısın geç kalacağım", 'ahmet', 'geç kalacağım', false],
  ["Ahmet'e geliyorum diye mesaj at", 'ahmet', 'geliyorum', false], ['anneme geç kalacağım diye mesaj atar mısın', 'anneme', 'geç kalacağım', false], ["Ahmet Eren'e WhatsApp'tan yoldayım yaz", 'ahmet eren', 'yoldayım', true], ["Ahmet'e WhatsApp'tan yazar mısın toplantıdayım", 'ahmet', 'toplantıdayım', true],
  ["Ahmet'e yoldayım yazar mısın", 'ahmet', 'yoldayım', false], ['anneme eve geldim diye yaz', 'anneme', 'eve geldim', false], ["Ahmet'e mesaj göndermeni istiyorum", 'ahmet', '', false], ["Ahmet'e mesaj göndermek istiyorum", 'ahmet', '', false], ["mesaj gönder Ahmet'e geliyorum", 'ahmet', 'geliyorum', false],
  ["Ahmet'e mesaj at beni arar mısın", 'ahmet', 'beni arar mısın', false], ["Ahmet'e mesaj at bir su alır mısın", 'ahmet', 'bir su alır mısın', false], ["Ahmet'e şunu yaz: yarın toplantı var mesajı gönder", 'ahmet', null, false], ['mesaj gönder', '', '', false], ['mesaj gönderir misin', '', '', false], ['WhatsApp mesajı gönder', '', '', true],
  ["Ahmet'e mesaj at de ki yarın gelmiyorum", 'ahmet', 'yarın gelmiyorum', false], ['Ayşe Teyzeye mesaj gönder nasılsın', 'ayse teyzeye', 'nasılsın', false], ["whatsapptan Ahmet Eren'e mesaj at tamam mı", 'ahmet eren', '', true], ["Ahmet'e WhatsApp üzerinden mesaj yolla neredesin", 'ahmet', 'neredesin', true], ["Ahmet'e mesaj at tamam geliyorum", 'ahmet', 'tamam geliyorum', false]
]) chk(q, Object.assign({ type: 'sms', name, wa }, text === null ? {} : { text }));
// kibar istekler yalın emirle aynı
for (const [q, w] of [["Ahmet Eren'i arar mısın", { type: 'call', name: 'ahmet eren' }], ["Ahmet'i WhatsApp'tan ara", { type: 'call', name: 'ahmet' }], ['anneme telefon eder misin', { type: 'unknown' }], ['anneme telefon et', { type: 'call', name: 'anneme' }], ['Ahmeti ararmısın', { type: 'call' }], ['annemi aramanı istiyorum', { type: 'call', name: 'annemi' }],
  ["WhatsApp'ı açar mısın", { type: 'open' }], ['YouTube açarmısın', { type: 'open', name: 'youtube' }], ['sesi açar mısın', { type: 'volume', dir: 1 }], ['sesi kısar mısın', { type: 'volume', dir: -1 }], ['saati söyler misin', { type: 'time' }], ['şunu bana okur musun ne yazıyor', { type: 'look' }], ['beni eczaneye götürür müsün', { type: 'goto', name: 'eczane' }],
  ['beni eczaneye götürebilir misin', { type: 'goto', name: 'eczane' }], ['tehdit modunu açabilir misin', { type: 'threat', on: true }], ['tehdit modunu kapatır mısın', { type: 'threat', on: false }], ['10 dakika sonraya alarm kurar mısın', { type: 'alarm', rel: 10 }], ['mesajlarımı okur musun', { type: 'notifs' }], ['Ahmet mesaj attı mı', {}], ['yardım eder misin', { type: 'help' }], ['yaz merhaba', { type: 'ui' }], ["Ahmet'e konumumu gönder", { type: 'sms', name: 'ahmet', loc: true }], ["Ahmet Eren'e WhatsApp'tan konumumu atar mısın", { type: 'sms', name: 'ahmet eren', loc: true, wa: true }], ['konumumu gönder', { type: 'share' }], ['konumumu söyle', { type: 'where' }]]) chk(q, w);
for (const [q, w] of [['yardım et şunu oku', { type: 'look', kind: 'read' }], ['yardım edin düştüm kalkamıyorum', { type: 'sos' }], ['acil durum nedir', { type: 'unknown' }], ['acil durumu iptal et', { type: 'cancel' }], ['acil durum kişisini belirle', { type: 'setsos' }], ["not al yarın Ahmet'e mesaj at", { type: 'note', text: "yarın Ahmet'e mesaj at" }], ['süt almayı not et', { type: 'note', text: 'süt almayı' }], ['notlarımı oku', { type: 'notes' }], ['notlarımı sil', { type: 'notesclear' }],
  ['tekrar söyler misin', { type: 'repeat' }], ['hava nasıl', { type: 'weather', day: 0 }], ['yarın yağmur yağacak mı', { type: 'weather', day: 1 }], ['durum özeti', { type: 'status' }], ['sallamayı kapat', { type: 'tune', what: 'shake', on: false }]]) chk(q, w);
const eq = (a, b) => { if (a !== b) { bad++; console.log('HATA', a, '≠', b); } };
eq(U.distWords(253), 'iki yüz elli metre'); eq(U.distWords(2480), 'iki buçuk kilometre'); eq(U.numWord(1985), 'bin dokuz yüz seksen beş'); eq(U.category('eczane').tag, 'amenity=pharmacy'); eq(U.category('Ankara Şehir Hastanesi'), null);
eq(U.instant('tehdit modunu aç'), true); eq(U.instant('tehdit'), false); eq(U.instant('ahmeti ara'), false);
const C = ['Ahmet', 'Ahmet Eren', 'Ahmet Yılmaz', 'Ayşe Teyze', 'Annem', 'Fatma'].map((name) => ({ name })), pb = (q, l) => U.pickBest(q, l || C);
eq(pb('ahmet erene').best.name, 'Ahmet Eren'); eq(pb('ahmet').best.name, 'Ahmet'); eq(!!pb('ahmet eren').partial, false); eq(pb('ahmet eren', [{ name: 'Ahmet' }]).partial, true); eq(!!pb('ahmet abiye', [{ name: 'Ahmet' }]).partial, false); eq(pb('hüseyin').best, undefined);
eq(U.nameLen(['Fatmaya', 'yarın', 'geliyorum'], C), 1); eq(U.nameLen(['Ayşe', 'Teyzeye', 'geç', 'kaldım'], C), 2); eq(U.nameLen(['Ahmet', "Eren'e", 'yoldayım'], C), 2);
eq(U.cleanText('mısın?'), ''); eq(U.cleanText('misin lütfen'), ''); eq(U.cleanText('ben de geliyorum'), 'ben de geliyorum');
const J = JSON.stringify;
eq(J(U.split('saat kaç ve pil ne kadar')), J(['saat kaç', 'pil ne kadar'])); eq(J(U.split('tehdit modunu aç ve beni eczaneye götür')), J(['tehdit modunu aç', 'beni eczaneye götür'])); eq(U.split("Ahmet'e mesaj at geliyorum ve ekmek alıyorum"), null); eq(U.split("Ali ve Ayşe'yi ara"), null); eq(U.split('not al süt ve ekmek al'), null);
eq(U.suggest(['onumde ne vra']), 'önümde ne var'); eq(U.suggest(['kedi köpek balık']), ''); eq(U.near('ayşenur', ['Ayşe Nur', 'Mehmet', 'Babam'], 3)[0], 'Ayşe Nur');
const un = (s) => U.understand([s]); eq(U.certain(un('bu ilacı nasıl kullanacağım biliyor musun').c, 'bu ilacı nasıl kullanacağım biliyor musun', true), false); eq(U.certain(un('saat kaç').c, 'saat kaç', true), true);
eq(U.yesNo('gönderme'), false); eq(U.yesNo('evet gönder'), true); eq(U.yesNo('tabii ki'), true); eq(U.yesNo('yanlış kişi'), false); eq(U.yesNo('geliyorum'), null);
console.log(bad ? bad + ' hata' : 'NLU: hepsi tamam'); process.exit(bad ? 1 : 0);
