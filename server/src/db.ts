import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';

export type DB = Database.Database;

/**
 * Storage schema.
 *
 * Note what is *not* here: no coordinates, no plaintext payloads, no geofences,
 * no delivery history, no access logs. `messages.msg` is an opaque AEAD blob
 * and is deleted as soon as the recipient acknowledges it.
 */
const SCHEMA = `
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS devices (
  id           TEXT PRIMARY KEY,
  sign_pk      TEXT NOT NULL UNIQUE,
  kx_pk        TEXT NOT NULL,
  token_hash   TEXT NOT NULL UNIQUE,
  created_at   INTEGER NOT NULL,
  last_seen_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS pairings (
  id            TEXT PRIMARY KEY,
  initiator     TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  target        TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  pairing_nonce TEXT NOT NULL,
  sealed_init   TEXT NOT NULL,
  sealed_accept TEXT,
  state         TEXT NOT NULL,
  attempts_left INTEGER NOT NULL,
  confirmed_initiator INTEGER NOT NULL DEFAULT 0,
  confirmed_target    INTEGER NOT NULL DEFAULT 0,
  created_at    INTEGER NOT NULL,
  expires_at    INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_pairings_target ON pairings(target, state);
CREATE INDEX IF NOT EXISTS idx_pairings_expiry ON pairings(expires_at);

-- An established pairing. Exactly one row per device pair; a device can only
-- ever appear in a single link, which enforces the "exactly two people" rule.
CREATE TABLE IF NOT EXISTS links (
  device_a   TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  device_b   TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (device_a, device_b)
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_links_a ON links(device_a);
CREATE UNIQUE INDEX IF NOT EXISTS idx_links_b ON links(device_b);

CREATE TABLE IF NOT EXISTS messages (
  id          TEXT PRIMARY KEY,
  to_device   TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  from_device TEXT NOT NULL,
  msg         TEXT NOT NULL,
  received_at INTEGER NOT NULL,
  expires_at  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_messages_to ON messages(to_device, received_at);
CREATE INDEX IF NOT EXISTS idx_messages_expiry ON messages(expires_at);
`;

export function openDatabase(file: string): DB {
  if (file !== ':memory:') {
    fs.mkdirSync(path.dirname(file), { recursive: true });
  }
  const db = new Database(file);
  db.exec(SCHEMA);
  return db;
}

export interface DeviceRow {
  id: string;
  sign_pk: string;
  kx_pk: string;
  token_hash: string;
  created_at: number;
  last_seen_at: number;
}

export interface PairingRow {
  id: string;
  initiator: string;
  target: string;
  pairing_nonce: string;
  sealed_init: string;
  sealed_accept: string | null;
  state: string;
  attempts_left: number;
  confirmed_initiator: number;
  confirmed_target: number;
  created_at: number;
  expires_at: number;
}

export interface MessageRow {
  id: string;
  to_device: string;
  from_device: string;
  msg: string;
  received_at: number;
  expires_at: number;
}
