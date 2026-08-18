/**
 * Plaintext payloads. These structures only ever exist inside an AEAD
 * envelope; the relay sees base64 ciphertext and nothing else.
 */

export type MotionMode = 'still' | 'walking' | 'running' | 'cycling' | 'driving' | 'unknown';

export interface LocationFix {
  /** WGS84 degrees. */
  lat: number;
  lon: number;
  /** Unix milliseconds of the fix itself (not of the upload). */
  ts: number;
  /** Horizontal accuracy in metres (95% radius as reported by the OS). */
  acc: number;
  /** Metres per second, if the OS reported it. */
  speed?: number | null;
  /** Degrees clockwise from true north. */
  heading?: number | null;
  /** Metres above the WGS84 ellipsoid. */
  alt?: number | null;
  /** Vertical accuracy in metres. */
  altAcc?: number | null;
  /** 0..100 */
  battery?: number | null;
  charging?: boolean | null;
  motion?: MotionMode | null;
  /** true when the fix came from the manual "send now" button. */
  manual?: boolean;
}

export interface LocationPayload {
  t: 'loc';
  fix: LocationFix;
  /** Optional small batch of older fixes that could not be delivered earlier. */
  backlog?: LocationFix[];
}

export type PauseReason = 'manual' | 'permission-lost' | 'battery-saver';

export interface StatusPayload {
  t: 'status';
  /** Sharing state as chosen by the *sending* user. */
  sharing: 'active' | 'paused';
  /** Unix ms when a pause ends; null = indefinite. */
  pausedUntil?: number | null;
  reason?: PauseReason | null;
  /** Client version string, purely informational for the peer. */
  client?: string;
  battery?: number | null;
  charging?: boolean | null;
}

export interface UnpairPayload {
  t: 'unpair';
  /** Informational only - the receiving device deletes the pairing either way. */
  note?: string;
}

/** Liveness beacon so the peer can distinguish "offline" from "paused". */
export interface HeartbeatPayload {
  t: 'hb';
  ts: number;
  battery?: number | null;
  charging?: boolean | null;
}

export type Payload = LocationPayload | StatusPayload | UnpairPayload | HeartbeatPayload;

export function isLocationFix(v: unknown): v is LocationFix {
  if (typeof v !== 'object' || v === null) return false;
  const f = v as Record<string, unknown>;
  return (
    typeof f.lat === 'number' &&
    typeof f.lon === 'number' &&
    typeof f.ts === 'number' &&
    typeof f.acc === 'number' &&
    Number.isFinite(f.lat) &&
    Number.isFinite(f.lon) &&
    Math.abs(f.lat) <= 90 &&
    Math.abs(f.lon) <= 180
  );
}

export function isPayload(v: unknown): v is Payload {
  if (typeof v !== 'object' || v === null) return false;
  const p = v as Record<string, unknown>;
  switch (p.t) {
    case 'loc':
      return isLocationFix(p.fix) && (p.backlog === undefined || (Array.isArray(p.backlog) && p.backlog.every(isLocationFix)));
    case 'status':
      return p.sharing === 'active' || p.sharing === 'paused';
    case 'unpair':
      return true;
    case 'hb':
      return typeof p.ts === 'number';
    default:
      return false;
  }
}
