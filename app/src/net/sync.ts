import {
  checkReplay,
  evaluateGeofences,
  isPayload,
  isPaused,
  openMessage,
  retentionCutoff,
  sealMessage,
  type HeartbeatPayload,
  type LocationFix,
  type LocationPayload,
  type Payload,
  type ReplayState,
  type SealedMessage,
  type StatusPayload,
} from '@locshare/protocol';
import { RelayClient, NetworkError, RelayError } from './client';
import { loadIdentity, loadRootKey, loadDeviceToken, saveDeviceToken } from '../storage/keystore';
import { getSettings, nextSendCounter, updateSettings } from '../storage/settings';
import {
  dropOutbox,
  enqueueOutbox,
  insertFix,
  listGeofences,
  loadGeofenceStates,
  peekOutbox,
  pruneFixes,
  saveGeofenceStates,
} from '../storage/db';
import {
  clearWarning,
  notifyGeofenceEvent,
  notifyPartnerOffline,
  notifyPartnerPaused,
  notifyServerUnreachable,
} from '../notifications/notify';

export type ConnectionState = 'offline' | 'connecting' | 'online' | 'unpaired' | 'error';

export interface PartnerState {
  lastFix: LocationFix | null;
  lastSeenAt: number | null;
  sharing: 'active' | 'paused' | 'unknown';
  pausedUntil: number | null;
  battery: number | null;
  charging: boolean | null;
}

export interface SyncListener {
  onConnection?(state: ConnectionState, detail?: string): void;
  onPartner?(state: PartnerState): void;
  onOwnFix?(fix: LocationFix): void;
  onError?(message: string): void;
}

const MAX_BACKLOG_PER_MESSAGE = 20;

/**
 * Owns all relay traffic: uploading our own encrypted fixes, draining the
 * inbox, replay checking, local geofence evaluation and the offline outbox.
 *
 * Nothing in this class ever transmits a plaintext coordinate: every payload
 * goes through `sealMessage` first.
 */
export class SyncEngine {
  private client: RelayClient;
  private listeners = new Set<SyncListener>();
  private pollTimer: ReturnType<typeof setTimeout> | null = null;
  private running = false;
  private connection: ConnectionState = 'offline';
  private partner: PartnerState = {
    lastFix: null,
    lastSeenAt: null,
    sharing: 'unknown',
    pausedUntil: null,
    battery: null,
    charging: null,
  };
  private serverWarned = false;
  private offlineWarned = false;

  constructor() {
    this.client = new RelayClient(getSettings().server);
  }

  subscribe(listener: SyncListener): () => void {
    this.listeners.add(listener);
    listener.onConnection?.(this.connection);
    listener.onPartner?.(this.partner);
    return () => this.listeners.delete(listener);
  }

  getPartner(): PartnerState {
    return this.partner;
  }

  getConnection(): ConnectionState {
    return this.connection;
  }

  getClient(): RelayClient {
    return this.client;
  }

  private setConnection(state: ConnectionState, detail?: string): void {
    if (this.connection === state) return;
    this.connection = state;
    for (const l of this.listeners) l.onConnection?.(state, detail);
  }

  private emitPartner(): void {
    for (const l of this.listeners) l.onPartner?.(this.partner);
  }

  /** Reloads the relay configuration and authenticates. */
  async connect(): Promise<void> {
    const settings = getSettings();
    this.client.setConfig(settings.server);
    this.client.setToken(await loadDeviceToken());

    if (!settings.server.baseUrl) {
      this.setConnection('offline', 'kein Server konfiguriert');
      return;
    }

    this.setConnection('connecting');
    try {
      const identity = await loadIdentity();
      let token = await loadDeviceToken();
      if (!token) {
        const res = await this.client.register(identity);
        token = res.deviceToken;
        await saveDeviceToken(token);
        updateSettings({ deviceId: res.deviceId });
      }
      this.client.setToken(token);

      let link;
      try {
        link = await this.client.link();
      } catch (err) {
        if (err instanceof RelayError && err.status === 401) {
          // Token no longer valid (server reset / reinstall): re-register.
          const res = await this.client.register(identity);
          await saveDeviceToken(res.deviceToken);
          this.client.setToken(res.deviceToken);
          updateSettings({ deviceId: res.deviceId });
          link = await this.client.link();
        } else {
          throw err;
        }
      }

      updateSettings({ deviceId: link.deviceId });
      this.serverWarned = false;
      void clearWarning('server-unreachable');

      if (!link.paired) {
        this.setConnection('unpaired');
        return;
      }
      if (link.partnerDeviceId && link.partnerDeviceId !== getSettings().partnerDeviceId) {
        // The relay claims a different partner than the one we verified. Do not
        // silently trust it - the user has to pair again.
        this.setConnection('error', 'Partner stimmt nicht mit der lokalen Kopplung überein');
        return;
      }
      this.setConnection('online');
    } catch (err) {
      this.handleNetworkFailure(err);
    }
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    void this.loop();
  }

  stop(): void {
    this.running = false;
    if (this.pollTimer) clearTimeout(this.pollTimer);
    this.pollTimer = null;
  }

  private async loop(): Promise<void> {
    while (this.running) {
      const settings = getSettings();
      if (!settings.partnerDeviceId || !settings.server.baseUrl) {
        await this.sleep(10_000);
        continue;
      }
      try {
        if (this.connection !== 'online') await this.connect();
        if (this.connection === 'online') {
          await this.flushOutbox();
          await this.receive(20);
          this.checkPartnerLiveness();
        } else {
          await this.sleep(15_000);
        }
      } catch (err) {
        this.handleNetworkFailure(err);
        await this.sleep(20_000);
      }
    }
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => {
      this.pollTimer = setTimeout(resolve, ms);
    });
  }

  /* --- sending --------------------------------------------------------- */

  async sendFix(fix: LocationFix): Promise<boolean> {
    const settings = getSettings();
    if (isPaused({ paused: settings.paused, pausedUntil: settings.pausedUntil })) return false;

    const backlog = (await peekOutbox(MAX_BACKLOG_PER_MESSAGE)).filter(
      (o) => (o.payload as Payload)?.t === 'loc',
    );
    const payload: LocationPayload = {
      t: 'loc',
      fix,
      ...(backlog.length > 0
        ? { backlog: backlog.map((b) => (b.payload as LocationPayload).fix).filter(Boolean) }
        : {}),
    };

    const sent = await this.sendPayload(payload);
    if (sent && backlog.length > 0) await dropOutbox(backlog.map((b) => b.id));
    if (!sent) await enqueueOutbox(payload, fix.ts);
    return sent;
  }

  async sendStatus(status: Omit<StatusPayload, 't'>): Promise<boolean> {
    return this.sendPayload({ t: 'status', ...status });
  }

  async sendHeartbeat(battery: number | null, charging: boolean | null): Promise<boolean> {
    const hb: HeartbeatPayload = { t: 'hb', ts: Date.now(), battery, charging };
    return this.sendPayload(hb);
  }

  async sendUnpairNotice(): Promise<void> {
    try {
      await this.sendPayload({ t: 'unpair' });
    } catch {
      // Best effort - unpairing proceeds regardless.
    }
  }

  private async sendPayload(payload: Payload): Promise<boolean> {
    const settings = getSettings();
    const rootKey = await loadRootKey();
    if (!rootKey || !settings.partnerDeviceId || !settings.deviceId) return false;

    const sealed: SealedMessage = sealMessage(payload, {
      rootKey,
      isLow: settings.isLow,
      fromDeviceId: settings.deviceId,
      toDeviceId: settings.partnerDeviceId,
      counter: nextSendCounter(),
    });

    try {
      await this.client.send(settings.partnerDeviceId, sealed);
      this.setConnection('online');
      this.serverWarned = false;
      void clearWarning('server-unreachable');
      return true;
    } catch (err) {
      this.handleNetworkFailure(err);
      return false;
    }
  }

  /** Retries everything that piled up while offline. */
  async flushOutbox(): Promise<void> {
    const pending = await peekOutbox(10);
    if (pending.length === 0) return;
    const delivered: number[] = [];
    for (const item of pending) {
      const payload = item.payload as Payload;
      if (!isPayload(payload)) {
        delivered.push(item.id);
        continue;
      }
      if (await this.sendPayload(payload)) delivered.push(item.id);
      else break;
    }
    await dropOutbox(delivered);
  }

  /* --- receiving --------------------------------------------------------- */

  async receive(waitSeconds = 0): Promise<number> {
    const settings = getSettings();
    const rootKey = await loadRootKey();
    if (!rootKey || !settings.partnerDeviceId || !settings.deviceId) return 0;

    let response;
    try {
      response = await this.client.inbox(waitSeconds);
    } catch (err) {
      this.handleNetworkFailure(err);
      return 0;
    }

    this.setConnection('online');
    const ackIds: string[] = [];
    let replay: ReplayState = { highest: settings.replayHighest, bitmap: settings.replayBitmap };

    for (const item of response.items) {
      // Anything not from the verified partner is dropped without decryption.
      if (item.from !== settings.partnerDeviceId) {
        ackIds.push(item.id);
        continue;
      }

      const verdict = checkReplay(replay, item.msg);
      if (verdict.verdict !== 'ok') {
        ackIds.push(item.id);
        continue;
      }

      let payload: unknown;
      try {
        payload = openMessage(item.msg, {
          rootKey,
          isLow: settings.isLow,
          fromDeviceId: settings.partnerDeviceId,
          toDeviceId: settings.deviceId,
        });
      } catch {
        // Undecryptable: wrong key or tampering. Drop it, do not advance state.
        ackIds.push(item.id);
        continue;
      }

      if (!isPayload(payload)) {
        ackIds.push(item.id);
        continue;
      }

      replay = verdict.next;
      ackIds.push(item.id);
      await this.handlePayload(payload, item.msg.ts);
    }

    updateSettings({ replayHighest: replay.highest, replayBitmap: replay.bitmap });

    if (ackIds.length > 0) {
      try {
        await this.client.ack(ackIds);
      } catch (err) {
        this.handleNetworkFailure(err);
      }
    }
    return response.items.length;
  }

  private async handlePayload(payload: Payload, messageTs: number): Promise<void> {
    switch (payload.t) {
      case 'loc': {
        const fixes = [...(payload.backlog ?? []), payload.fix].sort((a, b) => a.ts - b.ts);
        for (const fix of fixes) await this.ingestPartnerFix(fix);
        this.partner = {
          ...this.partner,
          lastFix: fixes[fixes.length - 1] ?? this.partner.lastFix,
          lastSeenAt: Math.max(this.partner.lastSeenAt ?? 0, messageTs),
          sharing: 'active',
          pausedUntil: null,
          battery: payload.fix.battery ?? this.partner.battery,
          charging: payload.fix.charging ?? this.partner.charging,
        };
        this.offlineWarned = false;
        void clearWarning('partner-offline');
        this.emitPartner();
        break;
      }
      case 'status': {
        const wasPaused = this.partner.sharing === 'paused';
        this.partner = {
          ...this.partner,
          sharing: payload.sharing,
          pausedUntil: payload.pausedUntil ?? null,
          lastSeenAt: Math.max(this.partner.lastSeenAt ?? 0, messageTs),
          battery: payload.battery ?? this.partner.battery,
          charging: payload.charging ?? this.partner.charging,
        };
        if (payload.sharing === 'paused' && !wasPaused) void notifyPartnerPaused();
        if (payload.sharing === 'active') void clearWarning('partner-paused');
        this.emitPartner();
        break;
      }
      case 'hb': {
        this.partner = {
          ...this.partner,
          lastSeenAt: Math.max(this.partner.lastSeenAt ?? 0, payload.ts),
          battery: payload.battery ?? this.partner.battery,
          charging: payload.charging ?? this.partner.charging,
        };
        this.offlineWarned = false;
        void clearWarning('partner-offline');
        this.emitPartner();
        break;
      }
      case 'unpair': {
        for (const l of this.listeners) l.onError?.('Der Partner hat die Kopplung entfernt.');
        break;
      }
    }
  }

  /** Stores a received fix and runs the *local* geofence evaluation. */
  private async ingestPartnerFix(fix: LocationFix): Promise<void> {
    const settings = getSettings();
    if (settings.retention !== 'never') {
      await insertFix('partner', fix);
      await pruneFixes(retentionCutoff(settings.retention));
    }
    await this.runGeofences('partner', fix);
  }

  async runGeofences(subject: 'me' | 'partner', fix: LocationFix): Promise<void> {
    const fences = await listGeofences();
    if (fences.length === 0) return;
    const states = await loadGeofenceStates();
    const result = evaluateGeofences(fences, states, subject, fix);
    await saveGeofenceStates(result.states);
    for (const event of result.events) await notifyGeofenceEvent(event);
  }

  /* --- liveness / errors ---------------------------------------------------- */

  private checkPartnerLiveness(): void {
    const settings = getSettings();
    if (!settings.notifyPartnerOffline || this.partner.sharing === 'paused') return;
    const last = this.partner.lastSeenAt;
    if (last === null) return;
    const minutes = (Date.now() - last) / 60_000;
    if (minutes >= settings.partnerOfflineMinutes && !this.offlineWarned) {
      this.offlineWarned = true;
      void notifyPartnerOffline(Math.round(minutes));
    }
  }

  private handleNetworkFailure(err: unknown): void {
    if (err instanceof NetworkError) {
      this.setConnection('offline', err.message);
      if (getSettings().notifyServerUnreachable && !this.serverWarned) {
        this.serverWarned = true;
        void notifyServerUnreachable();
      }
      return;
    }
    if (err instanceof RelayError) {
      if (err.status === 409 || err.code === 'not-paired') {
        this.setConnection('unpaired');
        return;
      }
      this.setConnection('error', err.code);
      for (const l of this.listeners) l.onError?.(err.code);
      return;
    }
    this.setConnection('error', (err as Error)?.message);
  }
}

export const sync = new SyncEngine();
