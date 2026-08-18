import { NONCE_BYTES, sodium } from './sodium';
import { fromBase64, fromUtf8, lpConcat, toBase64, u64le, utf8 } from '../util/bytes';

/**
 * Message layer.
 *
 * Session keys are derived from the pairing root key per direction and per time
 * epoch, so both peers agree on the current key without any extra round trip
 * (important for a background app that is offline half of the time).
 *
 * Rotation limits the blast radius of a single leaked session key. It is *not*
 * forward secrecy against compromise of the root key - see docs/CRYPTO.md.
 */

export const DEFAULT_EPOCH_SECONDS = 6 * 60 * 60; // 6 hours

/** Direction label; derived from the stable lexicographic role of the peers. */
export type Direction = 'low2high' | 'high2low';

export function sendDirection(isLow: boolean): Direction {
  return isLow ? 'low2high' : 'high2low';
}

export function receiveDirection(isLow: boolean): Direction {
  return isLow ? 'high2low' : 'low2high';
}

export function currentEpoch(nowMs: number, epochSeconds = DEFAULT_EPOCH_SECONDS): number {
  return Math.floor(nowMs / 1000 / epochSeconds);
}

export function deriveSessionKey(rootKey: Uint8Array, dir: Direction, epoch: number): Uint8Array {
  return sodium().crypto_generichash(
    32,
    lpConcat(utf8('locshare-session-v1'), utf8(dir), u64le(epoch)),
    rootKey,
  );
}

/** The wire form of an encrypted payload. Everything here is opaque to the relay. */
export interface SealedMessage {
  v: 1;
  epoch: number;
  counter: number;
  ts: number;
  nonce: string;
  ct: string;
}

function messageAad(
  dir: Direction,
  epoch: number,
  counter: number,
  ts: number,
  fromDeviceId: string,
  toDeviceId: string,
): Uint8Array {
  return lpConcat(
    utf8('locshare-msg-v1'),
    utf8(dir),
    u64le(epoch),
    u64le(counter),
    u64le(ts),
    utf8(fromDeviceId),
    utf8(toDeviceId),
  );
}

export interface SealParams {
  rootKey: Uint8Array;
  isLow: boolean;
  fromDeviceId: string;
  toDeviceId: string;
  counter: number;
  nowMs?: number;
  epochSeconds?: number;
}

export function sealMessage(payload: unknown, p: SealParams): SealedMessage {
  const s = sodium();
  const ts = p.nowMs ?? Date.now();
  const epoch = currentEpoch(ts, p.epochSeconds);
  const dir = sendDirection(p.isLow);
  const key = deriveSessionKey(p.rootKey, dir, epoch);
  const nonce = s.randombytes_buf(NONCE_BYTES);
  const ct = s.crypto_aead_xchacha20poly1305_ietf_encrypt(
    utf8(JSON.stringify(payload)),
    messageAad(dir, epoch, p.counter, ts, p.fromDeviceId, p.toDeviceId),
    nonce,
    key,
  );
  s.memzero(key);
  return { v: 1, epoch, counter: p.counter, ts, nonce: toBase64(nonce), ct: toBase64(ct) };
}

export interface OpenParams {
  rootKey: Uint8Array;
  isLow: boolean;
  fromDeviceId: string;
  toDeviceId: string;
  epochSeconds?: number;
}

export function openMessage<T = unknown>(msg: SealedMessage, p: OpenParams): T {
  if (msg.v !== 1) throw new Error('unsupported message version');
  const s = sodium();
  const dir = receiveDirection(p.isLow);
  const key = deriveSessionKey(p.rootKey, dir, msg.epoch);
  try {
    const plain = s.crypto_aead_xchacha20poly1305_ietf_decrypt(
      fromBase64(msg.ct),
      messageAad(dir, msg.epoch, msg.counter, msg.ts, p.fromDeviceId, p.toDeviceId),
      fromBase64(msg.nonce),
      key,
    );
    return JSON.parse(fromUtf8(plain)) as T;
  } finally {
    s.memzero(key);
  }
}

/* ------------------------------------------------------------------ */
/* Replay protection                                                   */
/* ------------------------------------------------------------------ */

export const REPLAY_WINDOW_SIZE = 64;
/** Messages further in the future than this are rejected (clock skew guard). */
export const MAX_CLOCK_SKEW_MS = 5 * 60 * 1000;
/** Messages older than this are rejected outright. */
export const MAX_MESSAGE_AGE_MS = 48 * 60 * 60 * 1000;

export interface ReplayState {
  highest: number;
  /** Bitmap of the `REPLAY_WINDOW_SIZE` counters below `highest`, as a decimal string. */
  bitmap: string;
}

export const initialReplayState: ReplayState = { highest: 0, bitmap: '0' };

export type ReplayVerdict = 'ok' | 'replayed' | 'too-old' | 'future-timestamp' | 'stale-timestamp';

/**
 * IPsec-style anti-replay window over a strictly increasing per-sender counter,
 * plus a timestamp sanity check. Returns the verdict and the state to persist.
 */
export function checkReplay(
  state: ReplayState,
  msg: Pick<SealedMessage, 'counter' | 'ts'>,
  nowMs = Date.now(),
): { verdict: ReplayVerdict; next: ReplayState } {
  if (!Number.isSafeInteger(msg.counter) || msg.counter < 1) {
    return { verdict: 'replayed', next: state };
  }
  if (msg.ts > nowMs + MAX_CLOCK_SKEW_MS) return { verdict: 'future-timestamp', next: state };
  if (msg.ts < nowMs - MAX_MESSAGE_AGE_MS) return { verdict: 'stale-timestamp', next: state };

  const bitmap = BigInt(state.bitmap);
  if (msg.counter > state.highest) {
    const shift = BigInt(msg.counter - state.highest);
    const mask = (1n << BigInt(REPLAY_WINDOW_SIZE)) - 1n;
    const shifted = shift >= BigInt(REPLAY_WINDOW_SIZE) ? 0n : (bitmap << shift) & mask;
    const marked = state.highest === 0 ? shifted : (shifted | (1n << (shift - 1n))) & mask;
    return { verdict: 'ok', next: { highest: msg.counter, bitmap: marked.toString() } };
  }

  // bit i of the bitmap tracks counter (highest - 1 - i).
  const behind = state.highest - msg.counter;
  if (behind === 0) return { verdict: 'replayed', next: state };
  const index = behind - 1;
  if (index >= REPLAY_WINDOW_SIZE) return { verdict: 'too-old', next: state };
  const bit = 1n << BigInt(index);
  if ((bitmap & bit) !== 0n) return { verdict: 'replayed', next: state };
  return { verdict: 'ok', next: { highest: state.highest, bitmap: (bitmap | bit).toString() } };
}
