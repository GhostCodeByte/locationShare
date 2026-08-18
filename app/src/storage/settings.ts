import { MMKV } from 'react-native-mmkv';
import {
  defaultSendModeConfig,
  DEFAULT_RETENTION,
  type RetentionPolicy,
  type SendModeConfig,
} from '@locshare/protocol';
import { loadDatabaseKey } from './keystore';

/**
 * Non-secret but still private preferences (server address, colours, retention
 * policy...). The store itself is encrypted with a key from the OS keystore so
 * that a stolen unlocked-at-rest backup does not reveal which relay is used.
 */

export interface ServerConfig {
  /** Full base URL, e.g. https://relay.example.org or https://192.168.1.50:8443 */
  baseUrl: string;
  /** SHA-256 certificate fingerprints accepted for this host (pinning). */
  pinnedFingerprints: string[];
  /** Explicit opt-in required before plain HTTP is used (VPN-only escape hatch). */
  allowInsecureHttp: boolean;
}

export interface MapColors {
  me: string;
  partner: string;
  meRoute: string;
  partnerRoute: string;
}

export interface AppSettings {
  server: ServerConfig;
  send: SendModeConfig;
  retention: RetentionPolicy;
  colors: MapColors;
  theme: 'system' | 'light' | 'dark';
  /** Hide place names on the lock screen. */
  privacyNotifications: boolean;
  notifyPartnerOffline: boolean;
  partnerOfflineMinutes: number;
  notifyServerUnreachable: boolean;
  notifySharingPaused: boolean;
  /** Local sharing pause state; mirrored to the partner as a status message. */
  paused: boolean;
  pausedUntil: number | null;
  /** Persisted so the safety number can be shown again later. */
  safetyNumber: string | null;
  sasEmoji: string[];
  partnerDeviceId: string | null;
  partnerSignPk: string | null;
  partnerKxPk: string | null;
  /** true when we hold the lexicographically lower signing key. */
  isLow: boolean;
  deviceId: string | null;
  /** Monotonic per-device send counter for replay protection. */
  sendCounter: number;
  /** Persisted anti-replay window for the partner. */
  replayHighest: number;
  replayBitmap: string;
  units: 'metric' | 'imperial';
}

export const defaultSettings: AppSettings = {
  server: { baseUrl: '', pinnedFingerprints: [], allowInsecureHttp: false },
  send: defaultSendModeConfig,
  retention: DEFAULT_RETENTION,
  colors: { me: '#2f80ed', partner: '#eb5757', meRoute: '#2f80ed', partnerRoute: '#eb5757' },
  theme: 'system',
  privacyNotifications: false,
  notifyPartnerOffline: true,
  partnerOfflineMinutes: 60,
  notifyServerUnreachable: true,
  notifySharingPaused: true,
  paused: false,
  pausedUntil: null,
  safetyNumber: null,
  sasEmoji: [],
  partnerDeviceId: null,
  partnerSignPk: null,
  partnerKxPk: null,
  isLow: false,
  deviceId: null,
  sendCounter: 0,
  replayHighest: 0,
  replayBitmap: '0',
  units: 'metric',
};

const KEY = 'settings.v1';

let storage: MMKV | null = null;
let cache: AppSettings = defaultSettings;

export async function initSettings(): Promise<AppSettings> {
  if (storage) return cache;
  // MMKV accepts at most 16 bytes of key material.
  const encryptionKey = (await loadDatabaseKey()).slice(0, 16);
  storage = new MMKV({ id: 'locationshare', encryptionKey });
  const raw = storage.getString(KEY);
  cache = raw ? mergeDefaults(JSON.parse(raw) as Partial<AppSettings>) : defaultSettings;
  return cache;
}

function mergeDefaults(partial: Partial<AppSettings>): AppSettings {
  return {
    ...defaultSettings,
    ...partial,
    server: { ...defaultSettings.server, ...(partial.server ?? {}) },
    send: { ...defaultSettings.send, ...(partial.send ?? {}) },
    colors: { ...defaultSettings.colors, ...(partial.colors ?? {}) },
  };
}

export function getSettings(): AppSettings {
  return cache;
}

export function updateSettings(patch: Partial<AppSettings>): AppSettings {
  cache = mergeDefaults({ ...cache, ...patch });
  storage?.set(KEY, JSON.stringify(cache));
  return cache;
}

/** Increments and persists the send counter atomically enough for our purposes. */
export function nextSendCounter(): number {
  const next = cache.sendCounter + 1;
  updateSettings({ sendCounter: next });
  return next;
}

export function clearPairingSettings(): void {
  updateSettings({
    safetyNumber: null,
    sasEmoji: [],
    partnerDeviceId: null,
    partnerSignPk: null,
    partnerKxPk: null,
    isLow: false,
    replayHighest: 0,
    replayBitmap: '0',
    sendCounter: 0,
  });
}

export function resetSettings(): void {
  cache = defaultSettings;
  storage?.delete(KEY);
}
