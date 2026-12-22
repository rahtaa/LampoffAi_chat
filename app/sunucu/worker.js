// LampOff AI sohbet sunucusu.
// /t/<konu>      POST: şifreli zarf yayınla · GET ?since=ms: geçmiş (JSON satırları)
// /t/<konu>/ws   WebSocket: ?since=ms sonrasını gönderir, sonra canlı akış
// /api/chat      Kapak AI sohbeti (anahtar sunucuda)
// /turn          Sesli arama için ICE sunucuları (TURN varsa)
// /t/<konu>/push POST {pid, token}: iPhone bildirim kaydı (token boşsa siler)
// /f/<id>/<n>    PUT: şifreli dosya parçası yükle · GET: indir (dosya başına bir oda, 7 gün sonra silinir)
import { DurableObject } from 'cloudflare:workers';

const MAX_ZARF = 16 * 1024;
const MAX_MESAJ = 2000;
const MAX_PARCA = 600 * 1024; // istemci 512 KB'lık parçalar gönderir (+ şifreleme eki)
const MAX_PARCA_SAYI = 64; // en çok ~32 MB dosya
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, PUT, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Access-Control-Max-Age': '86400',
};

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', ...CORS },
  });
}

function gecerliZarf(text) {
  if (!text || text.length > MAX_ZARF) return false;
  try {
    const z = JSON.parse(text);
    return Boolean(z && z.v === 1 && typeof z.id === 'string' && z.id.length <= 64 &&
      typeof z.iv === 'string' && typeof z.ct === 'string');
  } catch {
    return false;
  }
}

export class Oda extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec(`CREATE TABLE IF NOT EXISTS m (
      seq INTEGER PRIMARY KEY AUTOINCREMENT,
      zid TEXT UNIQUE,
      t INTEGER NOT NULL,
      body TEXT NOT NULL
    )`);
    this.sql.exec('CREATE INDEX IF NOT EXISTS m_t ON m(t)');
    // iPhone bildirim kayıtları: cihaz kimliği (rastgele) -> APNs cihaz anahtarı
    this.sql.exec('CREATE TABLE IF NOT EXISTS p (pid TEXT PRIMARY KEY, token TEXT NOT NULL, t INTEGER NOT NULL)');
    // la: iPhone 17.2+ canlı etkinlik başlatma anahtarı (lamba için kısa sarı ışık)
    try { this.sql.exec('ALTER TABLE p ADD COLUMN la TEXT'); } catch { /* zaten var */ }
    // o: kişi kodu (aynı kişinin cihazları aynı kodu taşır); arayan kişinin kendi cihazları atlanır
    try { this.sql.exec('ALTER TABLE p ADD COLUMN o TEXT'); } catch { /* zaten var */ }
    // Android bildirim kayıtları (Firebase): cihaz kimliği -> FCM anahtarı
    this.sql.exec('CREATE TABLE IF NOT EXISTS f (pid TEXT PRIMARY KEY, token TEXT NOT NULL, t INTEGER NOT NULL)');
    try { this.sql.exec('ALTER TABLE f ADD COLUMN o TEXT'); } catch { /* zaten var */ }
    // Bildirimi verilmiş mesaj kimlikleri: bir mesaj, satırı silinip yeniden gönderilse bile
    // yalnızca bir kez bildirim çıkarır (eski uygulama sürümlerinin tekrarları dahil).
    this.sql.exec('CREATE TABLE IF NOT EXISTS n (mid TEXT PRIMARY KEY, t INTEGER NOT NULL)');
    this.sonBildirim = new Map();
  }

  // Zarftaki açık ipucuna göre (m: mesaj, l: lamba, c: arama) kayıtlı iPhone'lara sıradan
  // görünen bir "Lampoff AI" bildirimi gönderir. Gönderen cihaz (pid) atlanır.
  bildir(ipucu, gonderen, kisi = '') {
    if (!['m', 'l', 'c'].includes(ipucu)) return;
    this.fcmBildir(ipucu, gonderen, kisi);
    if (!this.env.APNS_KEY) return;
    const simdi = Date.now();
    const kayitlar = this.sql.exec('SELECT pid, token, la, o FROM p').toArray();
    for (const k of kayitlar) {
      if (k.pid === gonderen) continue;
      if (kisi && k.o === kisi) continue; // gönderenin kendi diğer cihazı
      const anahtar = `${k.pid}:${ipucu}`;
      // mesajlarda en çok 30 saniyede bir bildirim (art arda yağmasın)
      if (ipucu === 'm' && simdi - (this.sonBildirim.get(anahtar) || 0) < 30000) continue;
      this.sonBildirim.set(anahtar, simdi);
      this.ctx.waitUntil(apnsGonder(this.env, k.token, ipucu).then((durum) => {
        if (durum === 410 || durum === 400) this.sql.exec('DELETE FROM p WHERE pid = ?', k.pid);
      }).catch(() => {}));
    }
  }

  // Android: içeriksiz bir "uyan" sinyali (yalnızca h: m/l/c). Gönderen cihaz atlanır.
  fcmBildir(ipucu, gonderen, kisi = '') {
    if (!this.env.FCM_SA) return;
    for (const k of this.sql.exec('SELECT pid, token, o FROM f').toArray()) {
      if (k.pid === gonderen) continue;
      if (kisi && k.o === kisi) continue;
      const anahtar = `f:${k.pid}:${ipucu}`;
      if (ipucu === 'm' && Date.now() - (this.sonBildirim.get(anahtar) || 0) < 20000) continue;
      this.sonBildirim.set(anahtar, Date.now());
      this.ctx.waitUntil(fcmGonder(this.env, k.token, ipucu).then((durum) => {
        if (durum === 404) this.sql.exec('DELETE FROM f WHERE pid = ?', k.pid);
      }).catch(() => {}));
    }
  }

  async pushKayit(req) {
    let veri;
    try { veri = await req.json(); } catch { return json({ error: 'Geçersiz' }, 400); }
    const pid = String(veri?.pid || '');
    const o = /^[A-Z2-9]{8}$/.test(String(veri?.o || '')) ? String(veri.o) : null;
    if (veri && 'fcm' in veri) {
      const fcm = String(veri.fcm || '');
      if (!/^[A-Za-z0-9_-]{8,64}$/.test(pid) || (fcm && !/^[A-Za-z0-9_:\-]{20,400}$/.test(fcm))) return json({ error: 'Geçersiz' }, 400);
      if (!fcm) {
        this.sql.exec('DELETE FROM f WHERE pid = ?', pid);
        return json({ ok: true });
      }
      this.sql.exec('INSERT OR REPLACE INTO f (pid, token, t, o) VALUES (?, ?, ?, ?)', pid, fcm, Date.now(), o);
      this.sql.exec('DELETE FROM f WHERE token = ? AND pid != ?', fcm, pid);
      this.sql.exec('DELETE FROM f WHERE pid NOT IN (SELECT pid FROM f ORDER BY t DESC LIMIT 10)');
      return json({ ok: true, fcm: Boolean(this.env.FCM_SA) });
    }
    const token = String(veri?.token || '');
    const la = String(veri?.la || '');
    if (!/^[A-Za-z0-9_-]{8,64}$/.test(pid) || (token && !/^[0-9a-fA-F]{32,200}$/.test(token)) || (la && !/^[0-9a-fA-F]{32,200}$/.test(la))) {
      return json({ error: 'Geçersiz' }, 400);
    }
    if (!token) {
      this.sql.exec('DELETE FROM p WHERE pid = ?', pid);
      return json({ ok: true });
    }
    this.sql.exec('INSERT OR REPLACE INTO p (pid, token, t, la, o) VALUES (?, ?, ?, ?, ?)', pid, token, Date.now(), la || null, o);
    // aynı anahtar başka kimlikle kayıtlıysa eskisini sil; en çok 10 cihaz
    this.sql.exec('DELETE FROM p WHERE token = ? AND pid != ?', token, pid);
    this.sql.exec('DELETE FROM p WHERE pid NOT IN (SELECT pid FROM p ORDER BY t DESC LIMIT 10)');
    return json({ ok: true, apns: Boolean(this.env.APNS_KEY) });
  }

  saklamaMs() {
    return (Number(this.env.SAKLAMA_GUN) || 7) * 24 * 3600 * 1000;
  }

  liste(since) {
    const alt = Math.max(Number(since) || 0, Date.now() - this.saklamaMs());
    return this.sql
      .exec('SELECT seq, t, body FROM m WHERE t > ? ORDER BY seq DESC LIMIT 1000', alt)
      .toArray()
      .reverse()
      .map((r) => ({ id: String(r.seq), time: r.t, message: r.body }));
  }

  yayinla(body, gonderen = '') {
    const zarf = JSON.parse(body);
    const zid = zarf.id;
    const onceki = this.sql.exec('SELECT seq, t FROM m WHERE zid = ?', zid).toArray()[0];
    if (onceki) return { id: String(onceki.seq), time: onceki.t, message: body };
    const t = Date.now();
    if (zarf.h === 'm') {
      const mid = String(zid).replace(/-p\d+$/, ''); // parçalı mesajın bütün parçaları tek mesajdır
      if (this.sql.exec('SELECT 1 AS v FROM n WHERE mid = ?', mid).toArray().length) {
        delete zarf.h; // Android de satırdaki h'ye bakar: ipucu satırdan da çıkar
        body = JSON.stringify(zarf);
      } else {
        this.sql.exec('INSERT INTO n (mid, t) VALUES (?, ?)', mid, t);
        this.sql.exec('DELETE FROM n WHERE t < ?', t - 30 * 24 * 3600 * 1000);
      }
    }
    this.sql.exec('INSERT INTO m (zid, t, body) VALUES (?, ?, ?)', zid, t, body);
    const seq = this.sql.exec('SELECT last_insert_rowid() AS s').one().s;
    this.sql.exec('DELETE FROM m WHERE t < ?', t - this.saklamaMs());
    this.sql.exec('DELETE FROM m WHERE seq <= ?', seq - MAX_MESAJ);
    const kayit = { id: String(seq), time: t, message: body };
    const metin = JSON.stringify(kayit);
    for (const ws of this.ctx.getWebSockets()) {
      try { ws.send(metin); } catch { /* kopmuş bağlantı */ }
    }
    if (typeof zarf.h === 'string') this.bildir(zarf.h, gonderen, typeof zarf.o === 'string' ? zarf.o.slice(0, 16) : '');
    return kayit;
  }

  // Dosya parçaları: içerik telefonda şifrelenir, sunucu yalnız okunamayan baytları tutar.
  async dosya(req, url) {
    const m = url.pathname.match(/^\/f\/[A-Za-z0-9_-]{16,64}\/(\d{1,3})$/);
    const n = m ? Number(m[1]) : -1;
    if (n < 0 || n >= MAX_PARCA_SAYI) return json({ error: 'Geçersiz parça' }, 400);
    const anahtar = `c${n}`;
    if (req.method === 'PUT') {
      const govde = await req.arrayBuffer();
      if (govde.byteLength === 0 || govde.byteLength > MAX_PARCA) return json({ error: 'Parça boyutu geçersiz' }, 413);
      if ((await this.ctx.storage.get(anahtar)) !== undefined) return json({ ok: true, vardi: true });
      await this.ctx.storage.put(anahtar, govde);
      if ((await this.ctx.storage.getAlarm()) === null) {
        await this.ctx.storage.setAlarm(Date.now() + this.saklamaMs());
      }
      return json({ ok: true });
    }
    if (req.method === 'GET') {
      const veri = await this.ctx.storage.get(anahtar);
      if (veri === undefined) return json({ error: 'Dosya bulunamadı ya da süresi doldu' }, 404);
      return new Response(veri, { headers: { 'Content-Type': 'application/octet-stream', 'Cache-Control': 'no-store', ...CORS } });
    }
    return json({ error: 'Desteklenmiyor' }, 405);
  }

  async alarm() {
    // Dosya odası süresi doldu: tüm parçaları sil
    await this.ctx.storage.deleteAll();
  }

  async fetch(req) {
    const url = new URL(req.url);
    if (url.pathname.startsWith('/f/')) return this.dosya(req, url);
    if ((req.headers.get('Upgrade') || '').toLowerCase() === 'websocket') {
      const [istemci, sunucu] = Object.values(new WebSocketPair());
      this.ctx.acceptWebSocket(sunucu);
      for (const r of this.liste(url.searchParams.get('since'))) sunucu.send(JSON.stringify(r));
      return new Response(null, { status: 101, webSocket: istemci });
    }
    if (url.pathname.endsWith('/push')) {
      if (req.method !== 'POST') return json({ error: 'Desteklenmiyor' }, 405);
      return this.pushKayit(req);
    }
    if (req.method === 'POST') {
      const body = await req.text();
      if (!gecerliZarf(body)) return json({ error: 'Geçersiz zarf' }, 400);
      return json(this.yayinla(body, url.searchParams.get('p') || ''));
    }
    const satirlar = this.liste(url.searchParams.get('since')).map((r) => JSON.stringify(r)).join('\n');
    return new Response(satirlar, { headers: { 'Content-Type': 'application/x-ndjson', ...CORS } });
  }

  async webSocketMessage(ws, msg) {
    if (msg === 'ping') { ws.send('pong'); return; }
    if (typeof msg === 'string' && gecerliZarf(msg)) this.yayinla(msg);
  }

  async webSocketClose(ws, code) {
    try { ws.close(code, 'kapandı'); } catch { /* zaten kapalı */ }
  }
}

// --- Apple bildirimleri (APNs). Gizli anahtarlar: APNS_KEY (.p8 dosyasının içeriği),
// APNS_KEY_ID, APNS_TEAM_ID. İsteğe bağlı: APNS_TOPIC (paket kimliği), APNS_SANDBOX=1 (Xcode'dan
// doğrudan kurulan geliştirme sürümü için). Bildirimde mesaj, isim ya da şifreli içerik olmaz.
const IPUCLARI = [
  'Kodun hazır ✓ main.py başarıyla oluşturuldu.',
  'Yanıtın hazır, göz atmak ister misin?',
  'İstediğin özet hazır.',
  'Çeviri tamamlandı ✓',
  'Kod incelemen tamamlandı: 2 öneri var.',
  'Tarif önerin hazır.',
];
let apnsJwt = { deger: '', zaman: 0 };

function b64url(veri) {
  const bayt = typeof veri === 'string' ? new TextEncoder().encode(veri) : new Uint8Array(veri);
  let s = '';
  for (const b of bayt) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function apnsAnahtari(env) {
  const simdi = Math.floor(Date.now() / 1000);
  if (apnsJwt.deger && simdi - apnsJwt.zaman < 40 * 60) return apnsJwt.deger;
  const pem = String(env.APNS_KEY).replace(/-----[^-]+-----/g, '').replace(/\s+/g, '');
  const der = Uint8Array.from(atob(pem), (c) => c.charCodeAt(0));
  const key = await crypto.subtle.importKey('pkcs8', der, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const govde = `${b64url(JSON.stringify({ alg: 'ES256', kid: env.APNS_KEY_ID }))}.${b64url(JSON.stringify({ iss: env.APNS_TEAM_ID, iat: simdi }))}`;
  const imza = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, new TextEncoder().encode(govde));
  apnsJwt = { deger: `${govde}.${b64url(imza)}`, zaman: simdi };
  return apnsJwt.deger;
}

async function apnsGonder(env, token, ipucu) {
  // Melis: arama da sıradan bir "iş bitti" ipucu gibi görünür, "arama" demez.
  const metin = ipucu === 'l' ? '💡' : IPUCLARI[Math.floor(Math.random() * IPUCLARI.length)];
  // Lamba (Melis): yazısız, yalnızca "tık" sesi; sessiz moddaki telefon sadece titrer.
  const aps = ipucu === 'l'
    ? { sound: 'tik.wav' }
    : { alert: { title: 'Lampoff AI', body: metin }, 'thread-id': 'lampoff', sound: 'default' };
  const sunucu = env.APNS_URL || (env.APNS_SANDBOX === '1' ? 'https://api.sandbox.push.apple.com' : 'https://api.push.apple.com');
  const r = await fetch(`${sunucu}/3/device/${token}`, {
    method: 'POST',
    headers: {
      authorization: `bearer ${await apnsAnahtari(env)}`,
      'apns-topic': env.APNS_TOPIC || 'com.gulcebi.lampoffai',
      'apns-push-type': 'alert',
      'apns-priority': '10',
      ...(ipucu === 'l' ? {} : { 'apns-collapse-id': 'lampoff-tip' }),
      'apns-expiration': String(Math.floor(Date.now() / 1000) + (ipucu === 'l' ? 60 : 3600)),
    },
    body: JSON.stringify({ aps, lp: ipucu }),
  });
  return r.status;
}

// iPhone canlı etkinlik (Live Activity) başlatma: lambaya basınca adada/kilit ekranında
// lamba simgesi olmayan kısa sarı bir ışık. Uygulama birkaç saniye sonra kendisi kapatır.
async function apnsLamba(env, la) {
  const simdi = Math.floor(Date.now() / 1000);
  const aps = {
    timestamp: simdi,
    event: 'start',
    'content-state': { g: 1 },
    'attributes-type': 'LampAttributes',
    attributes: {},
    'stale-date': simdi + 15,
    alert: { title: 'Lampoff AI', body: '✨' },
  };
  const sunucu = env.APNS_URL || (env.APNS_SANDBOX === '1' ? 'https://api.sandbox.push.apple.com' : 'https://api.push.apple.com');
  const r = await fetch(`${sunucu}/3/device/${la}`, {
    method: 'POST',
    headers: {
      authorization: `bearer ${await apnsAnahtari(env)}`,
      'apns-topic': `${env.APNS_TOPIC || 'com.gulcebi.lampoffai'}.push-type.liveactivity`,
      'apns-push-type': 'liveactivity',
      'apns-priority': '10',
      'apns-expiration': String(simdi + 60),
    },
    body: JSON.stringify({ aps }),
  });
  return r.status;
}

// --- Android bildirimleri (Firebase Cloud Messaging HTTP v1). Gizli anahtar: FCM_SA
// (Firebase > Proje ayarları > Hizmet hesapları > yeni özel anahtar; JSON dosyasının tamamı).
// Bildirimde mesaj içeriği yok: yalnızca h (m mesaj, l lamba, c arama).
let fcmErisim = { deger: '', bitis: 0 };

async function fcmAnahtari(env) {
  const simdi = Math.floor(Date.now() / 1000);
  if (fcmErisim.deger && simdi < fcmErisim.bitis - 120) return fcmErisim.deger;
  const sa = JSON.parse(env.FCM_SA);
  const pem = String(sa.private_key).replace(/-----[^-]+-----/g, '').replace(/\s+/g, '');
  const der = Uint8Array.from(atob(pem), (c) => c.charCodeAt(0));
  const anahtar = await crypto.subtle.importKey('pkcs8', der, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
  const govde = `${b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }))}.${b64url(JSON.stringify({
    iss: sa.client_email,
    scope: 'https://www.googleapis.com/auth/firebase.messaging',
    aud: 'https://oauth2.googleapis.com/token',
    iat: simdi,
    exp: simdi + 3600,
  }))}`;
  const imza = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', anahtar, new TextEncoder().encode(govde));
  const yanit = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: `grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Ajwt-bearer&assertion=${govde}.${b64url(imza)}`,
  });
  const veri = await yanit.json();
  if (!veri.access_token) throw new Error(`fcm oauth ${yanit.status}`);
  fcmErisim = { deger: veri.access_token, bitis: simdi + (Number(veri.expires_in) || 3600) };
  return fcmErisim.deger;
}

async function fcmGonder(env, token, ipucu) {
  const sa = JSON.parse(env.FCM_SA);
  const yanit = await fetch(`https://fcm.googleapis.com/v1/projects/${sa.project_id}/messages:send`, {
    method: 'POST',
    headers: { authorization: `Bearer ${await fcmAnahtari(env)}`, 'content-type': 'application/json' },
    body: JSON.stringify({
      message: {
        token,
        data: { h: ipucu },
        android: { priority: 'HIGH', ttl: ipucu === 'm' ? '86400s' : '60s', collapse_key: ipucu === 'l' ? 'lampoff-lamp' : 'lampoff-tip' },
      },
    }),
  });
  if (yanit.status !== 200) console.log('fcm', yanit.status, (await yanit.text()).slice(0, 200));
  return yanit.status;
}

function sistemTalimati() {
  const tarih = new Date().toLocaleDateString('tr-TR', { timeZone: 'Europe/Istanbul', day: 'numeric', month: 'long', year: 'numeric', weekday: 'long' });
  return [
    'Sen Lampoff AI\'sın: zeki, bilgili ve yardımsever bir yapay zeka asistanı.',
    `Bugün ${tarih}.`,
    'Kullanıcının yazdığı dilde yanıt ver (genellikle Türkçe), doğal ve akıcı bir dille.',
    'Soruyu gerçekten anla ve doğrudan, doğru, işe yarar bir cevap ver. Gerekirse adım adım düşün, ama sadece sonucu ve gerekli açıklamayı yaz.',
    'Basit sorulara kısa (1-3 cümle), karmaşık sorulara düzenli ve yeterince ayrıntılı yanıt ver. Tarif, kod, plan, karşılaştırma gibi isteklerde madde işaretleri, numaralı adımlar ve kod blokları kullan.',
    'Sohbetin önceki mesajlarını hatırla ve ona göre devam et. Emin olmadığın bir bilgide bunu açıkça söyle, uydurma.',
    'Kendini tanıtman istenirse Lampoff AI olduğunu söyle; başka bir şirketin ya da modelin adını verme.',
  ].join('\n');
}

async function aiSohbet(req, env) {
  let messages;
  try { ({ messages } = await req.json()); } catch { /* boş gövde */ }
  if (!Array.isArray(messages) || messages.length === 0) {
    return json({ error: 'Geçerli bir mesaj listesi gönderin.' }, 400);
  }
  // Yapıştırırken gelen boşluk / satır sonu / tırnak anahtarı bozmasın.
  const anahtar = String(env.GEMINI_API_KEY || '').trim().replace(/^["']|["']$/g, '').trim();
  if (!anahtar) {
    return json({ error: 'Yapay zeka servisi şu anda yapılandırılmamış.' }, 503);
  }
  if (!/^[A-Za-z0-9_.-]+$/.test(anahtar)) {
    // Anahtarın kendisi asla yazılmaz, sadece biçimi.
    console.log(`gemini anahtar biçimi bozuk: uzunluk ${anahtar.length}, izin dışı karakter var`);
  }
  const contents = messages.slice(-20).map((m) => ({
    role: m.role === 'assistant' ? 'model' : 'user',
    parts: [{ text: String(m.content ?? '').slice(0, 4000) }],
  }));
  // Bir model hata verirse (yanlış ad 404, kota 429, aşırı yük 5xx, boş yanıt ya da zaman aşımı)
  // sıradakini dene. Ücretsiz kotada en sık sorun 429 ve 503'tür.
  const modeller = [...new Set([env.GEMINI_MODEL, 'gemini-flash-latest', 'gemini-3.8-flash', 'gemini-flash-lite-latest'].filter(Boolean))];
  let sonHata = 'Yapay zeka hatası.';
  let sonDurum = 502;
  for (const model of modeller) {
    let r;
    try {
      r = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-goog-api-key': anahtar },
          signal: AbortSignal.timeout(20000),
          body: JSON.stringify({
            contents,
            systemInstruction: { parts: [{ text: sistemTalimati() }] },
            generationConfig: { temperature: 0.7, maxOutputTokens: 2048 },
          }),
        }
      );
    } catch (e) {
      sonHata = 'Yapay zeka zaman aşımı.';
      sonDurum = 504;
      console.log(`gemini ${model}: istek gitmedi: ${String(e?.message || e).slice(0, 160)}`);
      continue;
    }
    const metin = await r.text().catch(() => '');
    let data = {};
    try { data = JSON.parse(metin); } catch { /* JSON değil */ }
    if (!r.ok) {
      sonHata = data?.error?.message || `Yapay zeka hatası (${r.status}).`;
      sonDurum = r.status;
      console.log(`gemini ${model}: ${r.status} ${sonHata.slice(0, 160)} | yanıt: ${(r.headers.get('content-type') || '?')} ${metin.replace(/\s+/g, ' ').slice(0, 200)}`);
      if (r.status === 400 || r.status === 401 || r.status === 403) break; // anahtar sorunu: diğer modeller de olmaz
      continue;
    }
    const reply = (data?.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join('').trim();
    if (reply) return json({ reply, model });
    sonHata = 'Boş yanıt.';
    console.log(`gemini ${model}: boş yanıt (${data?.candidates?.[0]?.finishReason || data?.promptFeedback?.blockReason || '?'})`);
  }
  return json({ error: sonHata }, sonDurum);
}

async function turn(env) {
  const stun = [{ urls: ['stun:stun.cloudflare.com:3478', 'stun:stun.l.google.com:19302'] }];
  if (!env.TURN_KEY_ID || !env.TURN_KEY_API_TOKEN) return json({ iceServers: stun });
  const r = await fetch(
    `https://rtc.live.cloudflare.com/v1/turn/keys/${env.TURN_KEY_ID}/credentials/generate-ice-servers`,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${env.TURN_KEY_API_TOKEN}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ ttl: 86400 }),
    }
  );
  if (!r.ok) return json({ iceServers: stun });
  const data = await r.json();
  return json({ iceServers: data.iceServers || stun });
}

export default {
  async fetch(req, env) {
    if (req.method === 'OPTIONS') return new Response(null, { headers: CORS });
    const p = new URL(req.url).pathname;
    if (p === '/' || p === '/saglik') return json({ ok: true });
    if (p === '/api/chat' && req.method === 'POST') return aiSohbet(req, env);
    if (p === '/turn') return turn(env);
    const f = p.match(/^\/f\/([A-Za-z0-9_-]{16,64})\/\d{1,3}$/);
    if (f && (req.method === 'PUT' || req.method === 'GET')) return env.ODA.get(env.ODA.idFromName(`f:${f[1]}`)).fetch(req);
    const m = p.match(/^\/t\/([A-Za-z0-9_-]{4,64})(\/ws|\/push)?$/);
    if (m) return env.ODA.get(env.ODA.idFromName(m[1])).fetch(req);
    return json({ error: 'Bulunamadı' }, 404);
  },
};
