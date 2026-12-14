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
  status?: 'sending' | 'sent' | 'failed';
  kind?: 'msg' | 'pulse';
  ttl?: number; // seconds
  expiresAt?: number; // unix ms
  reactions?: Record<string, string>; // senderId -> emoji
}

export interface VaultPreferences {
  deviceId: string;
  alias: string;
  autoPurge12h: boolean;
  lampOn: boolean;
  channel: ChannelConfig;
  ecdhKeyPair?: StoredEcdhKeyPair;
}

const COVER_KEY = 'lampoff_assistant_threads_v1';
const THEME_KEY = 'lampoff_theme_pref_v1';
const VAULT_PREFS_KEY = 'lampoff_model_calibration_v3';
const VAULT_MSG_PREFIX = 'lampoff_ctx_cache_';

const TWELVE_HOURS_MS = 12 * 60 * 60 * 1000;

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
      return {
        deviceId: typeof parsed.deviceId === 'string' && parsed.deviceId ? parsed.deviceId : generateRandomId(),
        alias: typeof parsed.alias === 'string' && parsed.alias ? parsed.alias : detectPlatformLabel(),
        autoPurge12h: typeof parsed.autoPurge12h === 'boolean' ? parsed.autoPurge12h : true,
        lampOn: typeof parsed.lampOn === 'boolean' ? parsed.lampOn : false,
        channel:
          parsed.channel && typeof parsed.channel === 'object' && parsed.channel.mode
            ? parsed.channel
            : { mode: 'direct', label: 'Otomatik Ortak Kanal' },
        ecdhKeyPair: parsed.ecdhKeyPair,
      };
    }
  } catch {
    // Fallback
  }

  const defaults: VaultPreferences = {
    deviceId: generateRandomId(),
    alias: detectPlatformLabel(),
    autoPurge12h: true,
    lampOn: false,
    channel: { mode: 'direct', label: 'Otomatik Ortak Kanal' },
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

export function loadTopicMessages(topicId: string, autoPurge12h: boolean): SecretMessageItem[] {
  try {
    const raw = localStorage.getItem(`${VAULT_MSG_PREFIX}${topicId}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const now = Date.now();
    const filtered = (parsed as SecretMessageItem[]).filter((item) => {
      if (!item || typeof item.id !== 'string' || typeof item.body !== 'string') return false;
      if (item.expiresAt && now >= item.expiresAt) return false;
      if (autoPurge12h && now - item.timestamp > TWELVE_HOURS_MS) return false;
      return true;
    });
    return filtered.sort((a, b) => a.timestamp - b.timestamp);
  } catch {
    return [];
  }
}

export function saveTopicMessages(topicId: string, messages: SecretMessageItem[]): void {
  try {
    localStorage.setItem(`${VAULT_MSG_PREFIX}${topicId}`, JSON.stringify(messages.slice(-200)));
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
