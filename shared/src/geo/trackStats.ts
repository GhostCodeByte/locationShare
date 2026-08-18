import type { LocationFix } from '../protocol/payloads';
import { derivedSpeed, haversine } from './distance';

export type TrackQuality = 'good' | 'fair' | 'poor' | 'unknown';

export interface TrackStats {
  points: number;
  /** Metres, computed from consecutive accepted fixes. */
  distanceM: number;
  startTs: number | null;
  endTs: number | null;
  /** Wall clock duration between first and last fix, in ms. */
  durationMs: number;
  movingMs: number;
  stationaryMs: number;
  /** m/s over moving time. */
  avgSpeed: number;
  maxSpeed: number;
  avgAccuracy: number;
  /** Largest gap between consecutive fixes, in ms. */
  maxGapMs: number;
  quality: TrackQuality;
}

export interface TrackStatsOptions {
  /** Fixes with worse accuracy are ignored for distance/speed. */
  maxAccuracyM?: number;
  /** Below this speed the segment counts as stationary. */
  movingSpeedThreshold?: number;
  /** Segments implying more than this speed are treated as GPS jumps. */
  maxPlausibleSpeed?: number;
  /** Movement below this distance is treated as GPS noise. */
  minSegmentM?: number;
}

const DEFAULTS: Required<TrackStatsOptions> = {
  maxAccuracyM: 100,
  movingSpeedThreshold: 0.7,
  maxPlausibleSpeed: 80, // 288 km/h
  minSegmentM: 8,
};

export const emptyStats: TrackStats = {
  points: 0,
  distanceM: 0,
  startTs: null,
  endTs: null,
  durationMs: 0,
  movingMs: 0,
  stationaryMs: 0,
  avgSpeed: 0,
  maxSpeed: 0,
  avgAccuracy: 0,
  maxGapMs: 0,
  quality: 'unknown',
};

/**
 * Derives all history statistics locally from stored fixes. Deliberately
 * conservative: implausible jumps are dropped instead of inflating distance.
 */
export function computeTrackStats(fixesIn: LocationFix[], options: TrackStatsOptions = {}): TrackStats {
  const o = { ...DEFAULTS, ...options };
  const fixes = [...fixesIn].sort((a, b) => a.ts - b.ts);
  if (fixes.length === 0) return { ...emptyStats };

  const usable = fixes.filter((f) => f.acc <= o.maxAccuracyM);
  const basis = usable.length >= 2 ? usable : fixes;

  let distance = 0;
  let movingMs = 0;
  let stationaryMs = 0;
  let maxSpeed = 0;
  let maxGap = 0;
  let accSum = 0;
  let jumps = 0;

  for (const f of basis) accSum += Math.max(0, f.acc);

  for (let i = 1; i < basis.length; i++) {
    const prev = basis[i - 1]!;
    const cur = basis[i]!;
    const dt = cur.ts - prev.ts;
    if (dt <= 0) continue;
    maxGap = Math.max(maxGap, dt);

    const seg = haversine(prev, cur);
    const v = derivedSpeed(prev, cur);
    if (v > o.maxPlausibleSpeed) {
      jumps++;
      continue;
    }
    if (seg >= o.minSegmentM) {
      distance += seg;
      movingMs += dt;
      maxSpeed = Math.max(maxSpeed, Math.max(v, cur.speed ?? 0));
    } else {
      stationaryMs += dt;
    }
  }

  const startTs = basis[0]!.ts;
  const endTs = basis[basis.length - 1]!.ts;
  const durationMs = Math.max(0, endTs - startTs);
  const avgSpeed = movingMs > 0 ? distance / (movingMs / 1000) : 0;
  const avgAccuracy = basis.length > 0 ? accSum / basis.length : 0;

  return {
    points: fixes.length,
    distanceM: distance,
    startTs,
    endTs,
    durationMs,
    movingMs,
    stationaryMs,
    avgSpeed,
    maxSpeed,
    avgAccuracy,
    maxGapMs: maxGap,
    quality: rateQuality({ points: basis.length, avgAccuracy, maxGap, durationMs, jumps }),
  };
}

function rateQuality(i: {
  points: number;
  avgAccuracy: number;
  maxGap: number;
  durationMs: number;
  jumps: number;
}): TrackQuality {
  if (i.points < 3) return 'unknown';
  let score = 100;
  if (i.avgAccuracy > 25) score -= 20;
  if (i.avgAccuracy > 60) score -= 25;
  if (i.maxGap > 15 * 60_000) score -= 20;
  if (i.maxGap > 60 * 60_000) score -= 20;
  if (i.jumps > 0) score -= Math.min(45, 20 + i.jumps * 5);
  const expected = i.durationMs / 60_000; // roughly one fix per minute
  if (expected > 5 && i.points < expected * 0.25) score -= 20;
  if (score >= 75) return 'good';
  if (score >= 45) return 'fair';
  return 'poor';
}

/** Drops noise fixes so drawn routes stay readable and short. */
export function simplifyTrack(fixes: LocationFix[], minDistanceM = 10, maxAccuracyM = 100): LocationFix[] {
  const out: LocationFix[] = [];
  for (const f of [...fixes].sort((a, b) => a.ts - b.ts)) {
    if (f.acc > maxAccuracyM && out.length > 0) continue;
    const last = out[out.length - 1];
    if (!last || haversine(last, f) >= minDistanceM) out.push(f);
  }
  return out;
}
