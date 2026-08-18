import type { LocationFix, MotionMode } from '../protocol/payloads';
import { haversine } from './distance';

/**
 * Decides *when* a fix is uploaded. Pure logic so it can be unit tested and
 * reasoned about - the battery behaviour of the app lives here.
 */

export type SendMode = 'interval' | 'movement' | 'manual' | 'smart';

export interface SendModeConfig {
  mode: SendMode;
  /** Seconds, used by `interval`. */
  intervalSeconds: number;
  /** Metres, used by `movement`. */
  movementThresholdM: number;
  /** Hard floor between two uploads in any automatic mode. */
  minIntervalSeconds: number;
  /** Upload at least this often even when standing still (keeps the peer informed). */
  maxIntervalSeconds: number;
}

export const defaultSendModeConfig: SendModeConfig = {
  mode: 'smart',
  intervalSeconds: 120,
  movementThresholdM: 150,
  minIntervalSeconds: 20,
  maxIntervalSeconds: 30 * 60,
};

export interface PolicyInput {
  config: SendModeConfig;
  now: number;
  fix: LocationFix;
  lastSent: LocationFix | null;
  lastSentAt: number | null;
  batteryLevel: number | null;
  charging: boolean;
  /** Sharing paused by the user - nothing is ever sent. */
  paused: boolean;
  /** Manual "send now" bypasses every throttle except pausing. */
  manual?: boolean;
}

export interface PolicyDecision {
  send: boolean;
  reason:
    | 'manual'
    | 'paused'
    | 'first-fix'
    | 'interval-elapsed'
    | 'moved-enough'
    | 'keepalive'
    | 'throttled'
    | 'too-inaccurate'
    | 'no-change';
  /** Recommended delay until the next location sample, in seconds. */
  nextSampleSeconds: number;
}

/** Speed thresholds (m/s) used to classify movement when the OS gives no hint. */
export const MOTION_THRESHOLDS = { still: 0.6, walking: 2.2, running: 4.2, cycling: 8.0 };

export function classifyMotion(speed: number | null | undefined, reported?: MotionMode | null): MotionMode {
  if (reported && reported !== 'unknown') return reported;
  if (speed == null || !Number.isFinite(speed)) return 'unknown';
  if (speed < MOTION_THRESHOLDS.still) return 'still';
  if (speed < MOTION_THRESHOLDS.walking) return 'walking';
  if (speed < MOTION_THRESHOLDS.running) return 'running';
  if (speed < MOTION_THRESHOLDS.cycling) return 'cycling';
  return 'driving';
}

/** Smart mode base cadence per motion class, in seconds. */
export const SMART_BASE_SECONDS: Record<MotionMode, number> = {
  still: 15 * 60,
  walking: 90,
  running: 60,
  cycling: 30,
  driving: 20,
  unknown: 180,
};

/**
 * Battery multiplier. Charging devices are allowed to be chatty, low battery
 * devices back off hard.
 */
export function batteryFactor(level: number | null, charging: boolean): number {
  if (charging) return 0.8;
  if (level == null) return 1;
  if (level <= 5) return 6;
  if (level <= 10) return 4;
  if (level <= 20) return 2.5;
  if (level <= 35) return 1.5;
  return 1;
}

export function smartIntervalSeconds(input: {
  motion: MotionMode;
  batteryLevel: number | null;
  charging: boolean;
  config: SendModeConfig;
}): number {
  const base = SMART_BASE_SECONDS[input.motion];
  const scaled = base * batteryFactor(input.batteryLevel, input.charging);
  return clamp(scaled, input.config.minIntervalSeconds, input.config.maxIntervalSeconds);
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Accuracy above this is dropped unless we have nothing at all. */
export const MAX_UPLOAD_ACCURACY_M = 500;

export function decideSend(input: PolicyInput): PolicyDecision {
  const { config, fix, lastSent, lastSentAt, now } = input;

  if (input.paused) return { send: false, reason: 'paused', nextSampleSeconds: config.maxIntervalSeconds };
  if (input.manual) return { send: true, reason: 'manual', nextSampleSeconds: nextSample(input) };

  if (fix.acc > MAX_UPLOAD_ACCURACY_M) {
    return { send: false, reason: 'too-inaccurate', nextSampleSeconds: 30 };
  }
  if (config.mode === 'manual') {
    return { send: false, reason: 'no-change', nextSampleSeconds: config.maxIntervalSeconds };
  }
  if (!lastSent || lastSentAt == null) {
    return { send: true, reason: 'first-fix', nextSampleSeconds: nextSample(input) };
  }

  const sinceSent = (now - lastSentAt) / 1000;
  if (sinceSent < config.minIntervalSeconds) {
    return { send: false, reason: 'throttled', nextSampleSeconds: config.minIntervalSeconds - sinceSent };
  }
  if (sinceSent >= config.maxIntervalSeconds) {
    return { send: true, reason: 'keepalive', nextSampleSeconds: nextSample(input) };
  }

  const moved = haversine(lastSent, fix);

  switch (config.mode) {
    case 'interval':
      return sinceSent >= config.intervalSeconds
        ? { send: true, reason: 'interval-elapsed', nextSampleSeconds: nextSample(input) }
        : { send: false, reason: 'no-change', nextSampleSeconds: config.intervalSeconds - sinceSent };

    case 'movement':
      return moved >= Math.max(config.movementThresholdM, fix.acc)
        ? { send: true, reason: 'moved-enough', nextSampleSeconds: nextSample(input) }
        : { send: false, reason: 'no-change', nextSampleSeconds: clampSample(config, 60) };

    case 'smart': {
      const motion = classifyMotion(fix.speed, fix.motion);
      const target = smartIntervalSeconds({
        motion,
        batteryLevel: input.batteryLevel,
        charging: input.charging,
        config,
      });
      // Significant movement short-circuits the timer so fast travel stays live.
      const significant = moved >= Math.max(120, fix.acc * 3);
      if (significant) return { send: true, reason: 'moved-enough', nextSampleSeconds: target };
      if (sinceSent >= target) return { send: true, reason: 'interval-elapsed', nextSampleSeconds: target };
      return { send: false, reason: 'no-change', nextSampleSeconds: Math.max(5, target - sinceSent) };
    }

    default:
      return { send: false, reason: 'no-change', nextSampleSeconds: config.maxIntervalSeconds };
  }
}

function nextSample(input: PolicyInput): number {
  const { config } = input;
  if (config.mode === 'interval') return clampSample(config, config.intervalSeconds);
  if (config.mode === 'manual') return config.maxIntervalSeconds;
  if (config.mode === 'movement') return clampSample(config, 60);
  return smartIntervalSeconds({
    motion: classifyMotion(input.fix.speed, input.fix.motion),
    batteryLevel: input.batteryLevel,
    charging: input.charging,
    config,
  });
}

const clampSample = (c: SendModeConfig, v: number) => clamp(v, c.minIntervalSeconds, c.maxIntervalSeconds);

/* ------------------------------------------------------------------ */
/* Pause handling                                                      */
/* ------------------------------------------------------------------ */

export type PauseDuration = '15m' | '1h' | 'tomorrow' | 'indefinite';

/** Returns the unix ms when the pause ends, or null for indefinite. */
export function pauseUntil(duration: PauseDuration, now = Date.now()): number | null {
  switch (duration) {
    case '15m':
      return now + 15 * 60_000;
    case '1h':
      return now + 60 * 60_000;
    case 'tomorrow': {
      const d = new Date(now);
      d.setHours(24, 0, 0, 0); // next local midnight
      return d.getTime();
    }
    case 'indefinite':
      return null;
  }
}

export function isPaused(state: { paused: boolean; pausedUntil: number | null }, now = Date.now()): boolean {
  if (!state.paused) return false;
  if (state.pausedUntil == null) return true;
  return now < state.pausedUntil;
}

/* ------------------------------------------------------------------ */
/* Local retention                                                     */
/* ------------------------------------------------------------------ */

export type RetentionPolicy = 'never' | '24h' | '7d' | '30d' | 'forever';

export const DEFAULT_RETENTION: RetentionPolicy = '7d';

/** Cut-off timestamp; fixes older than this are deleted. null = keep all. */
export function retentionCutoff(policy: RetentionPolicy, now = Date.now()): number | null {
  switch (policy) {
    case 'never':
      return now; // nothing is persisted at all
    case '24h':
      return now - 24 * 3600_000;
    case '7d':
      return now - 7 * 24 * 3600_000;
    case '30d':
      return now - 30 * 24 * 3600_000;
    case 'forever':
      return null;
  }
}
