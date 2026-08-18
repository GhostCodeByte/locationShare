import fs from 'node:fs';
import path from 'node:path';

function int(env: NodeJS.ProcessEnv, name: string, fallback: number): number {
  const raw = env[name];
  if (raw === undefined || raw === '') return fallback;
  const v = Number.parseInt(raw, 10);
  if (!Number.isFinite(v) || v <= 0) throw new Error(`${name} must be a positive integer`);
  return v;
}

function bool(env: NodeJS.ProcessEnv, name: string, fallback: boolean): boolean {
  const raw = env[name];
  if (raw === undefined || raw === '') return fallback;
  return raw === '1' || raw.toLowerCase() === 'true';
}

export interface Config {
  host: string;
  port: number;
  serverName: string;
  dataDir: string;
  dbFile: string;
  logLevel: string;
  /** Registration can be closed once both devices are set up. */
  registrationOpen: boolean;
  /** Optional shared secret required for registration (invite style). */
  registrationToken: string | null;
  maxMessageBytes: number;
  messageTtlSeconds: number;
  pairingTtlSeconds: number;
  maxQueuePerDevice: number;
  maxLongPollSeconds: number;
  /** Devices that have not been seen for this long are pruned. */
  deviceIdleTtlSeconds: number;
  rateLimitMax: number;
  rateLimitWindowSeconds: number;
  registerRateLimitMax: number;
  trustProxy: boolean;
  tls: { cert: string; key: string } | null;
}

export function loadConfig(env = process.env): Config {
  const dataDir = env.DATA_DIR ?? '/data';
  const certFile = env.TLS_CERT_FILE;
  const keyFile = env.TLS_KEY_FILE;

  const tls =
    certFile && keyFile
      ? { cert: fs.readFileSync(certFile, 'utf8'), key: fs.readFileSync(keyFile, 'utf8') }
      : null;

  return {
    host: env.HOST ?? '0.0.0.0',
    port: int(env, 'PORT', 8443),
    serverName: env.SERVER_NAME ?? 'locationshare-relay',
    dataDir,
    dbFile: env.DB_FILE ?? path.join(dataDir, 'relay.sqlite'),
    // Default to warnings only. Request logging is disabled outright; see index.ts.
    logLevel: env.LOG_LEVEL ?? 'warn',
    registrationOpen: bool(env, 'REGISTRATION_OPEN', true),
    registrationToken: env.REGISTRATION_TOKEN && env.REGISTRATION_TOKEN.length > 0 ? env.REGISTRATION_TOKEN : null,
    maxMessageBytes: int(env, 'MAX_MESSAGE_BYTES', 16 * 1024),
    messageTtlSeconds: int(env, 'MESSAGE_TTL_SECONDS', 24 * 3600),
    pairingTtlSeconds: int(env, 'PAIRING_TTL_SECONDS', 10 * 60),
    maxQueuePerDevice: int(env, 'MAX_QUEUE_PER_DEVICE', 200),
    maxLongPollSeconds: int(env, 'MAX_LONG_POLL_SECONDS', 25),
    deviceIdleTtlSeconds: int(env, 'DEVICE_IDLE_TTL_SECONDS', 180 * 24 * 3600),
    rateLimitMax: int(env, 'RATE_LIMIT_MAX', 600),
    rateLimitWindowSeconds: int(env, 'RATE_LIMIT_WINDOW_SECONDS', 60),
    registerRateLimitMax: int(env, 'REGISTER_RATE_LIMIT_MAX', 10),
    trustProxy: bool(env, 'TRUST_PROXY', false),
    tls,
  };
}
