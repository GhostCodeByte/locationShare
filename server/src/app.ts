import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';
import rateLimit from '@fastify/rate-limit';
import { fromBase64, verifyRegistration } from '@locshare/protocol';
import { initNodeSodium } from '@locshare/protocol/node';
import type { Config } from './config';
import { openDatabase, type DB, type DeviceRow, type MessageRow, type PairingRow } from './db';
import { hashToken, isDeviceId, normaliseDeviceId, randomDeviceId, randomId, randomToken } from './lib/ids';
import { BadRequest, b64Bytes, int, obj, sealedBlob, sealedMessage, str, stringArray } from './lib/validate';
import { Waiters } from './lib/waiters';

declare module 'fastify' {
  interface FastifyRequest {
    device?: DeviceRow;
  }
}

export interface AppDeps {
  config: Config;
  db?: DB;
}

export interface App {
  fastify: FastifyInstance;
  db: DB;
  waiters: Waiters;
  sweep: (now?: number) => void;
}

/** Registration signatures older than this are rejected. */
const REGISTRATION_SKEW_MS = 10 * 60 * 1000;
const MAX_ACCEPT_ATTEMPTS = 5;

export async function buildApp(deps: AppDeps): Promise<App> {
  const { config } = deps;
  await initNodeSodium();

  const db = deps.db ?? openDatabase(config.dbFile);
  const waiters = new Waiters();

  const fastify = Fastify({
    // Never log request bodies, headers or URLs with parameters.
    disableRequestLogging: true,
    logger: { level: config.logLevel },
    bodyLimit: config.maxMessageBytes + 4096,
    trustProxy: config.trustProxy,
    genReqId: () => '-',
    // Direct TLS for private-network deployments where the app pins the
    // certificate fingerprint instead of trusting a public CA.
    ...(config.tls ? { https: { key: config.tls.key, cert: config.tls.cert } } : {}),
  });

  await fastify.register(rateLimit, {
    global: true,
    max: config.rateLimitMax,
    timeWindow: config.rateLimitWindowSeconds * 1000,
    // Do not keep any per-IP history longer than the window itself.
    allowList: [],
    keyGenerator: (req) => req.ip,
  });

  fastify.setErrorHandler((err, _req, reply) => {
    if (err instanceof BadRequest) {
      return reply.code(400).send({ error: err.message, detail: err.detail });
    }
    if ((err as { statusCode?: number }).statusCode === 429) {
      return reply.code(429).send({ error: 'rate-limited' });
    }
    if ((err as { statusCode?: number }).statusCode === 413) {
      return reply.code(413).send({ error: 'payload-too-large' });
    }
    fastify.log.error({ err: (err as Error)?.message }, 'unhandled error');
    return reply.code(500).send({ error: 'internal-error' });
  });

  fastify.setNotFoundHandler((_req, reply) => reply.code(404).send({ error: 'not-found' }));

  /* --- statements --------------------------------------------------- */

  const q = {
    deviceByToken: db.prepare<[string], DeviceRow>('SELECT * FROM devices WHERE token_hash = ?'),
    deviceById: db.prepare<[string], DeviceRow>('SELECT * FROM devices WHERE id = ?'),
    deviceBySignPk: db.prepare<[string], DeviceRow>('SELECT * FROM devices WHERE sign_pk = ?'),
    insertDevice: db.prepare(
      'INSERT INTO devices (id, sign_pk, kx_pk, token_hash, created_at, last_seen_at) VALUES (?, ?, ?, ?, ?, ?)',
    ),
    rotateDevice: db.prepare('UPDATE devices SET kx_pk = ?, token_hash = ?, last_seen_at = ? WHERE id = ?'),
    touchDevice: db.prepare('UPDATE devices SET last_seen_at = ? WHERE id = ?'),
    deleteDevice: db.prepare('DELETE FROM devices WHERE id = ?'),

    linkOf: db.prepare<[string, string], { device_a: string; device_b: string }>(
      'SELECT device_a, device_b FROM links WHERE device_a = ? OR device_b = ?',
    ),
    insertLink: db.prepare('INSERT INTO links (device_a, device_b, created_at) VALUES (?, ?, ?)'),
    deleteLinkFor: db.prepare('DELETE FROM links WHERE device_a = ? OR device_b = ?'),

    insertPairing: db.prepare(
      `INSERT INTO pairings (id, initiator, target, pairing_nonce, sealed_init, state, attempts_left, created_at, expires_at)
       VALUES (?, ?, ?, ?, ?, 'pending', ?, ?, ?)`,
    ),
    pairingById: db.prepare<[string], PairingRow>('SELECT * FROM pairings WHERE id = ?'),
    pendingFor: db.prepare<[string, number], PairingRow>(
      "SELECT * FROM pairings WHERE target = ? AND state = 'pending' AND expires_at > ? ORDER BY created_at DESC LIMIT 10",
    ),
    openPairingsOf: db.prepare<[string, string, number], { n: number }>(
      "SELECT COUNT(*) AS n FROM pairings WHERE (initiator = ? OR target = ?) AND state IN ('pending','accepted') AND expires_at > ?",
    ),
    acceptPairing: db.prepare("UPDATE pairings SET sealed_accept = ?, state = 'accepted' WHERE id = ?"),
    decAttempts: db.prepare('UPDATE pairings SET attempts_left = attempts_left - 1 WHERE id = ?'),
    confirmInitiator: db.prepare('UPDATE pairings SET confirmed_initiator = 1 WHERE id = ?'),
    confirmTarget: db.prepare('UPDATE pairings SET confirmed_target = 1 WHERE id = ?'),
    setConfirmed: db.prepare("UPDATE pairings SET state = 'confirmed' WHERE id = ?"),
    deletePairing: db.prepare('DELETE FROM pairings WHERE id = ?'),
    deletePairingsOf: db.prepare('DELETE FROM pairings WHERE initiator = ? OR target = ?'),

    insertMessage: db.prepare(
      'INSERT INTO messages (id, to_device, from_device, msg, received_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)',
    ),
    inbox: db.prepare<[string, number, number], MessageRow>(
      'SELECT * FROM messages WHERE to_device = ? AND expires_at > ? ORDER BY received_at ASC LIMIT ?',
    ),
    queueSize: db.prepare<[string], { n: number }>('SELECT COUNT(*) AS n FROM messages WHERE to_device = ?'),
    trimQueue: db.prepare(
      `DELETE FROM messages WHERE id IN (
         SELECT id FROM messages WHERE to_device = ? ORDER BY received_at ASC LIMIT ?
       )`,
    ),
    deleteMessage: db.prepare('DELETE FROM messages WHERE id = ? AND to_device = ?'),
    deleteMessagesOf: db.prepare('DELETE FROM messages WHERE to_device = ? OR from_device = ?'),

    expireMessages: db.prepare('DELETE FROM messages WHERE expires_at <= ?'),
    expirePairings: db.prepare('DELETE FROM pairings WHERE expires_at <= ?'),
    expireDevices: db.prepare(
      'DELETE FROM devices WHERE last_seen_at <= ? AND id NOT IN (SELECT device_a FROM links UNION SELECT device_b FROM links)',
    ),
  };

  /* --- helpers -------------------------------------------------------- */

  function partnerOf(deviceId: string): string | null {
    const link = q.linkOf.get(deviceId, deviceId);
    if (!link) return null;
    return link.device_a === deviceId ? link.device_b : link.device_a;
  }

  function requireAuth(req: FastifyRequest): DeviceRow {
    const header = req.headers.authorization;
    if (!header || !header.startsWith('Bearer ')) throw new Unauthorised();
    const device = q.deviceByToken.get(hashToken(header.slice(7).trim()));
    if (!device) throw new Unauthorised();
    q.touchDevice.run(Date.now(), device.id);
    return device;
  }

  class Unauthorised extends Error {}

  fastify.addHook('onRequest', async (req, reply) => {
    if (req.url.startsWith('/v1/devices/register') || req.url === '/v1/health' || req.url === '/health') return;
    try {
      req.device = requireAuth(req);
    } catch {
      return reply.code(401).send({ error: 'unauthorised' });
    }
  });

  const dev = (req: FastifyRequest): DeviceRow => {
    if (!req.device) throw new Error('missing device on authenticated route');
    return req.device;
  };

  function sweep(now = Date.now()): void {
    q.expireMessages.run(now);
    q.expirePairings.run(now);
    q.expireDevices.run(now - config.deviceIdleTtlSeconds * 1000);
  }

  /* --- health --------------------------------------------------------- */

  const health = () => ({
    ok: true as const,
    name: config.serverName,
    apiVersion: 1,
    serverTime: Date.now(),
    limits: {
      maxMessageBytes: config.maxMessageBytes,
      messageTtlSeconds: config.messageTtlSeconds,
      pairingTtlSeconds: config.pairingTtlSeconds,
      maxQueuePerDevice: config.maxQueuePerDevice,
      maxLongPollSeconds: config.maxLongPollSeconds,
    },
  });

  fastify.get('/health', async () => health());
  fastify.get('/v1/health', async () => health());

  /* --- registration ---------------------------------------------------- */

  fastify.post(
    '/v1/devices/register',
    { config: { rateLimit: { max: config.registerRateLimitMax, timeWindow: config.rateLimitWindowSeconds * 1000 } } },
    async (req, reply) => {
      if (!config.registrationOpen) return reply.code(403).send({ error: 'registration-closed' });

      const body = obj(req.body, 'body');
      if (config.registrationToken) {
        const provided = typeof body.registrationToken === 'string' ? body.registrationToken : '';
        if (!timingSafeEqualStr(provided, config.registrationToken)) {
          return reply.code(403).send({ error: 'registration-token-invalid' });
        }
      }

      const signPk = b64Bytes(body.signPk, 'signPk', 32);
      const kxPk = b64Bytes(body.kxPk, 'kxPk', 32);
      const ts = int(body.ts, 'ts', 0, Number.MAX_SAFE_INTEGER);
      const sig = b64Bytes(body.sig, 'sig', 64);

      if (Math.abs(Date.now() - ts) > REGISTRATION_SKEW_MS) {
        return reply.code(400).send({ error: 'timestamp-out-of-range' });
      }

      const ok = verifyRegistration(
        { signPk: fromBase64(signPk), kxPk: fromBase64(kxPk) },
        ts,
        fromBase64(sig),
      );
      if (!ok) return reply.code(400).send({ error: 'bad-signature' });

      const now = Date.now();
      const token = randomToken();

      // Re-registering with the same identity key rotates the bearer token
      // (e.g. after an app reinstall from an encrypted backup) and keeps the
      // existing device id, so an established pairing survives.
      const existing = q.deviceBySignPk.get(signPk);
      if (existing) {
        q.rotateDevice.run(kxPk, hashToken(token), now, existing.id);
        return { deviceId: existing.id, deviceToken: token, serverTime: now };
      }

      let deviceId = randomDeviceId();
      for (let i = 0; i < 5 && q.deviceById.get(deviceId); i++) deviceId = randomDeviceId();
      q.insertDevice.run(deviceId, signPk, kxPk, hashToken(token), now, now);
      return { deviceId, deviceToken: token, serverTime: now };
    },
  );

  /** Full self-destruct: device row, link, pairings and queued blobs. */
  fastify.delete('/v1/devices/me', async (req) => {
    const me = dev(req);
    const partner = partnerOf(me.id);
    q.deleteMessagesOf.run(me.id, me.id);
    q.deletePairingsOf.run(me.id, me.id);
    q.deleteLinkFor.run(me.id, me.id);
    q.deleteDevice.run(me.id);
    if (partner) waiters.notify(partner);
    return { ok: true };
  });

  /* --- pairing ---------------------------------------------------------- */

  fastify.post('/v1/pair/request', async (req, reply) => {
    const me = dev(req);
    const body = obj(req.body, 'body');
    const target = normaliseDeviceId(str(body.targetDeviceId, 'targetDeviceId', 32));
    if (!isDeviceId(target)) return reply.code(400).send({ error: 'invalid-device-id' });
    if (target === me.id) return reply.code(400).send({ error: 'cannot-pair-with-self' });
    if (!q.deviceById.get(target)) return reply.code(404).send({ error: 'unknown-device' });

    if (partnerOf(me.id)) return reply.code(409).send({ error: 'already-paired' });
    if (partnerOf(target)) return reply.code(409).send({ error: 'target-already-paired' });

    const now = Date.now();
    const open = q.openPairingsOf.get(me.id, me.id, now);
    if ((open?.n ?? 0) >= 3) return reply.code(429).send({ error: 'too-many-open-pairings' });

    const pairingNonce = b64Bytes(body.pairingNonce, 'pairingNonce', 16);
    const sealedInit = sealedBlob(body.sealedInit, 'sealedInit', 2048);

    const pairingId = randomId();
    const expiresAt = now + config.pairingTtlSeconds * 1000;
    q.insertPairing.run(
      pairingId,
      me.id,
      target,
      pairingNonce,
      JSON.stringify(sealedInit),
      MAX_ACCEPT_ATTEMPTS,
      now,
      expiresAt,
    );
    return { pairingId, expiresAt };
  });

  fastify.get('/v1/pair/pending', async (req) => {
    const me = dev(req);
    const rows = q.pendingFor.all(me.id, Date.now());
    return {
      items: rows.map((r) => ({
        pairingId: r.id,
        fromDeviceId: r.initiator,
        pairingNonce: r.pairing_nonce,
        sealedInit: JSON.parse(r.sealed_init),
        createdAt: r.created_at,
        expiresAt: r.expires_at,
        attemptsLeft: r.attempts_left,
      })),
    };
  });

  fastify.post('/v1/pair/accept', async (req, reply) => {
    const me = dev(req);
    const body = obj(req.body, 'body');
    const pairingId = str(body.pairingId, 'pairingId', 64);
    const sealedAccept = sealedBlob(body.sealedAccept, 'sealedAccept', 2048);

    const row = q.pairingById.get(pairingId);
    if (!row || row.expires_at <= Date.now()) return reply.code(404).send({ error: 'pairing-not-found' });
    if (row.target !== me.id) return reply.code(403).send({ error: 'not-your-pairing' });
    if (row.state !== 'pending') return reply.code(409).send({ error: 'pairing-not-pending' });
    if (row.attempts_left <= 0) {
      q.deletePairing.run(pairingId);
      return reply.code(429).send({ error: 'too-many-attempts' });
    }
    if (partnerOf(me.id) || partnerOf(row.initiator)) return reply.code(409).send({ error: 'already-paired' });

    q.acceptPairing.run(JSON.stringify(sealedAccept), pairingId);
    waiters.notify(row.initiator);
    return { ok: true };
  });

  /**
   * Reports a failed code entry so the relay can burn an attempt. The relay
   * cannot verify this itself - it never sees the code - so the honest client
   * calls it after an AEAD failure.
   */
  fastify.post('/v1/pair/attempt-failed', async (req, reply) => {
    const me = dev(req);
    const body = obj(req.body, 'body');
    const pairingId = str(body.pairingId, 'pairingId', 64);
    const row = q.pairingById.get(pairingId);
    if (!row) return reply.code(404).send({ error: 'pairing-not-found' });
    if (row.target !== me.id) return reply.code(403).send({ error: 'not-your-pairing' });
    q.decAttempts.run(pairingId);
    const updated = q.pairingById.get(pairingId);
    if (updated && updated.attempts_left <= 0) q.deletePairing.run(pairingId);
    return { attemptsLeft: Math.max(0, (updated?.attempts_left ?? 0)) };
  });

  fastify.get<{ Params: { id: string } }>('/v1/pair/:id', async (req, reply) => {
    const me = dev(req);
    const row = q.pairingById.get(req.params.id);
    if (!row) return reply.code(404).send({ error: 'pairing-not-found' });
    if (row.initiator !== me.id && row.target !== me.id) return reply.code(403).send({ error: 'not-your-pairing' });
    return {
      pairingId: row.id,
      state: row.expires_at <= Date.now() && row.state !== 'confirmed' ? 'expired' : row.state,
      fromDeviceId: row.initiator,
      targetDeviceId: row.target,
      pairingNonce: row.pairing_nonce,
      sealedInit: JSON.parse(row.sealed_init),
      sealedAccept: row.sealed_accept ? JSON.parse(row.sealed_accept) : undefined,
      expiresAt: row.expires_at,
      confirmedByInitiator: row.confirmed_initiator === 1,
      confirmedByTarget: row.confirmed_target === 1,
    };
  });

  /**
   * Called by each device *after* the user compared the safety number. Only
   * when both sides confirm does the relay create the link that allows message
   * relaying.
   */
  fastify.post('/v1/pair/confirm', async (req, reply) => {
    const me = dev(req);
    const body = obj(req.body, 'body');
    const pairingId = str(body.pairingId, 'pairingId', 64);
    const row = q.pairingById.get(pairingId);
    if (!row) return reply.code(404).send({ error: 'pairing-not-found' });
    if (row.initiator !== me.id && row.target !== me.id) return reply.code(403).send({ error: 'not-your-pairing' });
    if (row.state === 'pending') return reply.code(409).send({ error: 'pairing-not-accepted' });
    if (row.expires_at <= Date.now() && row.state !== 'confirmed') {
      return reply.code(410).send({ error: 'pairing-expired' });
    }

    if (row.initiator === me.id) q.confirmInitiator.run(pairingId);
    else q.confirmTarget.run(pairingId);

    const updated = q.pairingById.get(pairingId)!;
    const both = updated.confirmed_initiator === 1 && updated.confirmed_target === 1;
    if (both && updated.state !== 'confirmed') {
      if (partnerOf(updated.initiator) || partnerOf(updated.target)) {
        return reply.code(409).send({ error: 'already-paired' });
      }
      const [a, b] = [updated.initiator, updated.target].sort();
      db.transaction(() => {
        q.insertLink.run(a, b, Date.now());
        q.setConfirmed.run(pairingId);
      })();
      waiters.notify(updated.initiator);
      waiters.notify(updated.target);
    }
    return { state: both ? 'confirmed' : 'accepted', paired: both };
  });

  fastify.delete<{ Params: { id: string } }>('/v1/pair/:id', async (req, reply) => {
    const me = dev(req);
    const row = q.pairingById.get(req.params.id);
    if (!row) return reply.code(404).send({ error: 'pairing-not-found' });
    if (row.initiator !== me.id && row.target !== me.id) return reply.code(403).send({ error: 'not-your-pairing' });
    q.deletePairing.run(row.id);
    return { ok: true };
  });

  /* --- link ------------------------------------------------------------- */

  fastify.get('/v1/link', async (req) => {
    const me = dev(req);
    const partner = partnerOf(me.id);
    return { deviceId: me.id, partnerDeviceId: partner, paired: partner !== null };
  });

  /**
   * Unpairing. Deletes the link, every queued blob in both directions and any
   * leftover pairing rows. There is no way back except a fresh pairing with a
   * fresh code and a fresh safety number comparison.
   */
  fastify.delete('/v1/link', async (req) => {
    const me = dev(req);
    const partner = partnerOf(me.id);
    db.transaction(() => {
      q.deleteLinkFor.run(me.id, me.id);
      q.deleteMessagesOf.run(me.id, me.id);
      q.deletePairingsOf.run(me.id, me.id);
      if (partner) {
        q.deleteMessagesOf.run(partner, partner);
        q.deletePairingsOf.run(partner, partner);
      }
    })();
    if (partner) waiters.notify(partner);
    return { ok: true, partnerDeviceId: partner };
  });

  /* --- messages ---------------------------------------------------------- */

  fastify.post('/v1/messages', async (req, reply) => {
    const me = dev(req);
    const body = obj(req.body, 'body');
    const to = normaliseDeviceId(str(body.to, 'to', 32));
    const msg = sealedMessage(body.msg, 'msg', config.maxMessageBytes);

    const partner = partnerOf(me.id);
    if (!partner) return reply.code(409).send({ error: 'not-paired' });
    if (partner !== to) return reply.code(403).send({ error: 'not-your-partner' });

    const now = Date.now();
    const id = randomId();
    const expiresAt = now + config.messageTtlSeconds * 1000;

    db.transaction(() => {
      q.insertMessage.run(id, to, me.id, JSON.stringify(msg), now, expiresAt);
      const size = q.queueSize.get(to)?.n ?? 0;
      if (size > config.maxQueuePerDevice) q.trimQueue.run(to, size - config.maxQueuePerDevice);
    })();

    waiters.notify(to);
    return { id, queued: q.queueSize.get(to)?.n ?? 0 };
  });

  fastify.get<{ Querystring: { wait?: string; limit?: string } }>('/v1/messages', async (req) => {
    const me = dev(req);
    const limit = Math.min(100, Math.max(1, Number.parseInt(req.query.limit ?? '50', 10) || 50));
    const waitSeconds = Math.min(
      config.maxLongPollSeconds,
      Math.max(0, Number.parseInt(req.query.wait ?? '0', 10) || 0),
    );

    let rows = q.inbox.all(me.id, Date.now(), limit);
    if (rows.length === 0 && waitSeconds > 0) {
      await waiters.wait(me.id, waitSeconds * 1000);
      rows = q.inbox.all(me.id, Date.now(), limit);
    }

    return {
      items: rows.map((r) => ({
        id: r.id,
        from: r.from_device,
        receivedAt: r.received_at,
        expiresAt: r.expires_at,
        msg: JSON.parse(r.msg),
      })),
      serverTime: Date.now(),
    };
  });

  /** Acknowledged blobs are deleted immediately. */
  fastify.post('/v1/messages/ack', async (req) => {
    const me = dev(req);
    const body = obj(req.body, 'body');
    const ids = stringArray(body.ids, 'ids', 100, 64);
    let deleted = 0;
    db.transaction(() => {
      for (const id of ids) deleted += q.deleteMessage.run(id, me.id).changes;
    })();
    return { deleted };
  });

  return { fastify, db, waiters, sweep };
}

function timingSafeEqualStr(a: string, b: string): boolean {
  const ab = Buffer.from(a, 'utf8');
  const bb = Buffer.from(b, 'utf8');
  if (ab.length !== bb.length) return false;
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  return require('node:crypto').timingSafeEqual(ab, bb) as boolean;
}
