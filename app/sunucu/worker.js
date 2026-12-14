// LampOff AI sohbet sunucusu.
// /t/<konu>      POST: şifreli zarf yayınla · GET ?since=ms: geçmiş (JSON satırları)
// /t/<konu>/ws   WebSocket: ?since=ms sonrasını gönderir, sonra canlı akış
// /api/chat      Kapak AI sohbeti (anahtar sunucuda)
// /turn          Sesli arama için ICE sunucuları (TURN varsa)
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

  yayinla(body) {
    const zid = JSON.parse(body).id;
    const onceki = this.sql.exec('SELECT seq, t FROM m WHERE zid = ?', zid).toArray()[0];
    if (onceki) return { id: String(onceki.seq), time: onceki.t, message: body };
    const t = Date.now();
    this.sql.exec('INSERT INTO m (zid, t, body) VALUES (?, ?, ?)', zid, t, body);
    const seq = this.sql.exec('SELECT last_insert_rowid() AS s').one().s;
    this.sql.exec('DELETE FROM m WHERE t < ?', t - this.saklamaMs());
    this.sql.exec('DELETE FROM m WHERE seq <= ?', seq - MAX_MESAJ);
    const kayit = { id: String(seq), time: t, message: body };
    const metin = JSON.stringify(kayit);
    for (const ws of this.ctx.getWebSockets()) {
      try { ws.send(metin); } catch { /* kopmuş bağlantı */ }
    }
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
    if (req.method === 'POST') {
      const body = await req.text();
      if (!gecerliZarf(body)) return json({ error: 'Geçersiz zarf' }, 400);
      return json(this.yayinla(body));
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

async function aiSohbet(req, env) {
  let messages;
  try { ({ messages } = await req.json()); } catch { /* boş gövde */ }
  if (!Array.isArray(messages) || messages.length === 0) {
    return json({ error: 'Geçerli bir mesaj listesi gönderin.' }, 400);
  }
  if (!env.GEMINI_API_KEY) {
    return json({ error: 'Yapay zeka servisi şu anda yapılandırılmamış.' }, 503);
  }
  const contents = messages.slice(-12).map((m) => ({
    role: m.role === 'assistant' ? 'model' : 'user',
    parts: [{ text: String(m.content ?? '').slice(0, 4000) }],
  }));
  // Model adı yanlış ya da kaldırılmışsa (404) sıradaki modeli dene.
  const modeller = [env.GEMINI_MODEL, 'gemini-flash-latest', 'gemini-3.8-flash'].filter(Boolean);
  let r;
  for (const model of modeller) {
    r = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': env.GEMINI_API_KEY },
        body: JSON.stringify({
          contents,
          systemInstruction: {
            parts: [{ text: 'Sen Lampoff AI adlı yardımcı, net ve kibar bir yapay zeka asistanısın. Kullanıcının yazdığı dilde (genellikle Türkçe) kısa, doğru ve pratik yanıtlar ver. Gereksiz uzunluklardan kaçın.' }],
          },
        }),
      }
    );
    if (r.status !== 404) break;
  }
  const data = await r.json().catch(() => ({}));
  if (!r.ok) return json({ error: data?.error?.message || 'Yapay zeka hatası.' }, r.status);
  const reply = (data?.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join('').trim();
  return json({ reply: reply || 'Yanıt oluşturulamadı.' });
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
    const m = p.match(/^\/t\/([A-Za-z0-9_-]{4,64})(\/ws)?$/);
    if (m) return env.ODA.get(env.ODA.idFromName(m[1])).fetch(req);
    return json({ error: 'Bulunamadı' }, 404);
  },
};
