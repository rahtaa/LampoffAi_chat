// Offline answers for the cover chat, used only when the AI server can't answer
// (no Gemini key yet, quota, no internet). Goal: look like a normal assistant, never
// give the same answer twice in a row, and use the user's own words where possible.

const pick = <T,>(arr: T[], avoid?: string): T => {
  const pool = arr.length > 1 && avoid ? arr.filter((x) => String(x) !== avoid) : arr;
  return pool[Math.floor(Math.random() * pool.length)];
};

const clean = (s: string) => s.replace(/\s+/g, ' ').trim();

/** The main subject of the question, e.g. "kahve nasıl demlenir" -> "kahve". */
function topicOf(text: string): string {
  const t = clean(text)
    .replace(/[?!.…]+$/g, '')
    .replace(/^(peki|acaba|şey|ya|hey|merhaba|selam)[, ]+/i, '')
    .replace(/^(bana|bize|benim için)\s+/i, '');
  const m =
    t.match(/^(.{2,60}?)\s+(nedir|ne demek|nasıl|neden|niye|nerede|ne zaman|kimdir|hakkında|için)\b/i) ||
    t.match(/^(?:bana\s+)?(.{2,60}?)\s+(anlat|açıkla|öner|yaz|hazırla|listele|özetle)/i);
  const subj = (m ? m[1] : t.split(' ').slice(0, 5).join(' ')).trim();
  const out = subj.length > 60 ? `${subj.slice(0, 57)}...` : subj;
  return out.charAt(0).toLocaleUpperCase('tr') + out.slice(1);
}

function tryMath(text: string): string | null {
  const expr = text.replace(/[x×]/g, '*').replace(/÷/g, '/').replace(/,/g, '.').replace(/\s*(kaç|eder|=|\?)\s*/gi, '');
  if (!/^[\d\s+\-*/().%^]+$/.test(expr) || !/\d\s*[+\-*/%^]\s*\d/.test(expr)) return null;
  try {
    // Only digits and operators reach here.
    const value = Function(`"use strict"; return (${expr.replace(/\^/g, '**')});`)() as number;
    if (typeof value !== 'number' || !Number.isFinite(value)) return null;
    const shown = Number.isInteger(value) ? String(value) : value.toFixed(4).replace(/0+$/, '').replace(/\.$/, '');
    return pick([
      `Sonuç: **${shown}**`,
      `${clean(expr)} = **${shown}**`,
      `Hesapladım: **${shown}**. Adım adım çözümünü de ister misiniz?`,
    ]);
  } catch {
    return null;
  }
}

const OPENERS = ['Güzel soru.', 'Tabii.', 'Elbette.', 'Hemen özetleyeyim.', 'Kısaca şöyle:', 'Bakalım.'];
const CLOSERS = [
  'İsterseniz bir örnekle açabilirim.',
  'Hangi kısmını daha ayrıntılı konuşalım?',
  'Kendi durumunuza göre uyarlamamı ister misiniz?',
  'Daha kısa ya da daha teknik bir versiyonunu da yazabilirim.',
  '',
];

let lastReply = '';

export function generateCoverReply(userText: string): string {
  const raw = clean(userText);
  const lower = raw.toLocaleLowerCase('tr');
  const topic = topicOf(raw);
  let reply: string;

  const math = tryMath(lower);
  if (math) {
    reply = math;
  } else if (/^(selam|merhaba|mrb|slm|hey|hi|hello|günaydın|iyi akşamlar|iyi geceler)\b/.test(lower) && raw.length < 40) {
    reply = pick([
      'Merhaba! Bugün size nasıl yardımcı olabilirim?',
      'Selam! Aklınızdaki soruyu yazabilirsiniz.',
      'Merhaba, buradayım. Ne üzerinde çalışıyoruz?',
      'Selam! Bir şey yazmak, planlamak ya da araştırmak mı istiyorsunuz?',
    ], lastReply);
  } else if (/(nasılsın|naber|ne haber|iyi misin)/.test(lower)) {
    reply = pick([
      'İyiyim, teşekkür ederim! Siz nasılsınız? Size nasıl yardımcı olabilirim?',
      'Her zamanki gibi hazırım. Bugün neyle uğraşıyorsunuz?',
      'Teşekkürler, gayet iyi. Sizin için ne yapabilirim?',
    ], lastReply);
  } else if (/(teşekkür|sağ ol|sağol|eyvallah|thanks|süper|harika)/.test(lower) && raw.length < 50) {
    reply = pick([
      'Rica ederim! Başka bir şey olursa buradayım.',
      'Ne demek, yardımcı olabildiysem ne mutlu.',
      'Memnun oldum. Devam etmek istediğiniz bir konu var mı?',
    ], lastReply);
  } else if (/(kimsin|adın ne|sen ne(sin)?|yapay zeka mısın)/.test(lower)) {
    reply = pick([
      'Ben Lampoff AI, yazma, planlama, özetleme ve günlük sorularda yardımcı olan bir asistanım.',
      'Lampoff AI. Sorularınızı yanıtlar, metin taslakları hazırlar, fikir üretirim.',
    ], lastReply);
  } else if (/(saat kaç|bugün ne|hangi gün|tarih)/.test(lower)) {
    const now = new Date();
    reply = `Şu an ${now.toLocaleDateString('tr-TR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}, saat ${now.toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' })}.`;
  } else if (/(tarif|yemek|nasıl pişir|malzeme)/.test(lower)) {
    reply =
      `${pick(OPENERS)} **${topic}** için pratik bir yol:\n\n` +
      '1. Malzemeleri önceden hazırlayıp ölçün.\n' +
      '2. Isıyı orta seviyede tutun, acele etmeyin.\n' +
      '3. Tuz ve baharatı sona doğru tadarak ayarlayın.\n' +
      '4. Servis etmeden önce birkaç dakika dinlendirin.\n\n' +
      pick(['Kaç kişilik yapacaksınız? Miktarları ona göre verebilirim.', 'Elinizde hangi malzemeler var? Ona göre uyarlayayım.']);
  } else if (/(çevir|ingilizce|translate|türkçesi|ingilizcesi)/.test(lower)) {
    reply = pick([
      'Çevirmemi istediğiniz metni tırnak içinde yazar mısınız? Resmî mi, günlük dil mi olsun?',
      'Tabii, metni gönderin. Hangi dile ve hangi tonda çevireyim?',
    ], lastReply);
  } else if (/(kod|python|javascript|react|sql|hata|error|bug|fonksiyon)/.test(lower)) {
    reply =
      `${pick(OPENERS)} ${topic} için önerim:\n\n` +
      '1. Sorunu en küçük örnekle tekrar üretin.\n' +
      '2. Hata mesajının ilk satırına ve ilgili satır numarasına bakın.\n' +
      '3. Girdi ve çıktıları yazdırarak hangi adımda bozulduğunu bulun.\n\n' +
      pick(['Kodu ve hata mesajını buraya yapıştırırsanız birlikte bakalım.', 'Hangi dil ve sürümü kullanıyorsunuz?']);
  } else if (/(e-?posta|mail|mesaj yaz|dilekçe|mektup)/.test(lower)) {
    reply =
      'İşte kısa bir taslak:\n\n' +
      'Merhaba,\n\n' +
      `${topic} konusunda size yazıyorum. ` +
      'Uygun olduğunuz bir zamanda kısaca görüşebilirsek sevinirim.\n\n' +
      'İyi çalışmalar.\n\n' +
      pick(['Daha resmî bir dil ister misiniz?', 'Alıcıya ve amaca göre düzenleyebilirim.']);
  } else if (/(öner|tavsiye|ne yapayım|fikir)/.test(lower)) {
    reply =
      `${pick(OPENERS)} ${topic} için birkaç fikir:\n\n` +
      pick([
        '- Küçük bir adımla başlayın ve sonucu ölçün.\n- Benzer örneklere bakıp ilham alın.\n- İlk denemeden sonra neyin işe yaradığını not edin.',
        '- Bütçe ve zamanı baştan netleştirin.\n- İki üç seçenekle sınırlayın.\n- Bir hafta deneyip karar verin.',
        '- Önce neyi istemediğinizi yazın, seçenekler daralır.\n- Güvendiğiniz birine fikrini sorun.\n- Acele etmeyin, kısa bir mola iyi gelir.',
      ]) +
      `\n\n${pick(CLOSERS)}`;
  } else if (/\b(nedir|ne demek|kimdir|açıkla|anlat)\b/.test(lower)) {
    reply =
      `${pick(OPENERS)} **${topic}**, kısaca şöyle özetlenebilir:\n\n` +
      pick([
        `Temel fikir, ${topic} kavramının neyi amaçladığını ve hangi durumda kullanıldığını anlamak. Önce tanımına, sonra bir örneğe, en son da sık yapılan hatalara bakmak en hızlı öğrenme yolu.`,
        `${topic} genelde üç açıdan ele alınır: ne olduğu, nasıl çalıştığı ve günlük hayatta nerede karşımıza çıktığı.`,
      ]) +
      `\n\n${pick(CLOSERS)}`;
  } else if (/\b(nasıl|neden|niye|ne zaman|nerede)\b/.test(lower)) {
    reply =
      `${pick(OPENERS)} ${topic} için genel yaklaşım:\n\n` +
      pick([
        '1. Önce amacı netleştirin.\n2. Gerekenleri listeleyin.\n3. Adımları sırayla uygulayın ve her adımdan sonra kontrol edin.',
        '1. Küçük bir deneme yapın.\n2. Sonucu gözlemleyin.\n3. Gerekirse tek bir şeyi değiştirip tekrarlayın.',
        '1. Mevcut durumu not edin.\n2. En büyük engeli bulun.\n3. Önce onu çözün, gerisi genelde kolaylaşır.',
      ]) +
      `\n\n${pick(CLOSERS)}`;
  } else if (raw.length < 25) {
    reply = pick([
      `"${raw}" derken tam olarak neyi kastediyorsunuz? Biraz daha ayrıntı verirseniz net bir yanıt yazayım.`,
      `${raw} hakkında ne öğrenmek istersiniz: tanımı mı, nasıl yapıldığı mı, yoksa öneriler mi?`,
      'Biraz daha açar mısınız? Neye ihtiyacınız olduğunu anlarsam daha iyi yardımcı olurum.',
    ], lastReply);
  } else {
    reply =
      `${pick(OPENERS)} ${topic} konusunu şöyle ele alabiliriz:\n\n` +
      pick([
        '1. Hedefi tek cümleyle yazın.\n2. Elinizdeki imkânları ve kısıtları listeleyin.\n3. İlk küçük adımı bugün atın.',
        '- Önce mevcut durumu özetleyin.\n- Sonra olmasını istediğiniz durumu yazın.\n- Arada kalan farkı küçük görevlere bölün.',
        'Bunu iki parçada düşünmek işe yarar: kısa vadede ne yapılabilir, uzun vadede neyin değişmesi gerekir.',
      ]) +
      `\n\n${pick(CLOSERS)}`;
  }

  reply = reply.trim();
  if (reply === lastReply) reply += '\n\nFarklı bir açıdan bakmamı isterseniz söyleyin.';
  lastReply = reply;
  return reply;
}
