import type { LocationFix } from '../protocol/payloads';
import { haversine } from './distance';

/**
 * Geofences ("Kreise") are a purely local feature. Names, coordinates, radii
 * and trigger history never leave the device - the relay has no endpoint that
 * could accept them.
 */

export type GeofenceTarget = 'me' | 'partner' | 'both';

export interface Geofence {
  id: string;
  name: string;
  lat: number;
  lon: number;
  radiusM: number;
  /** Hex colour used on the map. */
  color: string;
  enabled: boolean;
  notifyEnter: boolean;
  notifyExit: boolean;
  target: GeofenceTarget;
  createdAt: number;
}

export type Occupancy = 'inside' | 'outside' | 'unknown';

/** Persisted per (geofence, subject) so transitions survive app restarts. */
export interface GeofenceState {
  geofenceId: string;
  subject: 'me' | 'partner';
  occupancy: Occupancy;
  since: number;
  lastEventTs: number;
}

export interface GeofenceEvent {
  geofenceId: string;
  name: string;
  subject: 'me' | 'partner';
  type: 'enter' | 'exit';
  ts: number;
  distanceM: number;
}

/**
 * Hysteresis so a fix hovering on the boundary does not spam notifications:
 * entering requires being inside radius - margin, leaving requires being
 * outside radius + margin. The margin also scales with the fix accuracy.
 */
export const BASE_HYSTERESIS_M = 25;
/** Fixes worse than this are ignored entirely for geofencing. */
export const MAX_GEOFENCE_ACCURACY_M = 150;
/** Minimum time between two events for the same fence+subject. */
export const MIN_EVENT_INTERVAL_MS = 60_000;

export function hysteresisFor(fix: LocationFix): number {
  return Math.max(BASE_HYSTERESIS_M, Math.min(120, fix.acc));
}

export interface EvaluateResult {
  states: GeofenceState[];
  events: GeofenceEvent[];
}

/**
 * Pure transition function. Feed it the current states, the active fences and a
 * fix, and it returns the next states plus the events to notify about.
 */
export function evaluateGeofences(
  fences: Geofence[],
  states: GeofenceState[],
  subject: 'me' | 'partner',
  fix: LocationFix,
): EvaluateResult {
  const byKey = new Map(states.map((s) => [`${s.geofenceId}:${s.subject}`, s]));
  const events: GeofenceEvent[] = [];
  const nextStates: GeofenceState[] = [...states];

  if (fix.acc > MAX_GEOFENCE_ACCURACY_M) return { states, events };

  for (const fence of fences) {
    if (!fence.enabled) continue;
    if (fence.target !== 'both' && fence.target !== subject) continue;

    const key = `${fence.id}:${subject}`;
    const prev = byKey.get(key);
    const distance = haversine({ lat: fence.lat, lon: fence.lon }, fix);
    const margin = hysteresisFor(fix);

    let occupancy: Occupancy = prev?.occupancy ?? 'unknown';
    if (distance <= fence.radiusM - margin) occupancy = 'inside';
    else if (distance >= fence.radiusM + margin) occupancy = 'outside';
    else if (occupancy === 'unknown') occupancy = distance <= fence.radiusM ? 'inside' : 'outside';

    const changed = prev ? prev.occupancy !== occupancy : true;
    const isFirstObservation = !prev || prev.occupancy === 'unknown';
    const rateLimited = prev ? fix.ts - prev.lastEventTs < MIN_EVENT_INTERVAL_MS : false;

    const next: GeofenceState = {
      geofenceId: fence.id,
      subject,
      occupancy,
      since: changed ? fix.ts : (prev?.since ?? fix.ts),
      lastEventTs: prev?.lastEventTs ?? 0,
    };

    if (changed && !isFirstObservation && !rateLimited) {
      const type = occupancy === 'inside' ? 'enter' : 'exit';
      if ((type === 'enter' && fence.notifyEnter) || (type === 'exit' && fence.notifyExit)) {
        events.push({ geofenceId: fence.id, name: fence.name, subject, type, ts: fix.ts, distanceM: distance });
        next.lastEventTs = fix.ts;
      }
    }

    const idx = nextStates.findIndex((s) => s.geofenceId === fence.id && s.subject === subject);
    if (idx >= 0) nextStates[idx] = next;
    else nextStates.push(next);
  }

  return { states: nextStates, events };
}

/** Approximate a circle as a GeoJSON polygon for rendering. */
export function circlePolygon(fence: Geofence, steps = 64): number[][] {
  const coords: number[][] = [];
  const latRad = (fence.lat * Math.PI) / 180;
  const dLat = (fence.radiusM / 111320) ;
  const dLon = fence.radiusM / (111320 * Math.max(0.01, Math.cos(latRad)));
  for (let i = 0; i <= steps; i++) {
    const theta = (i / steps) * 2 * Math.PI;
    coords.push([fence.lon + dLon * Math.cos(theta), fence.lat + dLat * Math.sin(theta)]);
  }
  return coords;
}
