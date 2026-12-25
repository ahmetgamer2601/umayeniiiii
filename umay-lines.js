/* UMAY'ın hazır cümleleri. Hepsi Antalia sesiyle önceden üretilir (scripts/make-voices.mjs), bu yüzden beklemeden ve doğal sesle söylenir.
   Buradaki bir cümleyi değiştirirsen sesi yeniden üret: npm run sesler */
(function (root) {
  'use strict';
  const L = {
    // yapay zeka düşünürken
    think: ['Hmm, tabii ki, hemen bakıyorum.', 'Hemen yardımcı olayım.', 'Tabii, bir saniye.', 'Hmm, bir düşüneyim.', 'Anladım, hemen bakıyorum.', 'Tabii ki, hemen ilgileniyorum.'],
    look: ['Hemen bakıyorum.', 'Tabii, kameradan bakıyorum.', 'Bir saniye, inceliyorum.', 'Hmm, bakalım ne varmış.'],
    read: ['Hemen okuyorum.', 'Tabii, yazıya bakıyorum.'],
    find: ['Tabii ki, hemen konumunu buluyorum.', 'Hemen arıyorum, bir saniye.', 'Tabii, en doğru yeri buluyorum.'],
    route: ['Harika, yolunuzu çiziyorum.', 'Tamam, rotanızı hazırlıyorum.'],
    wait: ['Biraz daha sürecek, hâlâ bakıyorum.', 'Az kaldı, bekletiyorum kusura bakmayın.'],
    greet: ['Merhaba, ben UMAY. Ortadaki büyük düğmeye dokunun, sizi dinleyeyim.'],
    intro: [
      'Merhaba, ben UMAY. Görme engelli bireyler için geliştirilmiş, yapay zeka destekli bir yol arkadaşıyım.',
      'Kameranızla çevrenizi görür, gördüklerimi size doğal bir sesle anlatırım.',
      'Umay, tehdit modunu aç derseniz, önünüzdeki insanları, araçları, merdivenleri ve engelleri anında haber veririm.',
      'Bir yere gitmek istediğinizde adını söylemeniz yeterli. Kaç metre kaldığını ve tam nerede döneceğinizi adım adım söylerim.',
      'Tabelaları okur, paraları tanır, önünüzde ne olduğunu tarif ederim.',
      'Birini arayabilir, mesaj gönderebilir, alarm kurabilirim. Acil bir durumda yakınınıza konumunuzu iletirim.',
      'Siz konuşurken ben susar, sadece sizi dinlerim. Ortadaki büyük düğmeye dokunun ve konuşmaya başlayın.'
    ],
    small: {
      how: ['Çok iyiyim, teşekkür ederim. Siz nasılsınız? Size nasıl yardımcı olabilirim?', 'Harikayım, sizinle konuşmak güzel. Bugün ne yapalım?'],
      hello: ['Merhaba, size nasıl yardımcı olabilirim?', 'Merhaba, sizi dinliyorum.', 'Buyurun, sizi dinliyorum.'],
      thanks: ['Rica ederim.', 'Ne demek, her zaman buradayım.', 'Rica ederim, yardımcı olabildiysem ne mutlu bana.'],
      who: ['Ben UMAY. Çevrenizi görüp size anlatan, yolunuzu tarif eden sesli yol arkadaşınızım.'],
      maker: ['Beni, görme engelli bireylerin hayatını kolaylaştırmak isteyen bir ekip geliştirdi.'],
      doing: ['Sizi dinliyorum ve çevrenize bakmaya hazır bekliyorum.'],
      love: ['Çok teşekkür ederim, bunu duymak beni mutlu etti.', 'Ne kadar naziksiniz, ben de sizinle olmayı seviyorum.'],
      joke: ['Navigasyona sormuşlar, en sevdiğin yemek ne diye. Dönerim demiş.', 'Baston telefona demiş ki, sen konuş ben yolu bulurum. Telefon da demiş ki, şarjım bitince görüşürüz.'],
      here: ['Buradayım ve sizi duyuyorum. Buyurun.'],
      name: ['Umay, Türk mitolojisinde insanları koruyup kollayan iyiliğin adıdır. Ben de sizi korumak için buradayım.'],
      lost: ['Merak etmeyin, yanınızdayım. Neredeyim derseniz bulunduğunuz yeri söylerim, yardım çağır derseniz yakınınıza haber veririm.'],
      real: ['Ben bir yapay zekayım, ama size gerçekten yardımcı olmak için buradayım.']
    }
  };
  const last = {};
  /* Aynı cümleyi üst üste söylemeden birini seçer. */
  L.pick = function (list, key) {
    if (list.length < 2) return list[0];
    let i; do { i = Math.floor(Math.random() * list.length); } while (i === last[key]);
    last[key] = i; return list[i];
  };
  root.UmayLines = L;
  if (typeof module !== 'undefined' && module.exports) module.exports = L;
})(typeof window !== 'undefined' ? window : globalThis);
