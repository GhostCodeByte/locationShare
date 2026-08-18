import type { SealedMessage } from '../crypto/session';

/** Wire contract between app and relay. See docs/PROTOCOL.md. */

export const API_VERSION = 1;
export const API_PREFIX = '/v1';

export interface ErrorResponse {
  error: string;
  detail?: string;
}

/* --- registration ------------------------------------------------- */

export interface RegisterRequest {
  signPk: string;
  kxPk: string;
  ts: number;
  /** Ed25519 signature over the canonical registration challenge. */
  sig: string;
}

export interface RegisterResponse {
  deviceId: string;
  /** Bearer token for every subsequent call. Store in the OS keystore. */
  deviceToken: string;
  serverTime: number;
}

/* --- pairing -------------------------------------------------------- */

export interface PairRequestBody {
  targetDeviceId: string;
  /** Random salt for the pairing code KDF. Public by design. */
  pairingNonce: string;
  sealedInit: { nonce: string; ciphertext: string };
}

export interface PairRequestResponse {
  pairingId: string;
  expiresAt: number;
}

export interface PendingPairing {
  pairingId: string;
  fromDeviceId: string;
  pairingNonce: string;
  sealedInit: { nonce: string; ciphertext: string };
  createdAt: number;
  expiresAt: number;
  attemptsLeft: number;
}

export interface PairAcceptBody {
  pairingId: string;
  sealedAccept: { nonce: string; ciphertext: string };
}

export type PairingState = 'pending' | 'accepted' | 'confirmed' | 'expired';

export interface PairStatusResponse {
  pairingId: string;
  state: PairingState;
  fromDeviceId: string;
  targetDeviceId: string;
  pairingNonce: string;
  sealedInit: { nonce: string; ciphertext: string };
  sealedAccept?: { nonce: string; ciphertext: string };
  expiresAt: number;
  /** true once both sides posted /confirm after comparing the safety number. */
  confirmedByInitiator: boolean;
  confirmedByTarget: boolean;
}

export interface PairConfirmBody {
  pairingId: string;
}

/* --- messages -------------------------------------------------------- */

export interface SendMessageBody {
  to: string;
  msg: SealedMessage;
}

export interface SendMessageResponse {
  id: string;
  queued: number;
}

export interface InboxItem {
  id: string;
  from: string;
  receivedAt: number;
  expiresAt: number;
  msg: SealedMessage;
}

export interface InboxResponse {
  items: InboxItem[];
  serverTime: number;
}

export interface AckBody {
  ids: string[];
}

/* --- status ---------------------------------------------------------- */

export interface HealthResponse {
  ok: true;
  name: string;
  apiVersion: number;
  serverTime: number;
  /** Static policy values so the client can adapt without guessing. */
  limits: {
    maxMessageBytes: number;
    messageTtlSeconds: number;
    pairingTtlSeconds: number;
    maxQueuePerDevice: number;
    maxLongPollSeconds: number;
  };
}
