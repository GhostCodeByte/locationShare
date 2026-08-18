import { describe, expect, it } from 'vitest';
import { haversine, bearing, boundsOf } from '../src/geo/distance';
import { computeTrackStats, simplifyTrack } from '../src/geo/trackStats';
import { evaluateGeofences, type Geofence, type GeofenceState } from '../src/geo/geofence';
import {
  batteryFactor,
  classifyMotion,
  decideSend,
  defaultSendModeConfig,
  isPaused,
  pauseUntil,
  retentionCutoff,
  smartIntervalSeconds,
  type SendModeConfig,
} from '../src/geo/sendPolicy';
import { toGpx, geoUri } from '../src/geo/gpx';
import type { LocationFix } from '../src/protocol/payloads';

const BERLIN = { lat: 52.520008, lon: 13.404954 };
const HAMBURG = { lat: 53.551086, lon: 9.993682 };

const fix = (over: Partial<LocationFix> = {}): LocationFix => ({
  lat: BERLIN.lat,
  lon: BERLIN.lon,
  ts: 1_700_000_000_000,
  acc: 10,
  ...over,
});

describe('distance', () => {
  it('matches the known Berlin-Hamburg great circle distance', () => {
    expect(haversine(BERLIN, HAMBURG) / 1000).toBeCloseTo(255.3, 0);
  });

  it('is zero for identical points and symmetric', () => {
    expect(haversine(BERLIN, BERLIN)).toBe(0);
    expect(haversine(BERLIN, HAMBURG)).toBeCloseTo(haversine(HAMBURG, BERLIN), 6);
  });

  it('computes a north-westerly bearing from Berlin to Hamburg', () => {
    const b = bearing(BERLIN, HAMBURG);
    expect(b).toBeGreaterThan(280);
    expect(b).toBeLessThan(330);
  });

  it('computes bounds', () => {
    expect(boundsOf([BERLIN, HAMBURG])).toEqual({
      minLat: BERLIN.lat,
      maxLat: HAMBURG.lat,
      minLon: HAMBURG.lon,
      maxLon: BERLIN.lon,
    });
    expect(boundsOf([])).toBeNull();
  });
});

describe('track statistics', () => {
  it('returns empty stats for no data', () => {
    expect(computeTrackStats([]).points).toBe(0);
    expect(computeTrackStats([]).quality).toBe('unknown');
  });

  it('sums distance along a walk and separates moving from stationary time', () => {
    const t0 = 1_700_000_000_000;
    const track: LocationFix[] = [];
    for (let i = 0; i < 10; i++) {
      // ~0.0009 deg latitude = ~100 m per minute -> 1.67 m/s
      track.push(fix({ lat: BERLIN.lat + i * 0.0009, ts: t0 + i * 60_000 }));
    }
    // three minutes standing still at the end
    for (let i = 1; i <= 3; i++) {
      track.push(fix({ lat: BERLIN.lat + 9 * 0.0009, ts: t0 + (9 + i) * 60_000 }));
    }
    const s = computeTrackStats(track);
    expect(s.points).toBe(13);
    expect(s.distanceM).toBeGreaterThan(850);
    expect(s.distanceM).toBeLessThan(1050);
    expect(s.movingMs).toBe(9 * 60_000);
    expect(s.stationaryMs).toBe(3 * 60_000);
    expect(s.avgSpeed).toBeGreaterThan(1.4);
    expect(s.quality).toBe('good');
    expect(s.startTs).toBe(t0);
    expect(s.endTs).toBe(t0 + 12 * 60_000);
  });

  it('ignores implausible GPS jumps', () => {
    const t0 = 1_700_000_000_000;
    const s = computeTrackStats([
      fix({ ts: t0 }),
      fix({ ...HAMBURG, ts: t0 + 1000 }), // 255 km in one second
      fix({ ts: t0 + 2000 }),
    ]);
    expect(s.distanceM).toBe(0);
    expect(s.quality).not.toBe('good');
  });

  it('drops inaccurate fixes when enough good ones exist', () => {
    const t0 = 1_700_000_000_000;
    const s = computeTrackStats([
      fix({ ts: t0, acc: 5 }),
      fix({ lat: BERLIN.lat + 0.5, ts: t0 + 30_000, acc: 900 }),
      fix({ lat: BERLIN.lat + 0.0009, ts: t0 + 60_000, acc: 5 }),
    ]);
    expect(s.distanceM).toBeLessThan(200);
  });

  it('simplifies a noisy track', () => {
    const t0 = 1_700_000_000_000;
    const noisy = Array.from({ length: 50 }, (_, i) =>
      fix({ lat: BERLIN.lat + (i % 2) * 0.00001, ts: t0 + i * 1000 }),
    );
    expect(simplifyTrack(noisy).length).toBe(1);
  });
});

describe('geofences', () => {
  const home: Geofence = {
    id: 'g1',
    name: 'Zuhause',
    lat: BERLIN.lat,
    lon: BERLIN.lon,
    radiusM: 200,
    color: '#4caf50',
    enabled: true,
    notifyEnter: true,
    notifyExit: true,
    target: 'both',
    createdAt: 0,
  };

  const at = (offsetDeg: number, ts: number, acc = 10) =>
    fix({ lat: BERLIN.lat + offsetDeg, ts, acc });

  it('does not fire on the very first observation', () => {
    const r = evaluateGeofences([home], [], 'partner', at(0, 1000));
    expect(r.events).toHaveLength(0);
    expect(r.states[0]!.occupancy).toBe('inside');
  });

  it('fires enter and exit events', () => {
    let states: GeofenceState[] = evaluateGeofences([home], [], 'partner', at(0.01, 0)).states;
    expect(states[0]!.occupancy).toBe('outside');

    const enter = evaluateGeofences([home], states, 'partner', at(0, 200_000));
    expect(enter.events.map((e) => e.type)).toEqual(['enter']);
    states = enter.states;

    const exit = evaluateGeofences([home], states, 'partner', at(0.01, 400_000));
    expect(exit.events.map((e) => e.type)).toEqual(['exit']);
  });

  it('applies hysteresis at the boundary', () => {
    // ~0.0018 deg latitude = ~200 m, i.e. exactly on the radius
    let states = evaluateGeofences([home], [], 'partner', at(0.01, 0)).states;
    const boundary = evaluateGeofences([home], states, 'partner', at(0.0018, 100_000));
    expect(boundary.events).toHaveLength(0);
    expect(boundary.states[0]!.occupancy).toBe('outside');
  });

  it('respects enabled, target and notify flags', () => {
    const outside = evaluateGeofences([home], [], 'partner', at(0.01, 0)).states;
    const disabled = evaluateGeofences([{ ...home, enabled: false }], outside, 'partner', at(0, 100_000));
    expect(disabled.events).toHaveLength(0);

    const meOnly = evaluateGeofences([{ ...home, target: 'me' }], outside, 'partner', at(0, 100_000));
    expect(meOnly.events).toHaveLength(0);

    const noEnter = evaluateGeofences([{ ...home, notifyEnter: false }], outside, 'partner', at(0, 100_000));
    expect(noEnter.events).toHaveLength(0);
    expect(noEnter.states[0]!.occupancy).toBe('inside');
  });

  it('ignores very inaccurate fixes', () => {
    const outside = evaluateGeofences([home], [], 'partner', at(0.01, 0)).states;
    const r = evaluateGeofences([home], outside, 'partner', at(0, 100_000, 500));
    expect(r.events).toHaveLength(0);
    expect(r.states).toEqual(outside);
  });

  it('rate-limits rapid flapping', () => {
    const outside = evaluateGeofences([home], [], 'partner', at(0.01, 0)).states;
    const enter = evaluateGeofences([home], outside, 'partner', at(0, 100_000));
    const flapOut = evaluateGeofences([home], enter.states, 'partner', at(0.01, 110_000));
    expect(flapOut.events).toHaveLength(0);
  });
});

describe('send policy', () => {
  const base = { batteryLevel: 80, charging: false, paused: false };

  it('never sends while paused, not even manually', () => {
    const d = decideSend({
      config: defaultSendModeConfig,
      now: 0,
      fix: fix(),
      lastSent: null,
      lastSentAt: null,
      ...base,
      paused: true,
      manual: true,
    });
    expect(d.send).toBe(false);
    expect(d.reason).toBe('paused');
  });

  it('always sends the first fix', () => {
    const d = decideSend({ config: defaultSendModeConfig, now: 0, fix: fix(), lastSent: null, lastSentAt: null, ...base });
    expect(d).toMatchObject({ send: true, reason: 'first-fix' });
  });

  it('honours the minimum interval', () => {
    const now = 1_700_000_000_000;
    const d = decideSend({
      config: defaultSendModeConfig,
      now,
      fix: fix({ ts: now }),
      lastSent: fix({ ts: now - 5000 }),
      lastSentAt: now - 5000,
      ...base,
    });
    expect(d).toMatchObject({ send: false, reason: 'throttled' });
  });

  it('sends a keepalive after the maximum interval even when standing still', () => {
    const now = 1_700_000_000_000;
    const d = decideSend({
      config: defaultSendModeConfig,
      now,
      fix: fix({ ts: now }),
      lastSent: fix({ ts: now - 40 * 60_000 }),
      lastSentAt: now - 40 * 60_000,
      ...base,
    });
    expect(d).toMatchObject({ send: true, reason: 'keepalive' });
  });

  it('interval mode fires exactly on schedule', () => {
    const cfg: SendModeConfig = { ...defaultSendModeConfig, mode: 'interval', intervalSeconds: 120 };
    const now = 1_700_000_000_000;
    const early = decideSend({ config: cfg, now, fix: fix({ ts: now }), lastSent: fix(), lastSentAt: now - 60_000, ...base });
    expect(early.send).toBe(false);
    const due = decideSend({ config: cfg, now, fix: fix({ ts: now }), lastSent: fix(), lastSentAt: now - 121_000, ...base });
    expect(due).toMatchObject({ send: true, reason: 'interval-elapsed' });
  });

  it('movement mode waits for real displacement', () => {
    const cfg: SendModeConfig = { ...defaultSendModeConfig, mode: 'movement', movementThresholdM: 150 };
    const now = 1_700_000_000_000;
    const still = decideSend({
      config: cfg,
      now,
      fix: fix({ ts: now, lat: BERLIN.lat + 0.0002 }),
      lastSent: fix(),
      lastSentAt: now - 300_000,
      ...base,
    });
    expect(still.send).toBe(false);
    const moved = decideSend({
      config: cfg,
      now,
      fix: fix({ ts: now, lat: BERLIN.lat + 0.003 }),
      lastSent: fix(),
      lastSentAt: now - 300_000,
      ...base,
    });
    expect(moved).toMatchObject({ send: true, reason: 'moved-enough' });
  });

  it('manual mode only sends on explicit request', () => {
    const cfg: SendModeConfig = { ...defaultSendModeConfig, mode: 'manual' };
    const now = 1_700_000_000_000;
    expect(decideSend({ config: cfg, now, fix: fix(), lastSent: null, lastSentAt: null, ...base }).send).toBe(false);
    expect(
      decideSend({ config: cfg, now, fix: fix(), lastSent: null, lastSentAt: null, ...base, manual: true }).send,
    ).toBe(true);
  });

  it('classifies motion from speed', () => {
    expect(classifyMotion(0.1)).toBe('still');
    expect(classifyMotion(1.4)).toBe('walking');
    expect(classifyMotion(3.5)).toBe('running');
    expect(classifyMotion(6)).toBe('cycling');
    expect(classifyMotion(25)).toBe('driving');
    expect(classifyMotion(null)).toBe('unknown');
    expect(classifyMotion(25, 'walking')).toBe('walking');
  });

  it('smart mode speeds up with motion and slows down on low battery', () => {
    const cfg = defaultSendModeConfig;
    const still = smartIntervalSeconds({ motion: 'still', batteryLevel: 80, charging: false, config: cfg });
    const walking = smartIntervalSeconds({ motion: 'walking', batteryLevel: 80, charging: false, config: cfg });
    const driving = smartIntervalSeconds({ motion: 'driving', batteryLevel: 80, charging: false, config: cfg });
    expect(still).toBeGreaterThan(walking);
    expect(walking).toBeGreaterThan(driving);

    const lowBattery = smartIntervalSeconds({ motion: 'driving', batteryLevel: 8, charging: false, config: cfg });
    expect(lowBattery).toBeGreaterThan(driving);

    const charging = smartIntervalSeconds({ motion: 'driving', batteryLevel: 8, charging: true, config: cfg });
    expect(charging).toBeLessThan(lowBattery);
  });

  it('clamps smart intervals to the configured bounds', () => {
    const cfg: SendModeConfig = { ...defaultSendModeConfig, minIntervalSeconds: 60, maxIntervalSeconds: 300 };
    expect(smartIntervalSeconds({ motion: 'driving', batteryLevel: 100, charging: true, config: cfg })).toBe(60);
    expect(smartIntervalSeconds({ motion: 'still', batteryLevel: 3, charging: false, config: cfg })).toBe(300);
  });

  it('scales the battery factor monotonically', () => {
    expect(batteryFactor(100, false)).toBeLessThan(batteryFactor(30, false));
    expect(batteryFactor(30, false)).toBeLessThan(batteryFactor(15, false));
    expect(batteryFactor(15, false)).toBeLessThan(batteryFactor(4, false));
    expect(batteryFactor(4, true)).toBeLessThan(batteryFactor(4, false));
  });

  it('drops hopeless fixes', () => {
    const now = 1_700_000_000_000;
    const d = decideSend({
      config: defaultSendModeConfig,
      now,
      fix: fix({ acc: 2000, ts: now }),
      lastSent: null,
      lastSentAt: null,
      ...base,
    });
    expect(d).toMatchObject({ send: false, reason: 'too-inaccurate' });
  });
});

describe('pause and retention', () => {
  it('computes pause end times', () => {
    const now = Date.UTC(2026, 0, 15, 10, 0, 0);
    expect(pauseUntil('15m', now)).toBe(now + 900_000);
    expect(pauseUntil('1h', now)).toBe(now + 3_600_000);
    expect(pauseUntil('indefinite', now)).toBeNull();
    expect(pauseUntil('tomorrow', now)!).toBeGreaterThan(now);
  });

  it('expires timed pauses', () => {
    const now = 1_700_000_000_000;
    expect(isPaused({ paused: true, pausedUntil: now + 1000 }, now)).toBe(true);
    expect(isPaused({ paused: true, pausedUntil: now - 1000 }, now)).toBe(false);
    expect(isPaused({ paused: true, pausedUntil: null }, now)).toBe(true);
    expect(isPaused({ paused: false, pausedUntil: null }, now)).toBe(false);
  });

  it('maps retention policies to cut-offs', () => {
    const now = 1_700_000_000_000;
    expect(retentionCutoff('forever', now)).toBeNull();
    expect(retentionCutoff('never', now)).toBe(now);
    expect(retentionCutoff('24h', now)).toBe(now - 86_400_000);
    expect(retentionCutoff('7d', now)).toBe(now - 7 * 86_400_000);
    expect(retentionCutoff('30d', now)).toBe(now - 30 * 86_400_000);
  });
});

describe('export', () => {
  it('writes valid looking GPX', () => {
    const gpx = toGpx([fix({ alt: 40, speed: 2 }), fix({ ts: 1_700_000_060_000, lat: BERLIN.lat + 0.001 })], {
      name: 'Test & <Track>',
    });
    expect(gpx).toContain('<?xml version="1.0" encoding="UTF-8"?>');
    expect(gpx).toContain('<gpx version="1.1"');
    expect(gpx).toContain('lat="52.5200080"');
    expect(gpx).toContain('<ele>40.0</ele>');
    expect(gpx).not.toContain('<Track>');
    expect((gpx.match(/<trkpt /g) ?? []).length).toBe(2);
  });

  it('builds a geo: uri', () => {
    expect(geoUri(52.5, 13.4)).toBe('geo:52.500000,13.400000?z=16');
    expect(geoUri(52.5, 13.4, 'Zu Hause')).toContain('(Zu%20Hause)');
  });
});
