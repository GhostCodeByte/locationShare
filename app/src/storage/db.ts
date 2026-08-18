import { open, type DB } from '@op-engineering/op-sqlite';
import type { Geofence, GeofenceState, LocationFix, MotionMode } from '@locshare/protocol';
import { loadDatabaseKey } from './keystore';

/**
 * Local history and geofence storage.
 *
 * The database is encrypted with SQLCipher using a key from the OS keystore.
 * Nothing in here is ever uploaded: the relay has no endpoint that accepts a
 * track, a geofence or a statistic.
 */

export type Subject = 'me' | 'partner';

let db: DB | null = null;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS fixes (
  id       INTEGER PRIMARY KEY AUTOINCREMENT,
  subject  TEXT NOT NULL,
  ts       INTEGER NOT NULL,
  lat      REAL NOT NULL,
  lon      REAL NOT NULL,
  acc      REAL NOT NULL,
  speed    REAL,
  heading  REAL,
  alt      REAL,
  alt_acc  REAL,
  battery  INTEGER,
  charging INTEGER,
  motion   TEXT,
  manual   INTEGER NOT NULL DEFAULT 0,
  UNIQUE (subject, ts)
);
CREATE INDEX IF NOT EXISTS idx_fixes_subject_ts ON fixes(subject, ts);

CREATE TABLE IF NOT EXISTS geofences (
  id           TEXT PRIMARY KEY,
  name         TEXT NOT NULL,
  lat          REAL NOT NULL,
  lon          REAL NOT NULL,
  radius_m     REAL NOT NULL,
  color        TEXT NOT NULL,
  enabled      INTEGER NOT NULL DEFAULT 1,
  notify_enter INTEGER NOT NULL DEFAULT 1,
  notify_exit  INTEGER NOT NULL DEFAULT 1,
  target       TEXT NOT NULL DEFAULT 'both',
  created_at   INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS geofence_states (
  geofence_id   TEXT NOT NULL,
  subject       TEXT NOT NULL,
  occupancy     TEXT NOT NULL,
  since         INTEGER NOT NULL,
  last_event_ts INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (geofence_id, subject)
);

-- Fixes that could not be uploaded yet (offline / server unreachable).
CREATE TABLE IF NOT EXISTS outbox (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  ts         INTEGER NOT NULL,
  payload    TEXT NOT NULL,
  attempts   INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
`;

export async function initDatabase(): Promise<DB> {
  if (db) return db;
  const encryptionKey = await loadDatabaseKey();
  db = open({ name: 'locationshare.sqlite', encryptionKey });
  await db.execute('PRAGMA journal_mode = WAL');
  for (const stmt of SCHEMA.split(';')) {
    const s = stmt.trim();
    if (s) await db.execute(s);
  }
  return db;
}

function handle(): DB {
  if (!db) throw new Error('database not initialised');
  return db;
}

/* --- fixes ------------------------------------------------------------- */

interface FixRow {
  ts: number;
  lat: number;
  lon: number;
  acc: number;
  speed: number | null;
  heading: number | null;
  alt: number | null;
  alt_acc: number | null;
  battery: number | null;
  charging: number | null;
  motion: string | null;
  manual: number;
}

const toFix = (r: FixRow): LocationFix => ({
  ts: r.ts,
  lat: r.lat,
  lon: r.lon,
  acc: r.acc,
  speed: r.speed,
  heading: r.heading,
  alt: r.alt,
  altAcc: r.alt_acc,
  battery: r.battery,
  charging: r.charging === null ? null : r.charging === 1,
  motion: (r.motion as MotionMode | null) ?? null,
  manual: r.manual === 1,
});

export async function insertFix(subject: Subject, fix: LocationFix): Promise<void> {
  await handle().execute(
    `INSERT OR IGNORE INTO fixes
       (subject, ts, lat, lon, acc, speed, heading, alt, alt_acc, battery, charging, motion, manual)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      subject,
      fix.ts,
      fix.lat,
      fix.lon,
      fix.acc,
      fix.speed ?? null,
      fix.heading ?? null,
      fix.alt ?? null,
      fix.altAcc ?? null,
      fix.battery ?? null,
      fix.charging == null ? null : fix.charging ? 1 : 0,
      fix.motion ?? null,
      fix.manual ? 1 : 0,
    ],
  );
}

export async function insertFixes(subject: Subject, fixes: LocationFix[]): Promise<void> {
  for (const fix of fixes) await insertFix(subject, fix);
}

export async function getFixes(subject: Subject, fromTs: number, toTs: number, limit = 20000): Promise<LocationFix[]> {
  const res = await handle().execute(
    'SELECT * FROM fixes WHERE subject = ? AND ts >= ? AND ts <= ? ORDER BY ts ASC LIMIT ?',
    [subject, fromTs, toTs, limit],
  );
  return (res.rows as unknown as FixRow[]).map(toFix);
}

export async function getLatestFix(subject: Subject): Promise<LocationFix | null> {
  const res = await handle().execute('SELECT * FROM fixes WHERE subject = ? ORDER BY ts DESC LIMIT 1', [subject]);
  const rows = res.rows as unknown as FixRow[];
  return rows.length > 0 ? toFix(rows[0]!) : null;
}

export async function countFixes(subject: Subject): Promise<number> {
  const res = await handle().execute('SELECT COUNT(*) AS n FROM fixes WHERE subject = ?', [subject]);
  return Number((res.rows as unknown as Array<{ n: number }>)[0]?.n ?? 0);
}

export async function deleteFixes(subject?: Subject): Promise<void> {
  if (subject) await handle().execute('DELETE FROM fixes WHERE subject = ?', [subject]);
  else await handle().execute('DELETE FROM fixes');
}

/** Applies the user's retention policy. */
export async function pruneFixes(cutoff: number | null): Promise<void> {
  if (cutoff === null) return;
  await handle().execute('DELETE FROM fixes WHERE ts < ?', [cutoff]);
}

/* --- geofences ----------------------------------------------------------- */

interface GeofenceRow {
  id: string;
  name: string;
  lat: number;
  lon: number;
  radius_m: number;
  color: string;
  enabled: number;
  notify_enter: number;
  notify_exit: number;
  target: string;
  created_at: number;
}

const toGeofence = (r: GeofenceRow): Geofence => ({
  id: r.id,
  name: r.name,
  lat: r.lat,
  lon: r.lon,
  radiusM: r.radius_m,
  color: r.color,
  enabled: r.enabled === 1,
  notifyEnter: r.notify_enter === 1,
  notifyExit: r.notify_exit === 1,
  target: r.target as Geofence['target'],
  createdAt: r.created_at,
});

export async function listGeofences(): Promise<Geofence[]> {
  const res = await handle().execute('SELECT * FROM geofences ORDER BY created_at ASC');
  return (res.rows as unknown as GeofenceRow[]).map(toGeofence);
}

export async function upsertGeofence(g: Geofence): Promise<void> {
  await handle().execute(
    `INSERT INTO geofences (id, name, lat, lon, radius_m, color, enabled, notify_enter, notify_exit, target, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       name = excluded.name, lat = excluded.lat, lon = excluded.lon, radius_m = excluded.radius_m,
       color = excluded.color, enabled = excluded.enabled, notify_enter = excluded.notify_enter,
       notify_exit = excluded.notify_exit, target = excluded.target`,
    [
      g.id,
      g.name,
      g.lat,
      g.lon,
      g.radiusM,
      g.color,
      g.enabled ? 1 : 0,
      g.notifyEnter ? 1 : 0,
      g.notifyExit ? 1 : 0,
      g.target,
      g.createdAt,
    ],
  );
}

export async function deleteGeofence(id: string): Promise<void> {
  await handle().execute('DELETE FROM geofences WHERE id = ?', [id]);
  await handle().execute('DELETE FROM geofence_states WHERE geofence_id = ?', [id]);
}

export async function loadGeofenceStates(): Promise<GeofenceState[]> {
  const res = await handle().execute('SELECT * FROM geofence_states');
  return (res.rows as unknown as Array<{
    geofence_id: string;
    subject: string;
    occupancy: string;
    since: number;
    last_event_ts: number;
  }>).map((r) => ({
    geofenceId: r.geofence_id,
    subject: r.subject as Subject,
    occupancy: r.occupancy as GeofenceState['occupancy'],
    since: r.since,
    lastEventTs: r.last_event_ts,
  }));
}

export async function saveGeofenceStates(states: GeofenceState[]): Promise<void> {
  for (const s of states) {
    await handle().execute(
      `INSERT INTO geofence_states (geofence_id, subject, occupancy, since, last_event_ts)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(geofence_id, subject) DO UPDATE SET
         occupancy = excluded.occupancy, since = excluded.since, last_event_ts = excluded.last_event_ts`,
      [s.geofenceId, s.subject, s.occupancy, s.since, s.lastEventTs],
    );
  }
}

/* --- outbox --------------------------------------------------------------- */

export async function enqueueOutbox(payload: unknown, ts: number): Promise<void> {
  await handle().execute('INSERT INTO outbox (ts, payload, created_at) VALUES (?, ?, ?)', [
    ts,
    JSON.stringify(payload),
    Date.now(),
  ]);
  // Bound the backlog: keep the newest 500 entries only.
  await handle().execute(
    'DELETE FROM outbox WHERE id NOT IN (SELECT id FROM outbox ORDER BY id DESC LIMIT 500)',
  );
}

export async function peekOutbox(limit = 20): Promise<Array<{ id: number; payload: unknown; ts: number }>> {
  const res = await handle().execute('SELECT id, ts, payload FROM outbox ORDER BY id ASC LIMIT ?', [limit]);
  return (res.rows as unknown as Array<{ id: number; ts: number; payload: string }>).map((r) => ({
    id: r.id,
    ts: r.ts,
    payload: JSON.parse(r.payload) as unknown,
  }));
}

export async function dropOutbox(ids: number[]): Promise<void> {
  if (ids.length === 0) return;
  await handle().execute(`DELETE FROM outbox WHERE id IN (${ids.map(() => '?').join(',')})`, ids);
}

export async function clearOutbox(): Promise<void> {
  await handle().execute('DELETE FROM outbox');
}

/** Used by "delete all location data". */
export async function wipeDatabase(): Promise<void> {
  await handle().execute('DELETE FROM fixes');
  await handle().execute('DELETE FROM geofence_states');
  await handle().execute('DELETE FROM outbox');
}
