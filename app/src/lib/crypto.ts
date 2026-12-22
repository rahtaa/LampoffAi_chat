export type PayloadType =
  | 'msg'
  | 'typing'
  | 'presence'
  | 'lamp'
  | 'pulse'
  | 'react'
  | 'ack'
  | 'wipe'
  | 'call-offer'
  | 'call-answer'
  | 'call-ice'
  | 'call-hangup'
  | 'call-reject'
  | 'call-hold'
  | 'del'
  | 'edit'
  | 'loc'
  | 'seen'
  | 'pin';

export interface DecryptedPayload {
  v: 1;
  id: string;
  t: PayloadType;
  s: string; // sender deviceId
  n: string; // sender display alias
  o?: string; // sender person code: devices linked to the same person share it
  nc?: 1; // call-offer that starts a new call (not a renegotiation inside a running one)
  nt?: 1; // notify: a person just wrote this message. Without it nothing may ring the other phone.
  p?: string; // platform tag
  b: string; // message body, SDP, or ICE JSON
  ts: number; // unix ms timestamp
  ttl?: number; // self-destruct seconds after view
  lampOn?: boolean; // shared lamp state
  online?: boolean; // explicit presence state inside secret channel
  targetId?: string; // target message id for reaction
  reaction?: string; // reaction emoji
  callId?: string; // voice call session identifier
  part?: number;
  total?: number;
  gid?: string;
  rt?: { id: string; n: string; x: string }; // reply: quoted message id, sender name, short text
}

export interface EncryptedEnvelope {
  v: 1;
  id: string;
  iv: string;
  ct: string;
  /** Plain hint for the phone apps' notifier while closed: m = message, l = lamp, c = call. */
  h?: 'm' | 'l' | 'c';
  /** Live-location update sealed with that share's own key (sent by the phone itself
   *  while the app is in the background); the value is the share id. */
  lk?: string;
  /** Sender's person code next to an 'm' or 'c' hint, so their own linked devices stay quiet. */
  o?: string;
}

export type ChannelMode = 'direct' | 'aes-qr' | 'ecdh' | 'manual';

export interface SessionCredentials {
  mode: ChannelMode;
  label: string;
  topicId: string;
  fingerprint: string;
  aesKey: CryptoKey;
}

export interface StoredEcdhKeyPair {
  publicJwk: JsonWebKey;
  privateJwk: JsonWebKey;
  publicCode: string; // LAMPOFF:ECDH:v1:<base64urlRaw65Bytes>
  shortId: string;
}

export interface ChannelConfig {
  mode: ChannelMode;
  label: string;
  topicId?: string;
  rawAesKeyB64?: string; // for aes-qr
  peerEcdhCode?: string; // for ecdh
  passphrase?: string; // for manual
}

// The old "direct" zero-code channel used a secret hardcoded in the public source,
// so anyone could read it. It was removed: a channel now needs pairing (ECDH / QR)
// or a strong shared passphrase.
export const MIN_PASSPHRASE_LENGTH = 12;

export function isWebCryptoAvailable(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.crypto !== 'undefined' &&
    typeof window.crypto.subtle !== 'undefined' &&
    typeof window.crypto.getRandomValues === 'function'
  );
}

export function generateRandomId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function toBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

function fromBase64(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function toBase64Url(bytes: Uint8Array): string {
  return toBase64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function fromBase64Url(b64url: string): Uint8Array {
  const padded = b64url.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((b64url.length + 3) % 4);
  return fromBase64(padded);
}

function toHex(buffer: ArrayBuffer): string {
  return Array.from(new Uint8Array(buffer), (b) => b.toString(16).padStart(2, '0')).join('');
}

async function computeFingerprint(material: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', material as BufferSource);
  const hex = toHex(digest).slice(0, 8).toUpperCase();
  return `${hex.slice(0, 4)}-${hex.slice(4, 8)}`;
}

// --- AES-256-GCM Direct Channel QR Pack ---

export async function createRandomAesChannelConfig(customTopic?: string): Promise<{
  config: ChannelConfig;
  qrString: string;
}> {
  if (!isWebCryptoAvailable()) {
    throw new Error('Web Crypto API kullanılamıyor.');
  }
  const keyBytes = new Uint8Array(32);
  crypto.getRandomValues(keyBytes);
  const rawAesKeyB64 = toBase64Url(keyBytes);

  let topicId = customTopic?.trim().replace(/[^a-zA-Z0-9_-]/g, '');
  if (!topicId) {
    const topicBytes = new Uint8Array(12);
    crypto.getRandomValues(topicBytes);
    topicId = `lo-${toHex(topicBytes.buffer)}`;
  }

  const qrString = `LAMPOFF:AES:v1:${topicId}:${rawAesKeyB64}`;
  return {
    config: {
      mode: 'aes-qr',
      label: `Kanal (${topicId.slice(0, 10)})`,
      topicId,
      rawAesKeyB64,
    },
    qrString,
  };
}

export function buildAesQrString(config: ChannelConfig): string | null {
  if (config.mode !== 'aes-qr' || !config.topicId || !config.rawAesKeyB64) return null;
  return `LAMPOFF:AES:v1:${config.topicId}:${config.rawAesKeyB64}`;
}

// --- True P2P ECDH (P-256) Key Exchange ---

export async function generateEcdhKeyPair(): Promise<StoredEcdhKeyPair> {
  if (!isWebCryptoAvailable()) {
    throw new Error('Web Crypto API kullanılamıyor.');
  }

  const keyPair = await crypto.subtle.generateKey(
    { name: 'ECDH', namedCurve: 'P-256' },
    true,
    ['deriveBits', 'deriveKey']
  );

  const publicJwk = await crypto.subtle.exportKey('jwk', keyPair.publicKey);
  const privateJwk = await crypto.subtle.exportKey('jwk', keyPair.privateKey);
  const rawPub = await crypto.subtle.exportKey('raw', keyPair.publicKey);
  const rawPubBytes = new Uint8Array(rawPub);
  const publicCode = `LAMPOFF:ECDH:v1:${toBase64Url(rawPubBytes)}`;
  const shortId = await computeFingerprint(rawPubBytes);

  return {
    publicJwk,
    privateJwk,
    publicCode,
    shortId,
  };
}

export async function deriveEcdhChannelCredentials(
  ownPrivateJwk: JsonWebKey,
  peerPublicCode: string
): Promise<SessionCredentials> {
  if (!isWebCryptoAvailable()) {
    throw new Error('Web Crypto API kullanılamıyor.');
  }

  const trimmed = peerPublicCode.trim();
  if (!trimmed.startsWith('LAMPOFF:ECDH:v1:')) {
    throw new Error('Geçersiz ECDH açık anahtar formatı.');
  }

  const b64 = trimmed.slice('LAMPOFF:ECDH:v1:'.length);
  const peerRaw = fromBase64Url(b64);
  if (peerRaw.length !== 65) {
    throw new Error('ECDH P-256 anahtar uzunluğu geçersiz.');
  }

  const privateKey = await crypto.subtle.importKey(
    'jwk',
    ownPrivateJwk,
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    ['deriveBits']
  );

  const peerPublicKey = await crypto.subtle.importKey(
    'raw',
    peerRaw as BufferSource,
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    []
  );

  const sharedBits = await crypto.subtle.deriveBits(
    { name: 'ECDH', public: peerPublicKey },
    privateKey,
    256
  );

  const sharedBytes = new Uint8Array(sharedBits);
  const encoder = new TextEncoder();

  // Derive deterministic ntfy.sh topic from ECDH shared secret
  const topicPrefix = encoder.encode('lampoff-ecdh-topic-v1:');
  const topicMaterial = new Uint8Array(topicPrefix.length + sharedBytes.length);
  topicMaterial.set(topicPrefix, 0);
  topicMaterial.set(sharedBytes, topicPrefix.length);
  const topicDigest = await crypto.subtle.digest('SHA-256', topicMaterial);
  const topicId = `lo-${toHex(topicDigest).slice(0, 24)}`;

  // Derive 256-bit AES-GCM key using HKDF-like SHA-256 key derivation over shared secret
  const hkdfKey = await crypto.subtle.importKey(
    'raw',
    sharedBytes,
    { name: 'HKDF' },
    false,
    ['deriveKey']
  );

  const aesKey = await crypto.subtle.deriveKey(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: encoder.encode(`lampoff-ecdh-aes256gcm:${topicId}`),
      info: encoder.encode('lampoff-p2p-e2e-v1'),
    },
    hkdfKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );

  const fingerprint = await computeFingerprint(sharedBytes);

  return {
    mode: 'ecdh',
    label: `Eşleşildi (${fingerprint})`,
    topicId,
    fingerprint,
    aesKey,
  };
}

// --- Parse Scanned QR or Pasted Connection String ---

export type ParsedQrPayload =
  | { kind: 'aes-channel'; topicId: string; rawAesKeyB64: string }
  | { kind: 'ecdh-peer'; peerCode: string }
  | { kind: 'ntfy-url'; topicId: string };

export function parseScannedQrPayload(rawText: string): ParsedQrPayload | null {
  const trimmed = rawText.trim();
  if (!trimmed) return null;

  if (trimmed.startsWith('LAMPOFF:AES:v1:')) {
    const rest = trimmed.slice('LAMPOFF:AES:v1:'.length);
    const sep = rest.indexOf(':');
    if (sep <= 0) return null;
    const topicId = rest.slice(0, sep).trim();
    const rawAesKeyB64 = rest.slice(sep + 1).trim();
    if (!topicId || rawAesKeyB64.length < 32) return null;
    return { kind: 'aes-channel', topicId, rawAesKeyB64 };
  }

  if (trimmed.startsWith('LAMPOFF:ECDH:v1:')) {
    const b64 = trimmed.slice('LAMPOFF:ECDH:v1:'.length).trim();
    if (b64.length < 60) return null;
    return { kind: 'ecdh-peer', peerCode: `LAMPOFF:ECDH:v1:${b64}` };
  }

  // Support standard ntfy.sh URLs (e.g. https://ntfy.sh/my-secret-topic)
  try {
    const url = new URL(trimmed);
    if (url.hostname === 'ntfy.sh' || url.hostname.endsWith('.ntfy.sh')) {
      const seg = url.pathname.replace(/^\/+/, '').split('/')[0];
      if (seg && /^[a-zA-Z0-9_-]{3,64}$/.test(seg)) {
        return { kind: 'ntfy-url', topicId: seg };
      }
    }
  } catch {
    // Not a URL
  }

  return null;
}

// --- Resolve Active ChannelConfig to SessionCredentials ---

export async function resolveChannelCredentials(
  config: ChannelConfig,
  ownEcdh?: StoredEcdhKeyPair | null
): Promise<SessionCredentials> {
  if (config.mode === 'direct') {
    throw new Error('Henüz eşleşme yok. "Eşleş" sekmesinden arkadaşınla eşleşin.');
  }

  if (!isWebCryptoAvailable()) {
    throw new Error('Web Crypto API kullanılamıyor.');
  }

  if (config.mode === 'aes-qr') {
    if (!config.topicId || !config.rawAesKeyB64) {
      throw new Error('AES-GCM kanal bilgisi eksik.');
    }
    const rawBytes = fromBase64Url(config.rawAesKeyB64);
    if (rawBytes.length !== 32) {
      throw new Error('AES-256 anahtarı 32 bayt olmalıdır.');
    }
    const aesKey = await crypto.subtle.importKey(
      'raw',
      rawBytes as BufferSource,
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt', 'decrypt']
    );
    const fingerprint = await computeFingerprint(rawBytes);
    return {
      mode: 'aes-qr',
      label: config.label || `AES Kanal (${fingerprint})`,
      topicId: config.topicId,
      fingerprint,
      aesKey,
    };
  }

  if (config.mode === 'ecdh') {
    if (!ownEcdh?.privateJwk || !config.peerEcdhCode) {
      throw new Error('Henüz eşleşme yok. "Eşleş" sekmesinden arkadaşınla eşleşin.');
    }
    return deriveEcdhChannelCredentials(ownEcdh.privateJwk, config.peerEcdhCode);
  }

  // Manual ntfy.sh topic + optional passphrase
  const topicId = (config.topicId || '').trim().replace(/[^a-zA-Z0-9_-]/g, '');
  if (topicId.length < 4) {
    throw new Error('ntfy.sh kanal adı en az 4 karakter olmalıdır.');
  }
  const passphrase = (config.passphrase || '').trim();
  if (passphrase.length < MIN_PASSPHRASE_LENGTH || passphrase === topicId) {
    throw new Error(`Ortak parola en az ${MIN_PASSPHRASE_LENGTH} karakter olmalı ve kanal adından farklı olmalı.`);
  }
  const encoder = new TextEncoder();
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    encoder.encode(passphrase),
    { name: 'PBKDF2' },
    false,
    ['deriveKey']
  );
  const aesKey = await crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: encoder.encode(`lampoff-manual-ntfy-v2:${topicId}`),
      iterations: 600000,
      hash: 'SHA-256',
    },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
  const fingerprint = await computeFingerprint(encoder.encode(`${topicId}:${passphrase}`));
  return {
    mode: 'manual',
    label: `ntfy/${topicId}`,
    topicId,
    fingerprint,
    aesKey,
  };
}

export async function encryptPayload(
  key: CryptoKey,
  payload: DecryptedPayload
): Promise<EncryptedEnvelope> {
  const iv = new Uint8Array(12);
  crypto.getRandomValues(iv);
  const encoded = new TextEncoder().encode(JSON.stringify(payload));
  const encryptedBuffer = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    encoded
  );

  const hint = payload.t === 'msg' ? (payload.nt && (!payload.part || payload.part === 1) ? 'm' : undefined) : payload.t === 'lamp' ? 'l' : payload.t === 'call-offer' && payload.nc && (!payload.part || payload.part === 1) ? 'c' : undefined;
  return {
    v: 1,
    id: payload.id,
    iv: toBase64(iv),
    ct: toBase64(new Uint8Array(encryptedBuffer)),
    ...(hint ? { h: hint } : {}),
    // Message or new call: only the other person's phones notify, not the sender's own.
    ...((hint === 'm' || hint === 'c') && payload.o ? { o: payload.o } : {}),
  };
}

/** Decrypts a live-location update sealed with the share's own key (base64, 32 bytes). */
export async function decryptWithShareKey(keyB64: string, envelope: unknown): Promise<DecryptedPayload | null> {
  try {
    const raw = fromBase64(keyB64);
    if (raw.length !== 32) return null;
    const key = await crypto.subtle.importKey('raw', raw as BufferSource, { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
    return await decryptPayload(key, envelope);
  } catch {
    return null;
  }
}

export function randomKeyB64(): string {
  const k = new Uint8Array(32);
  crypto.getRandomValues(k);
  return toBase64(k);
}

export async function decryptPayload(
  key: CryptoKey,
  envelope: unknown
): Promise<DecryptedPayload | null> {
  if (!envelope || typeof envelope !== 'object') return null;
  const candidate = envelope as Partial<EncryptedEnvelope>;
  if (
    candidate.v !== 1 ||
    typeof candidate.iv !== 'string' ||
    typeof candidate.ct !== 'string'
  ) {
    return null;
  }

  try {
    const iv = fromBase64(candidate.iv);
    const ct = fromBase64(candidate.ct);
    const decryptedBuffer = await crypto.subtle.decrypt(
      {
        name: 'AES-GCM',
        iv: iv as BufferSource,
      },
      key,
      ct as BufferSource
    );
    const text = new TextDecoder().decode(decryptedBuffer);
    const parsed = JSON.parse(text) as DecryptedPayload;
    if (
      parsed &&
      parsed.v === 1 &&
      typeof parsed.id === 'string' &&
      typeof parsed.s === 'string' &&
      typeof parsed.b === 'string' &&
      typeof parsed.ts === 'number'
    ) {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

export function detectPlatformLabel(): 'Android' | 'iPhone' | 'Mac' | 'Windows' | 'Web' {
  if (typeof navigator === 'undefined') return 'Web';
  const ua = navigator.userAgent || '';
  if (/android/i.test(ua)) return 'Android';
  if (/iphone|ipad|ipod/.test(ua.toLowerCase())) return 'iPhone';
  if (/macintosh|mac os x/i.test(ua)) return 'Mac';
  if (/windows/i.test(ua)) return 'Windows';
  return 'Web';
}

export function splitMessageForTransport(text: string, maxChunkBytes = 1400): string[] {
  const encoder = new TextEncoder();
  if (encoder.encode(text).length <= maxChunkBytes) {
    return [text];
  }

  const chunks: string[] = [];
  let current = '';
  for (const char of text) {
    const next = current + char;
    if (encoder.encode(next).length > maxChunkBytes) {
      if (current.length > 0) chunks.push(current);
      current = char;
    } else {
      current = next;
    }
  }
  if (current.length > 0) chunks.push(current);
  return chunks;
}
