import { AppState, Platform } from 'react-native';
import Geolocation, { type GeoPosition, type GeoError } from 'react-native-geolocation-service';
import {
  classifyMotion,
  decideSend,
  isPaused,
  retentionCutoff,
  type LocationFix,
} from '@locshare/protocol';
import { getSettings, updateSettings } from '../storage/settings';
import { insertFix, pruneFixes } from '../storage/db';
import { sync } from '../net/sync';
import { readBattery } from './battery';
import { hideForegroundNotification, showForegroundNotification } from '../notifications/notify';
import { currentPermissionLevel } from './permissions';

export type TrackerState = 'stopped' | 'running' | 'paused' | 'no-permission';

export interface TrackerListener {
  onState?(state: TrackerState): void;
  onFix?(fix: LocationFix, sent: boolean): void;
}

/**
 * Samples the OS location stream and applies the send policy from
 * `@locshare/protocol`. Everything that leaves this class is already
 * encrypted by the sync engine.
 */
class Tracker {
  private watchId: number | null = null;
  private state: TrackerState = 'stopped';
  private listeners = new Set<TrackerListener>();
  private lastSent: LocationFix | null = null;
  private lastSentAt: number | null = null;
  private lastFix: LocationFix | null = null;
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;

  subscribe(listener: TrackerListener): () => void {
    this.listeners.add(listener);
    listener.onState?.(this.state);
    return () => this.listeners.delete(listener);
  }

  getState(): TrackerState {
    return this.state;
  }

  getLastFix(): LocationFix | null {
    return this.lastFix;
  }

  private setState(state: TrackerState): void {
    if (this.state === state) return;
    this.state = state;
    for (const l of this.listeners) l.onState?.(state);
  }

  async start(): Promise<void> {
    if (this.watchId !== null) return;

    const level = await currentPermissionLevel();
    if (level === 'denied') {
      this.setState('no-permission');
      return;
    }

    const settings = getSettings();
    if (isPaused({ paused: settings.paused, pausedUntil: settings.pausedUntil })) {
      this.setState('paused');
      await hideForegroundNotification();
      return;
    }

    this.watchId = Geolocation.watchPosition(
      (position) => void this.onPosition(position),
      (error) => this.onError(error),
      {
        accuracy: { android: 'high', ios: 'best' },
        enableHighAccuracy: true,
        distanceFilter: settings.send.mode === 'movement' ? Math.min(100, settings.send.movementThresholdM) : 10,
        interval: Math.max(10_000, settings.send.minIntervalSeconds * 1000),
        fastestInterval: 10_000,
        // Android foreground service is provided by notifee; iOS needs the
        // background indicator so the user always sees that tracking is on.
        showsBackgroundLocationIndicator: true,
        forceRequestLocation: false,
        showLocationDialog: true,
        useSignificantChanges: false,
      },
    );

    this.setState('running');
    await showForegroundNotification(this.foregroundText());
    this.startHeartbeat();
  }

  async stop(): Promise<void> {
    if (this.watchId !== null) {
      Geolocation.clearWatch(this.watchId);
      this.watchId = null;
    }
    this.stopHeartbeat();
    await hideForegroundNotification();
    this.setState('stopped');
  }

  /** Restarts the watcher so a changed send mode takes effect immediately. */
  async restart(): Promise<void> {
    await this.stop();
    await this.start();
  }

  private startHeartbeat(): void {
    this.stopHeartbeat();
    // Keeps the peer's "partner offline" detection accurate while standing
    // still, at a cost of one tiny encrypted message every 15 minutes.
    this.heartbeatTimer = setInterval(
      () => {
        void (async () => {
          const settings = getSettings();
          if (isPaused({ paused: settings.paused, pausedUntil: settings.pausedUntil })) return;
          const battery = await readBattery();
          await sync.sendHeartbeat(battery.level, battery.charging);
        })();
      },
      15 * 60 * 1000,
    );
  }

  private stopHeartbeat(): void {
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
    this.heartbeatTimer = null;
  }

  private foregroundText(): string {
    const settings = getSettings();
    const mode = {
      interval: `alle ${Math.round(settings.send.intervalSeconds / 60)} min`,
      movement: 'bei Bewegung',
      manual: 'nur manuell',
      smart: 'Smart-Modus',
    }[settings.send.mode];
    return `Aktiv (${mode})`;
  }

  private async toFix(position: GeoPosition, manual = false): Promise<LocationFix> {
    const battery = await readBattery();
    const c = position.coords;
    return {
      lat: c.latitude,
      lon: c.longitude,
      ts: position.timestamp ?? Date.now(),
      acc: c.accuracy ?? 9999,
      speed: c.speed ?? null,
      heading: c.heading ?? null,
      alt: c.altitude ?? null,
      altAcc: (c as { altitudeAccuracy?: number }).altitudeAccuracy ?? null,
      battery: battery.level,
      charging: battery.charging,
      motion: classifyMotion(c.speed),
      manual,
    };
  }

  private async onPosition(position: GeoPosition, manual = false): Promise<void> {
    const settings = getSettings();
    const fix = await this.toFix(position, manual);
    this.lastFix = fix;

    const battery = await readBattery();
    const decision = decideSend({
      config: settings.send,
      now: Date.now(),
      fix,
      lastSent: this.lastSent,
      lastSentAt: this.lastSentAt,
      batteryLevel: battery.level,
      charging: battery.charging,
      paused: isPaused({ paused: settings.paused, pausedUntil: settings.pausedUntil }),
      manual,
    });

    if (settings.retention !== 'never') {
      await insertFix('me', fix);
      await pruneFixes(retentionCutoff(settings.retention));
    }

    // Own geofences are evaluated locally on every fix, independent of upload.
    await sync.runGeofences('me', fix);

    let sent = false;
    if (decision.send) {
      sent = await sync.sendFix(fix);
      this.lastSent = fix;
      this.lastSentAt = Date.now();
    }

    for (const l of this.listeners) l.onFix?.(fix, sent);
  }

  /** "Standort jetzt senden" - one high accuracy fix, uploaded immediately. */
  async sendNow(): Promise<{ ok: boolean; reason?: string }> {
    const settings = getSettings();
    if (isPaused({ paused: settings.paused, pausedUntil: settings.pausedUntil })) {
      return { ok: false, reason: 'Standortfreigabe ist pausiert.' };
    }
    const level = await currentPermissionLevel();
    if (level === 'denied') return { ok: false, reason: 'Keine Standortberechtigung.' };

    return new Promise((resolve) => {
      Geolocation.getCurrentPosition(
        (position) => {
          void (async () => {
            await this.onPosition(position, true);
            resolve({ ok: true });
          })();
        },
        (error) => resolve({ ok: false, reason: error.message }),
        { enableHighAccuracy: true, timeout: 30_000, maximumAge: 0, forceRequestLocation: true },
      );
    });
  }

  private onError(error: GeoError): void {
    if (error.code === 1) this.setState('no-permission');
  }

  /** Applies a pause and informs the partner explicitly. */
  async setPaused(paused: boolean, until: number | null): Promise<void> {
    updateSettings({ paused, pausedUntil: until });
    const battery = await readBattery();
    await sync.sendStatus({
      sharing: paused ? 'paused' : 'active',
      pausedUntil: until,
      reason: paused ? 'manual' : null,
      battery: battery.level,
      charging: battery.charging,
    });
    if (paused) {
      await this.stop();
      this.setState('paused');
    } else {
      await this.start();
    }
  }
}

export const tracker = new Tracker();

/** Resume tracking when the app returns to the foreground after a crash/kill. */
AppState.addEventListener('change', (next) => {
  if (next !== 'active') return;
  const settings = getSettings();
  if (isPaused({ paused: settings.paused, pausedUntil: settings.pausedUntil })) return;
  if (tracker.getState() === 'stopped' && Platform.OS !== 'web') void tracker.start();
});
