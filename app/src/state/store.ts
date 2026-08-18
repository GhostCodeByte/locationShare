import { create } from 'zustand';
import {
  identityTag,
  isPaused,
  retentionCutoff,
  type Geofence,
  type LocationFix,
  type PauseDuration,
  type RetentionPolicy,
  type SendModeConfig,
} from '@locshare/protocol';
import { pauseUntil as computePauseUntil } from '@locshare/protocol';
import { initCrypto } from '../crypto/sodiumProvider';
import { clearRootKey, clearDeviceToken, loadIdentity, wipeKeystore } from '../storage/keystore';
import {
  clearPairingSettings,
  getSettings,
  initSettings,
  resetSettings,
  updateSettings,
  type AppSettings,
  type MapColors,
  type ServerConfig,
} from '../storage/settings';
import {
  deleteFixes,
  deleteGeofence,
  initDatabase,
  listGeofences,
  pruneFixes,
  upsertGeofence,
  wipeDatabase,
} from '../storage/db';
import { sync, type ConnectionState, type PartnerState } from '../net/sync';
import { tracker, type TrackerState } from '../location/tracker';
import { initNotifications, hideForegroundNotification, notifySharingPaused } from '../notifications/notify';

export interface AppStore {
  ready: boolean;
  settings: AppSettings;
  identityTag: string | null;
  connection: ConnectionState;
  trackerState: TrackerState;
  partner: PartnerState;
  ownFix: LocationFix | null;
  geofences: Geofence[];
  lastError: string | null;

  init(): Promise<void>;
  refreshSettings(): void;
  setServer(config: ServerConfig): Promise<void>;
  setSendConfig(config: Partial<SendModeConfig>): Promise<void>;
  setRetention(policy: RetentionPolicy): Promise<void>;
  setColors(colors: Partial<MapColors>): void;
  setTheme(theme: AppSettings['theme']): void;
  togglePrivacyNotifications(value: boolean): void;

  sendNow(): Promise<{ ok: boolean; reason?: string }>;
  pause(duration: PauseDuration): Promise<void>;
  resume(): Promise<void>;

  reloadGeofences(): Promise<void>;
  saveGeofence(fence: Geofence): Promise<void>;
  removeGeofence(id: string): Promise<void>;

  deleteOwnTrack(): Promise<void>;
  deletePartnerTrack(): Promise<void>;
  deleteAllLocationData(): Promise<void>;
  unpair(): Promise<void>;
  factoryReset(): Promise<void>;
  clearError(): void;
}

export const useStore = create<AppStore>((set, get) => ({
  ready: false,
  settings: getSettings(),
  identityTag: null,
  connection: 'offline',
  trackerState: 'stopped',
  partner: sync.getPartner(),
  ownFix: null,
  geofences: [],
  lastError: null,

  async init() {
    await initCrypto();
    const settings = await initSettings();
    await initDatabase();
    await initNotifications();
    const identity = await loadIdentity();

    // Expired timed pause resumes automatically.
    if (settings.paused && settings.pausedUntil !== null && Date.now() >= settings.pausedUntil) {
      updateSettings({ paused: false, pausedUntil: null });
    }
    await pruneFixes(retentionCutoff(getSettings().retention));

    sync.subscribe({
      onConnection: (connection) => set({ connection }),
      onPartner: (partner) => set({ partner: { ...partner } }),
      onError: (lastError) => set({ lastError }),
    });
    tracker.subscribe({
      onState: (trackerState) => set({ trackerState }),
      onFix: (ownFix) => set({ ownFix }),
    });

    set({
      ready: true,
      settings: getSettings(),
      identityTag: identityTag(identity),
      geofences: await listGeofences(),
    });

    if (getSettings().server.baseUrl) {
      await sync.connect();
      sync.start();
    }
    if (getSettings().partnerDeviceId && !isPaused(getSettings())) {
      await tracker.start();
    }
  },

  refreshSettings() {
    set({ settings: { ...getSettings() } });
  },

  async setServer(config) {
    updateSettings({ server: config });
    get().refreshSettings();
    await sync.connect();
    sync.start();
  },

  async setSendConfig(config) {
    updateSettings({ send: { ...getSettings().send, ...config } });
    get().refreshSettings();
    if (tracker.getState() === 'running') await tracker.restart();
  },

  async setRetention(policy) {
    updateSettings({ retention: policy });
    get().refreshSettings();
    if (policy === 'never') await wipeLocalTracks();
    else await pruneFixes(retentionCutoff(policy));
  },

  setColors(colors) {
    updateSettings({ colors: { ...getSettings().colors, ...colors } });
    get().refreshSettings();
  },

  setTheme(theme) {
    updateSettings({ theme });
    get().refreshSettings();
  },

  togglePrivacyNotifications(value) {
    updateSettings({ privacyNotifications: value });
    get().refreshSettings();
  },

  async sendNow() {
    return tracker.sendNow();
  },

  async pause(duration) {
    const until = computePauseUntil(duration);
    await tracker.setPaused(true, until);
    get().refreshSettings();
    if (getSettings().notifySharingPaused) await notifySharingPaused(until);
    await hideForegroundNotification();
  },

  async resume() {
    await tracker.setPaused(false, null);
    get().refreshSettings();
  },

  async reloadGeofences() {
    set({ geofences: await listGeofences() });
  },

  async saveGeofence(fence) {
    await upsertGeofence(fence);
    await get().reloadGeofences();
  },

  async removeGeofence(id) {
    await deleteGeofence(id);
    await get().reloadGeofences();
  },

  async deleteOwnTrack() {
    await deleteFixes('me');
    set({ ownFix: null });
  },

  async deletePartnerTrack() {
    await deleteFixes('partner');
  },

  async deleteAllLocationData() {
    await wipeDatabase();
    set({ ownFix: null, geofences: await listGeofences() });
  },

  /**
   * Removes the pairing everywhere: relay link, root key, partner identity and
   * the partner's stored track. Reconnecting requires a brand new pairing with
   * a new code and a new safety number comparison.
   */
  async unpair() {
    await sync.sendUnpairNotice();
    await sync.getClient().unlink().catch(() => undefined);
    sync.stop();
    await tracker.stop();
    await clearRootKey();
    await deleteFixes('partner');
    clearPairingSettings();
    get().refreshSettings();
    set({ partner: { lastFix: null, lastSeenAt: null, sharing: 'unknown', pausedUntil: null, battery: null, charging: null } });
    await sync.connect();
  },

  /** Deletes every local secret and all data, then behaves like a fresh install. */
  async factoryReset() {
    await sync.getClient().deregister().catch(() => undefined);
    sync.stop();
    await tracker.stop();
    await wipeDatabase();
    await clearDeviceToken();
    await wipeKeystore();
    resetSettings();
    set({
      ready: false,
      settings: getSettings(),
      identityTag: null,
      connection: 'offline',
      partner: { lastFix: null, lastSeenAt: null, sharing: 'unknown', pausedUntil: null, battery: null, charging: null },
      ownFix: null,
      geofences: [],
    });
  },

  clearError() {
    set({ lastError: null });
  },
}));

async function wipeLocalTracks(): Promise<void> {
  await deleteFixes();
}
