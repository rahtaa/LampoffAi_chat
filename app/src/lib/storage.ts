import { ChannelConfig, StoredEcdhKeyPair, detectPlatformLabel, generateRandomId } from './crypto';

export interface CoverChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  createdAt: number;
}

export interface SecretMessageItem {
  id: string;
  senderId: string;
  senderAlias: string;
  platform?: string;
  body: string;
  timestamp: number;
  isOwn: boolean;
  status?: 'sending' | 'sent' | 'failed' | 'delivered' | 'seen';
  pinnedAt?: number; // pinned for both sides (0/undefined = not pinned)
  starred?: boolean; // starred on this device only
  seenSent?: boolean; // peer message: we already told the sender we saw it
  lastError?: string; // why the last send attempt failed (own messages)
  lastPublishedAt?: number; // unix ms of the last successful publish (own messages)
  kind?: 'msg' | 'pulse';
  ttl?: number; // seconds
  expiresAt?: number; // unix ms
  reactions?: Record<string, string>; // senderId -> emoji
  deleted?: boolean; // shown as "Bu mesaj silindi"
  editedAt?: number; // unix ms of the last edit
  replyTo?: { id: string; n: string; x: string }; // quoted message (swipe to reply)
}

export interface PrivacyCurtainConfig {
  enabled: boolean;
  lockOnBackground: boolean;
  lockOnWindowBlur: boolean;
  inactivitySeconds: number; // 0 = disabled, otherwise 5..3600
  lockAction: 'curtain' | 'disguise';
  pinCode: string; // optional unlock PIN
}

export interface VaultPreferences {
  deviceId: string;
  alias: string;
  autoPurgeMinutes: number; // 0 = disabled (manual only), otherwise 1..43200 minutes
  lampOn: boolean;
  channel: ChannelConfig;
  ecdhKeyPair?: StoredEcdhKeyPair;
  privacyCurtain: PrivacyCurtainConfig;
}

const COVER_KEY = 'lampoff_assistant_threads_v1';
const THEME_KEY = 'lampoff_theme_pref_v1';
const VAULT_PREFS_KEY = 'lampoff_model_calibration_v3';
const VAULT_MSG_PREFIX = 'lampoff_ctx_cache_';

export const DEFAULT_PRIVACY_CURTAIN: PrivacyCurtainConfig = {
  enabled: true,
  lockOnBackground: true,
  lockOnWindowBlur: false,
  inactivitySeconds: 45,
  lockAction: 'curtain',
  pinCode: '',
};

export function loadThemePreference(): 'light' | 'dark' {
  try {
    const val = localStorage.getItem(THEME_KEY);
    if (val === 'dark' || val === 'light') return val;
  } catch {
    // Ignore storage error
  }
  return 'dark';
}

export function saveThemePreference(theme: 'light' | 'dark'): void {
  try {
    localStorage.setItem(THEME_KEY, theme);
  } catch {
    // Ignore storage error
  }
}

export function loadCoverMessages(): CoverChatMessage[] {
  try {
    const raw = localStorage.getItem(COVER_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveCoverMessages(messages: CoverChatMessage[]): void {
  try {
    localStorage.setItem(COVER_KEY, JSON.stringify(messages.slice(-40)));
  } catch {
    // Ignore storage error
  }
}

export function loadVaultPreferences(): VaultPreferences {
  try {
    const raw = localStorage.getItem(VAULT_PREFS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<VaultPreferences>;
      const rawCurtain = parsed.privacyCurtain;
      const privacyCurtain: PrivacyCurtainConfig = {
        enabled:
          typeof rawCurtain?.enabled === 'boolean'
            ? rawCurtain.enabled
            : DEFAULT_PRIVACY_CURTAIN.enabled,
        lockOnBackground:
          typeof rawCurtain?.lockOnBackground === 'boolean'
            ? rawCurtain.lockOnBackground
            : DEFAULT_PRIVACY_CURTAIN.lockOnBackground,
        lockOnWindowBlur:
          typeof rawCurtain?.lockOnWindowBlur === 'boolean'
            ? rawCurtain.lockOnWindowBlur
            : DEFAULT_PRIVACY_CURTAIN.lockOnWindowBlur,
        inactivitySeconds:
          typeof rawCurtain?.inactivitySeconds === 'number' &&
          rawCurtain.inactivitySeconds >= 0 &&
          rawCurtain.inactivitySeconds <= 3600
            ? Math.round(rawCurtain.inactivitySeconds)
            : DEFAULT_PRIVACY_CURTAIN.inactivitySeconds,
        lockAction:
          rawCurtain?.lockAction === 'disguise' || rawCurtain?.lockAction === 'curtain'
            ? rawCurtain.lockAction
            : DEFAULT_PRIVACY_CURTAIN.lockAction,
        pinCode: typeof rawCurtain?.pinCode === 'string' ? rawCurtain.pinCode.slice(0, 16) : '',
      };

      return {
        deviceId:
          typeof parsed.deviceId === 'string' && parsed.deviceId
            ? parsed.deviceId
            : generateRandomId(),
        alias:
          typeof parsed.alias === 'string' && parsed.alias
            ? parsed.alias
            : detectPlatformLabel(),
        autoPurgeMinutes:
          typeof parsed.autoPurgeMinutes === 'number' &&
          parsed.autoPurgeMinutes >= 0 &&
          parsed.autoPurgeMinutes <= 43200
            ? Math.round(parsed.autoPurgeMinutes)
            : 0,
        lampOn: typeof parsed.lampOn === 'boolean' ? parsed.lampOn : false,
        channel:
          parsed.channel &&
          typeof parsed.channel === 'object' &&
          parsed.channel.mode &&
          parsed.channel.mode !== 'direct'
            ? parsed.channel
            : { mode: 'ecdh', label: 'Eşleşme bekleniyor' },
        ecdhKeyPair: parsed.ecdhKeyPair,
        privacyCurtain,
      };
    }
  } catch {
    // Fallback
  }

  const defaults: VaultPreferences = {
    deviceId: generateRandomId(),
    alias: detectPlatformLabel(),
    autoPurgeMinutes: 0,
    lampOn: false,
    channel: { mode: 'ecdh', label: 'Eşleşme bekleniyor' },
    privacyCurtain: { ...DEFAULT_PRIVACY_CURTAIN },
  };
  saveVaultPreferences(defaults);
  return defaults;
}

export function saveVaultPreferences(prefs: VaultPreferences): void {
  try {
    localStorage.setItem(VAULT_PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore
  }
}

export function loadTopicMessages(topicId: string, autoPurgeMinutes: number): SecretMessageItem[] {
  try {
    const raw = localStorage.getItem(`${VAULT_MSG_PREFIX}${topicId}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const now = Date.now();
    const purgeMs = autoPurgeMinutes > 0 ? autoPurgeMinutes * 60 * 1000 : 0;
    const burned: string[] = [];
    const filtered = (parsed as SecretMessageItem[]).filter((item) => {
      if (!item || typeof item.id !== 'string' || typeof item.body !== 'string') return false;
      if (item.kind === 'pulse') return false;
      if (item.expiresAt && now >= item.expiresAt) {
        burned.push(item.id);
        return false;
      }
      if (purgeMs > 0 && now - item.timestamp > purgeMs) return false;
      return true;
    });
    markGone(topicId, burned);
    return filtered.sort((a, b) => a.timestamp - b.timestamp);
  } catch {
    return [];
  }
}

export function saveTopicMessages(topicId: string, messages: SecretMessageItem[]): void {
  try {
    localStorage.setItem(`${VAULT_MSG_PREFIX}${topicId}`, JSON.stringify(messages.slice(-500)));
  } catch {
    // Ignore
  }
}

export function clearTopicMessages(topicId: string): void {
  try {
    localStorage.removeItem(`${VAULT_MSG_PREFIX}${topicId}`);
  } catch {
    // Ignore
  }
}

const VAULT_CUT_PREFIX = 'lampoff_ctx_cut_';

/**
 * Messages sent at or before this time were deleted and must never come back.
 * Without senderId: everything on this device ("bende temizle").
 * With senderId: only that sender's messages ("herkesten sil").
 */
export function getClearedAt(topicId: string, senderId?: string): number {
  try {
    const key = senderId ? `${VAULT_CUT_PREFIX}${topicId}:${senderId}` : `${VAULT_CUT_PREFIX}${topicId}`;
    return Number(localStorage.getItem(key)) || 0;
  } catch {
    return 0;
  }
}

export function setClearedAt(topicId: string, ts: number, senderId?: string): void {
  try {
    const key = senderId ? `${VAULT_CUT_PREFIX}${topicId}:${senderId}` : `${VAULT_CUT_PREFIX}${topicId}`;
    if (ts > (Number(localStorage.getItem(key)) || 0)) localStorage.setItem(key, String(ts));
  } catch {
    // Ignore
  }
}

export function wipeAllVaultData(): void {
  try {
    const keysToDelete: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && (k === VAULT_PREFS_KEY || k.startsWith(VAULT_MSG_PREFIX))) {
        keysToDelete.push(k);
      }
    }
    for (const k of keysToDelete) {
      localStorage.removeItem(k);
    }
  } catch {
    // Ignore
  }
}

// Ids this device must never take back from the relay's 12 h history: burned
// (self-destruct) messages and reaction events already applied. Kept per room in
// localStorage, so a reload / app restart does not bring a burned message back or
// toggle a reaction off again. Entries older than 2 days are dropped.
const GONE_KEEP_MS = 2 * 24 * 60 * 60 * 1000;
const goneKey = (topicId: string) => `lampoff_gone_${topicId}`;
const goneCache = new Map<string, Record<string, number>>();

function loadGone(topicId: string): Record<string, number> {
  const cached = goneCache.get(topicId);
  if (cached) return cached;
  let map: Record<string, number> = {};
  try {
    const raw = JSON.parse(localStorage.getItem(goneKey(topicId)) || '{}');
    if (raw && typeof raw === 'object') map = raw as Record<string, number>;
  } catch {
    map = {};
  }
  goneCache.set(topicId, map);
  return map;
}

export function isGone(topicId: string, id: string): boolean {
  return Boolean(loadGone(topicId)[id]);
}

export function markGone(topicId: string, ids: string[]): void {
  if (ids.length === 0) return;
  const map = loadGone(topicId);
  const now = Date.now();
  for (const id of ids) map[id] = now;
  for (const k of Object.keys(map)) if (now - map[k] > GONE_KEEP_MS) delete map[k];
  try {
    localStorage.setItem(goneKey(topicId), JSON.stringify(map));
  } catch {
    // storage full: the in-memory copy still protects this session
  }
}
