import 'dotenv/config';
import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI, ThinkingLevel } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const isProd = process.env.NODE_ENV === 'production';

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    return null;
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  // In-memory encrypted relay fallback for clients whose network/browser blocks ntfy.sh or hits rate limits
  interface RelayStoredEvent {
    id: string;
    time: number;
    event: 'message';
    topic: string;
    message: string;
  }

  const RELAY_TTL_MS = 12 * 60 * 60 * 1000;
  const RELAY_MAX_PER_TOPIC = 200;
  const TOPIC_REGEX = /^[a-zA-Z0-9_-]{6,128}$/;
  const relayHistory = new Map<string, RelayStoredEvent[]>();
  const relaySubscribers = new Map<string, Set<express.Response>>();

  const pruneTopicHistory = (topic: string): RelayStoredEvent[] => {
    const cutoffSec = Math.floor((Date.now() - RELAY_TTL_MS) / 1000);
    const list = (relayHistory.get(topic) || []).filter((item) => item.time >= cutoffSec);
    const trimmed = list.slice(-RELAY_MAX_PER_TOPIC);
    relayHistory.set(topic, trimmed);
    return trimmed;
  };

  const recordAndBroadcastRelay = (topic: string, rawBody: string, envId?: string): RelayStoredEvent => {
    const evt: RelayStoredEvent = {
      id: envId || `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      time: Math.floor(Date.now() / 1000),
      event: 'message',
      topic,
      message: rawBody,
    };
    const list = pruneTopicHistory(topic);
    if (!list.some((item) => item.id === evt.id)) {
      list.push(evt);
      relayHistory.set(topic, list.slice(-RELAY_MAX_PER_TOPIC));
    }
    const subs = relaySubscribers.get(topic);
    if (subs) {
      const payload = `data: ${JSON.stringify(evt)}\n\n`;
      for (const clientRes of subs) {
        try {
          clientRes.write(payload);
        } catch {
          // Client disconnected
        }
      }
    }
    return evt;
  };

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  app.post('/api/relay/:topic', express.text({ type: '*/*', limit: '16kb' }), async (req, res) => {
    const topic = req.params.topic;
    if (!TOPIC_REGEX.test(topic)) {
      res.status(400).json({ error: 'Geçersiz kanal kimliği.' });
      return;
    }

    const rawBody = typeof req.body === 'string' ? req.body : JSON.stringify(req.body ?? '');
    let envId: string | undefined;
    try {
      const parsed = JSON.parse(rawBody) as { v?: unknown; id?: unknown; iv?: unknown; ct?: unknown };
      if (
        !parsed ||
        parsed.v !== 1 ||
        typeof parsed.id !== 'string' ||
        typeof parsed.iv !== 'string' ||
        typeof parsed.ct !== 'string'
      ) {
        res.status(400).json({ error: 'Geçersiz şifreli zarf.' });
        return;
      }
      envId = parsed.id;
    } catch {
      res.status(400).json({ error: 'Geçersiz JSON zarfı.' });
      return;
    }

    const evt = recordAndBroadcastRelay(topic, rawBody, envId);

    // Best-effort upstream mirror to ntfy.sh so mobile/external peers still receive it
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 5000);
      await fetch(`https://ntfy.sh/${encodeURIComponent(topic)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: rawBody,
        signal: controller.signal,
      }).finally(() => clearTimeout(timeout));
    } catch {
      // Local relay already delivered to connected clients
    }

    res.status(200).json(evt);
  });

  app.get('/api/relay/:topic/json', async (req, res) => {
    const topic = req.params.topic;
    if (!TOPIC_REGEX.test(topic)) {
      res.status(400).json({ error: 'Geçersiz kanal kimliği.' });
      return;
    }
    const since = typeof req.query.since === 'string' ? req.query.since : '12h';
    const localItems = pruneTopicHistory(topic);
    const mergedById = new Map<string, RelayStoredEvent>();
    for (const item of localItems) {
      mergedById.set(item.id, item);
    }

    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 5000);
      const upstream = await fetch(
        `https://ntfy.sh/${encodeURIComponent(topic)}/json?poll=1&since=${encodeURIComponent(since)}`,
        { signal: controller.signal }
      ).finally(() => clearTimeout(timeout));

      if (upstream.ok) {
        const text = await upstream.text();
        for (const line of text.split('\n')) {
          const trimmed = line.trim();
          if (!trimmed) continue;
          try {
            const parsed = JSON.parse(trimmed) as Partial<RelayStoredEvent>;
            if (parsed.event === 'message' && typeof parsed.message === 'string') {
              const env = JSON.parse(parsed.message) as { id?: string };
              const key = env?.id || parsed.id || `${parsed.time}-${mergedById.size}`;
              if (!mergedById.has(key)) {
                mergedById.set(key, {
                  id: key,
                  time: parsed.time || Math.floor(Date.now() / 1000),
                  event: 'message',
                  topic,
                  message: parsed.message,
                });
              }
            }
          } catch {
            // Skip malformed line
          }
        }
      }
    } catch {
      // Upstream unreachable; return local relay items cleanly
    }

    const sorted = Array.from(mergedById.values()).sort((a, b) => a.time - b.time);
    res.type('application/x-ndjson').send(sorted.map((item) => JSON.stringify(item)).join('\n'));
  });

  app.get('/api/relay/:topic/sse', (req, res) => {
    const topic = req.params.topic;
    if (!TOPIC_REGEX.test(topic)) {
      res.status(400).json({ error: 'Geçersiz kanal kimliği.' });
      return;
    }

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();
    res.write(': connected\n\n');

    let subs = relaySubscribers.get(topic);
    if (!subs) {
      subs = new Set();
      relaySubscribers.set(topic, subs);
    }
    subs.add(res);

    const seenIds = new Set<string>();
    const localItems = pruneTopicHistory(topic);
    for (const item of localItems) {
      seenIds.add(item.id);
      res.write(`data: ${JSON.stringify(item)}\n\n`);
    }

    const abortController = new AbortController();
    const since = typeof req.query.since === 'string' ? req.query.since : '12h';

    void (async () => {
      try {
        const upstream = await fetch(
          `https://ntfy.sh/${encodeURIComponent(topic)}/sse?since=${encodeURIComponent(since)}`,
          { signal: abortController.signal }
        );
        if (!upstream.ok || !upstream.body) return;
        const reader = upstream.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split('\n');
          buffer = lines.pop() ?? '';
          for (const line of lines) {
            if (!line.startsWith('data:')) continue;
            const jsonStr = line.slice(5).trim();
            if (!jsonStr) continue;
            try {
              const parsed = JSON.parse(jsonStr) as Partial<RelayStoredEvent>;
              if (parsed.event === 'message' && typeof parsed.message === 'string') {
                const env = JSON.parse(parsed.message) as { id?: string };
                const key = env?.id || parsed.id || '';
                if (key && seenIds.has(key)) continue;
                if (key) seenIds.add(key);
                res.write(`data: ${jsonStr}\n\n`);
              }
            } catch {
              // Ignore malformed upstream line
            }
          }
        }
      } catch {
        // Keep local SSE alive even if upstream ntfy.sh drops
      }
    })();

    const keepalive = setInterval(() => {
      try {
        res.write(': keepalive\n\n');
      } catch {
        // Ignore
      }
    }, 20000);

    req.on('close', () => {
      clearInterval(keepalive);
      abortController.abort();
      subs?.delete(res);
      if (subs && subs.size === 0) {
        relaySubscribers.delete(topic);
      }
    });
  });

  app.post('/api/chat', async (req, res) => {
    try {
      const { messages } = req.body as {
        messages?: Array<{ role: 'user' | 'assistant'; content: string }>;
      };

      if (!Array.isArray(messages) || messages.length === 0) {
        res.status(400).json({ error: 'Geçerli bir mesaj listesi gönderin.' });
        return;
      }

      const ai = getGeminiClient();
      if (!ai) {
        res.status(503).json({
          error: 'Yapay zeka servisi şu anda yapılandırılmamış. Lütfen Settings > Secrets bölümünden API anahtarını kontrol edin.',
        });
        return;
      }

      const contents = messages.slice(-12).map((msg) => ({
        role: msg.role === 'assistant' ? 'model' : 'user',
        parts: [{ text: String(msg.content ?? '').slice(0, 4000) }],
      }));

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents,
        config: {
          systemInstruction:
            'Sen Lampoff AI adlı yardımcı, net ve kibar bir yapay zeka asistanısın. Kullanıcının yazdığı dilde (genellikle Türkçe) kısa, doğru ve pratik yanıtlar ver. Gereksiz uzunluklardan kaçın.',
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        },
      });

      const reply = response.text?.trim() || 'Yanıt oluşturulamadı.';
      res.json({ reply });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Sunucu hatası oluştu.';
      const status =
        typeof err === 'object' && err !== null && 'status' in err && typeof (err as { status?: unknown }).status === 'number'
          ? (err as { status: number }).status
          : 500;
      res.status(status >= 400 && status < 600 ? status : 500).json({ error: message });
    }
  });

  if (!isProd) {
    app.get('/@vite/client', (_req, res) => {
      res.type('application/javascript').send(`
const sheetsMap = new Map();
export function updateStyle(id, content) {
  let style = sheetsMap.get(id);
  if (!style) {
    style = document.createElement('style');
    style.setAttribute('type', 'text/css');
    style.setAttribute('data-vite-dev-id', id);
    style.textContent = content;
    document.head.appendChild(style);
    sheetsMap.set(id, style);
  } else if (style.textContent !== content) {
    style.textContent = content;
  }
}
export function removeStyle(id) {
  const style = sheetsMap.get(id);
  if (style) {
    style.remove();
    sheetsMap.delete(id);
  }
}
export function createHotContext() {
  return {
    data: {},
    accept() {},
    acceptExports() {},
    dispose() {},
    prune() {},
    decline() {},
    invalidate() {},
    on() {},
    off() {},
    send() {},
  };
}
export function injectQuery(url) {
  return url;
}
export class ErrorOverlay extends HTMLElement {}
`);
    });

    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('/{*splat}', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Lampoff AI server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
