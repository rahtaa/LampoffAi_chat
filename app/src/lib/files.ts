// Encrypted file transfer through our own server (Cloudflare Worker).
// The file is encrypted on the device with a fresh random AES-256-GCM key, uploaded in
// 512 KB pieces, and only the file id + key travel inside the (already end-to-end
// encrypted) chat message. The server stores unreadable bytes and deletes them after 7 days.
import { RELAY_URL } from './config';

export const FILE_MARKER = '[[lpfile]]';
export const MAX_FILE_BYTES = 30 * 1024 * 1024;
const CHUNK = 512 * 1024;

export interface FileMeta {
  id: string; // random file id on the server
  k: string; // base64url AES key
  name: string;
  size: number;
  mime: string;
  n: number; // number of pieces
  d?: number; // voice message length in ms
  vo?: number; // 1 = voice message (shown as a player)
}

const b64url = (buf: ArrayBuffer | Uint8Array): string => {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let s = '';
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};
const fromB64url = (s: string): Uint8Array<ArrayBuffer> => {
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/'));
  const out = new Uint8Array(new ArrayBuffer(bin.length));
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
};

export function fileTransferAvailable(): boolean {
  return Boolean(RELAY_URL);
}

export function encodeFileMessage(meta: FileMeta): string {
  return FILE_MARKER + JSON.stringify(meta);
}

export function parseFileMessage(body: string): FileMeta | null {
  if (!body.startsWith(FILE_MARKER)) return null;
  try {
    const m = JSON.parse(body.slice(FILE_MARKER.length)) as FileMeta;
    if (
      typeof m.id === 'string' && /^[A-Za-z0-9_-]{16,64}$/.test(m.id) &&
      typeof m.k === 'string' && typeof m.name === 'string' &&
      typeof m.size === 'number' && typeof m.n === 'number' && m.n > 0 && m.n <= 64
    ) {
      return { ...m, mime: typeof m.mime === 'string' ? m.mime : 'application/octet-stream' };
    }
  } catch {
    // not a file message
  }
  return null;
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

const aad = (id: string, i: number) => new TextEncoder().encode(`${id}:${i}`);

export async function uploadEncryptedFile(
  file: File,
  onProgress?: (fraction: number) => void
): Promise<FileMeta> {
  if (!RELAY_URL) throw new Error('Dosya gönderimi için LampOff sunucusu gerekli.');
  if (file.size === 0) throw new Error('Dosya boş.');
  if (file.size > MAX_FILE_BYTES) {
    throw new Error(`Dosya çok büyük (en çok ${formatBytes(MAX_FILE_BYTES)}).`);
  }
  const rawKey = crypto.getRandomValues(new Uint8Array(32));
  const key = await crypto.subtle.importKey('raw', rawKey, 'AES-GCM', false, ['encrypt']);
  const id = b64url(crypto.getRandomValues(new Uint8Array(18)));
  const n = Math.max(1, Math.ceil(file.size / CHUNK));
  for (let i = 0; i < n; i++) {
    const plain = await file.slice(i * CHUNK, (i + 1) * CHUNK).arrayBuffer();
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: aad(id, i) }, key, plain);
    const body = new Uint8Array(12 + ct.byteLength);
    body.set(iv, 0);
    body.set(new Uint8Array(ct), 12);
    let lastErr: unknown = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const r = await fetch(`${RELAY_URL}/f/${id}/${i}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/octet-stream' },
          body,
        });
        if (!r.ok) throw new Error(`sunucu cevabı ${r.status}`);
        lastErr = null;
        break;
      } catch (e) {
        lastErr = e;
        await new Promise((res) => setTimeout(res, 1200 * (attempt + 1)));
      }
    }
    if (lastErr) {
      throw new Error(`Dosya yüklenemedi (${lastErr instanceof Error ? lastErr.message : String(lastErr)}).`);
    }
    onProgress?.((i + 1) / n);
  }
  return { id, k: b64url(rawKey), name: file.name || 'dosya', size: file.size, mime: file.type || 'application/octet-stream', n };
}

export async function downloadEncryptedFile(
  meta: FileMeta,
  onProgress?: (fraction: number) => void
): Promise<Blob> {
  if (!RELAY_URL) throw new Error('Dosya almak için LampOff sunucusu gerekli.');
  const key = await crypto.subtle.importKey('raw', fromB64url(meta.k), 'AES-GCM', false, ['decrypt']);
  const parts: ArrayBuffer[] = [];
  for (let i = 0; i < meta.n; i++) {
    const r = await fetch(`${RELAY_URL}/f/${meta.id}/${i}`, { cache: 'no-store' });
    if (r.status === 404) throw new Error('Dosya sunucuda yok (7 günden eski olabilir).');
    if (!r.ok) throw new Error(`Dosya indirilemedi (sunucu cevabı ${r.status}).`);
    const buf = new Uint8Array(await r.arrayBuffer());
    try {
      parts.push(
        await crypto.subtle.decrypt(
          { name: 'AES-GCM', iv: buf.slice(0, 12), additionalData: aad(meta.id, i) },
          key,
          buf.slice(12)
        )
      );
    } catch {
      throw new Error('Dosya çözülemedi (bozuk ya da değiştirilmiş).');
    }
    onProgress?.((i + 1) / meta.n);
  }
  return new Blob(parts, { type: meta.mime });
}

interface NativeBridge {
  saveFile?: (base64: string, name: string, mime: string) => string;
}

const blobToBase64 = (blob: Blob): Promise<string> =>
  new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => resolve(String(fr.result).split(',')[1] || '');
    fr.onerror = () => reject(fr.error);
    fr.readAsDataURL(blob);
  });

/** Saves a received file: Android app bridge, iPhone share sheet, or a normal download. */
export async function saveReceivedFile(blob: Blob, name: string): Promise<string> {
  const safeName = name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').slice(0, 120) || 'dosya';
  const native = (window as unknown as { LampoffNative?: NativeBridge }).LampoffNative;
  if (native?.saveFile) {
    const res = native.saveFile(await blobToBase64(blob), safeName, blob.type || 'application/octet-stream');
    if (res && res.startsWith('ok')) return 'İndirilenler klasörüne kaydedildi.';
    throw new Error(res || 'Dosya kaydedilemedi.');
  }
  const isNativeIos = Boolean(
    (window as unknown as { Capacitor?: { getPlatform?: () => string } }).Capacitor?.getPlatform?.() === 'ios'
  );
  const isIos = isNativeIos || /iphone|ipad|ipod/i.test(navigator.userAgent);
  if (isIos && typeof navigator.share === 'function') {
    const file = new File([blob], safeName, { type: blob.type });
    if (!navigator.canShare || navigator.canShare({ files: [file] })) {
      await navigator.share({ files: [file] });
      return 'Paylaşım menüsünden "Dosyalara Kaydet" seçebilirsiniz.';
    }
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = safeName;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 60000);
  return 'Dosya indirildi.';
}
