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
chk("Ahmet'i ara", { type: 'call', name: 'ahmeti' });
chk('anneme mesaj gönder neredeyim diye merak etme', { type: 'sms', name: 'anneme', text: 'neredeyim diye merak etme' });
chk("Ahmet'e WhatsApp'tan mesaj at eve gidiyorum", { type: 'sms', wa: true, text: 'eve gidiyorum' });
chk(['teyzem odunu aç', 'tehdit modunu aç'], { type: 'threat', on: true });
chk('10 dakika sonra alarm kur', { type: 'alarm', rel: 10 });
const eq = (a, b) => { if (a !== b) { bad++; console.log('HATA', a, '≠', b); } };
eq(U.distWords(253), 'iki yüz elli metre'); eq(U.distWords(2480), 'iki buçuk kilometre'); eq(U.numWord(1985), 'bin dokuz yüz seksen beş'); eq(U.category('eczane').tag, 'amenity=pharmacy'); eq(U.category('Ankara Şehir Hastanesi'), null);
eq(U.instant('tehdit modunu aç'), true); eq(U.instant('tehdit'), false); eq(U.instant('ahmeti ara'), false);
console.log(bad ? bad + ' hata' : 'NLU: hepsi tamam'); process.exit(bad ? 1 : 0);
