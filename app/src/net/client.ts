import {
  toBase64,
  signRegistration,
  type HealthResponse,
  type Identity,
  type InboxResponse,
  type PairRequestResponse,
  type PairStatusResponse,
  type PendingPairing,
  type RegisterResponse,
  type SealedMessage,
} from '@locshare/protocol';
import { applyPinning, parseServerUrl, validateServerConfig } from './pinning';
import type { ServerConfig } from '../storage/settings';

export class RelayError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message?: string,
  ) {
    super(message ?? `${code} (${status})`);
  }
}

export class NetworkError extends Error {}

const DEFAULT_TIMEOUT_MS = 15_000;

/**
 * Thin client for the relay API. It never sends anything but opaque
 * ciphertext, public keys and device ids.
 */
export class RelayClient {
  private token: string | null = null;

  constructor(private config: ServerConfig) {}

  setConfig(config: ServerConfig): void {
    this.config = config;
  }

  setToken(token: string | null): void {
    this.token = token;
  }

  get baseUrl(): string {
    return parseServerUrl(this.config.baseUrl).origin;
  }

  private async request<T>(
    method: string,
    path: string,
    body?: unknown,
    opts: { auth?: boolean; timeoutMs?: number } = {},
  ): Promise<T> {
    validateServerConfig(this.config);
    await applyPinning(this.config);

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), opts.timeoutMs ?? DEFAULT_TIMEOUT_MS);

    const headers: Record<string, string> = { accept: 'application/json' };
    if (body !== undefined) headers['content-type'] = 'application/json';
    if (opts.auth !== false && this.token) headers.authorization = `Bearer ${this.token}`;

    let res: Response;
    try {
      res = await fetch(`${this.baseUrl}${path}`, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: controller.signal,
      });
    } catch (err) {
      throw new NetworkError((err as Error).message || 'Server nicht erreichbar');
    } finally {
      clearTimeout(timeout);
    }

    const text = await res.text();
    const json: unknown = text ? safeJson(text) : {};

    if (!res.ok) {
      const code = (json as { error?: string }).error ?? `http-${res.status}`;
      throw new RelayError(res.status, code);
    }
    return json as T;
  }

  /* --- public ------------------------------------------------------- */

  health(): Promise<HealthResponse> {
    return this.request<HealthResponse>('GET', '/v1/health', undefined, { auth: false, timeoutMs: 8000 });
  }

  async register(identity: Identity, registrationToken?: string): Promise<RegisterResponse> {
    const ts = Date.now();
    return this.request<RegisterResponse>(
      'POST',
      '/v1/devices/register',
      {
        signPk: toBase64(identity.signPk),
        kxPk: toBase64(identity.kxPk),
        ts,
        sig: toBase64(signRegistration(identity, ts)),
        ...(registrationToken ? { registrationToken } : {}),
      },
      { auth: false },
    );
  }

  deregister(): Promise<{ ok: true }> {
    return this.request('DELETE', '/v1/devices/me');
  }

  /* --- pairing ------------------------------------------------------- */

  pairRequest(body: {
    targetDeviceId: string;
    pairingNonce: string;
    sealedInit: { nonce: string; ciphertext: string };
  }): Promise<PairRequestResponse> {
    return this.request('POST', '/v1/pair/request', body);
  }

  pendingPairings(): Promise<{ items: PendingPairing[] }> {
    return this.request('GET', '/v1/pair/pending');
  }

  pairAccept(pairingId: string, sealedAccept: { nonce: string; ciphertext: string }): Promise<{ ok: true }> {
    return this.request('POST', '/v1/pair/accept', { pairingId, sealedAccept });
  }

  pairAttemptFailed(pairingId: string): Promise<{ attemptsLeft: number }> {
    return this.request('POST', '/v1/pair/attempt-failed', { pairingId });
  }

  pairStatus(pairingId: string): Promise<PairStatusResponse> {
    return this.request('GET', `/v1/pair/${encodeURIComponent(pairingId)}`);
  }

  pairConfirm(pairingId: string): Promise<{ state: string; paired: boolean }> {
    return this.request('POST', '/v1/pair/confirm', { pairingId });
  }

  pairCancel(pairingId: string): Promise<{ ok: true }> {
    return this.request('DELETE', `/v1/pair/${encodeURIComponent(pairingId)}`);
  }

  /* --- link + messages ------------------------------------------------ */

  link(): Promise<{ deviceId: string; partnerDeviceId: string | null; paired: boolean }> {
    return this.request('GET', '/v1/link');
  }

  unlink(): Promise<{ ok: true; partnerDeviceId: string | null }> {
    return this.request('DELETE', '/v1/link');
  }

  send(to: string, msg: SealedMessage): Promise<{ id: string; queued: number }> {
    return this.request('POST', '/v1/messages', { to, msg });
  }

  /** `waitSeconds > 0` opens a long poll, which is far cheaper than tight polling. */
  inbox(waitSeconds = 0): Promise<InboxResponse> {
    const query = waitSeconds > 0 ? `?wait=${waitSeconds}` : '';
    return this.request('GET', `/v1/messages${query}`, undefined, {
      timeoutMs: (waitSeconds + 10) * 1000,
    });
  }

  ack(ids: string[]): Promise<{ deleted: number }> {
    return this.request('POST', '/v1/messages/ack', { ids });
  }
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return {};
  }
}
