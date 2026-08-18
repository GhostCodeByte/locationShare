import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import {
  deriveIdentity,
  derivePairingCodeKey,
  derivePairingSecrets,
  generateIdentitySeed,
  generatePairingCode,
  generatePairingNonce,
  openPairingIdentity,
  sealMessage,
  sealPairingIdentity,
  signRegistration,
  toBase64,
  type Identity,
  type LocationPayload,
} from '@locshare/protocol';
import { initNodeSodium } from '@locshare/protocol/node';
import { buildApp, type App } from '../src/app';
import { loadConfig } from '../src/config';
import { openDatabase } from '../src/db';

let app: App;
let f: FastifyInstance;

const config = loadConfig({
  DATA_DIR: '/tmp',
  MESSAGE_TTL_SECONDS: '3600',
  PAIRING_TTL_SECONDS: '600',
  MAX_QUEUE_PER_DEVICE: '5',
  RATE_LIMIT_MAX: '10000',
  REGISTER_RATE_LIMIT_MAX: '10000',
  LOG_LEVEL: 'silent',
} as NodeJS.ProcessEnv);

beforeEach(async () => {
  await initNodeSodium();
  app = await buildApp({ config, db: openDatabase(':memory:') });
  f = app.fastify;
  await f.ready();
});

afterEach(async () => {
  app.waiters.clear();
  await f.close();
  app.db.close();
});

interface Device {
  identity: Identity;
  deviceId: string;
  token: string;
}

async function register(): Promise<Device> {
  const identity = deriveIdentity(generateIdentitySeed());
  const ts = Date.now();
  const res = await f.inject({
    method: 'POST',
    url: '/v1/devices/register',
    payload: {
      signPk: toBase64(identity.signPk),
      kxPk: toBase64(identity.kxPk),
      ts,
      sig: toBase64(signRegistration(identity, ts)),
    },
  });
  expect(res.statusCode).toBe(200);
  const body = res.json();
  return { identity, deviceId: body.deviceId, token: body.deviceToken };
}

const auth = (d: Device) => ({ authorization: `Bearer ${d.token}` });

async function pair(a: Device, b: Device) {
  const code = generatePairingCode();
  const nonce = generatePairingNonce();
  const keyA = derivePairingCodeKey(code, nonce);

  const reqRes = await f.inject({
    method: 'POST',
    url: '/v1/pair/request',
    headers: auth(a),
    payload: {
      targetDeviceId: b.deviceId,
      pairingNonce: toBase64(nonce),
      sealedInit: sealPairingIdentity('init', keyA, nonce, a.identity, a.deviceId),
    },
  });
  expect(reqRes.statusCode).toBe(200);
  const { pairingId } = reqRes.json();

  const pending = await f.inject({ method: 'GET', url: '/v1/pair/pending', headers: auth(b) });
  const item = pending.json().items[0];
  expect(item.pairingId).toBe(pairingId);

  const keyB = derivePairingCodeKey(code, generateNonceFrom(item.pairingNonce));
  const openedByB = openPairingIdentity('init', keyB, generateNonceFrom(item.pairingNonce), item.sealedInit);
  expect(openedByB.deviceId).toBe(a.deviceId);

  const acceptRes = await f.inject({
    method: 'POST',
    url: '/v1/pair/accept',
    headers: auth(b),
    payload: {
      pairingId,
      sealedAccept: sealPairingIdentity('accept', keyB, nonce, b.identity, b.deviceId),
    },
  });
  expect(acceptRes.statusCode).toBe(200);

  const statusRes = await f.inject({ method: 'GET', url: `/v1/pair/${pairingId}`, headers: auth(a) });
  const openedByA = openPairingIdentity('accept', keyA, nonce, statusRes.json().sealedAccept);

  const secretsA = derivePairingSecrets(a.identity, openedByA.pub, keyA);
  const secretsB = derivePairingSecrets(b.identity, openedByB.pub, keyB);

  const c1 = await f.inject({ method: 'POST', url: '/v1/pair/confirm', headers: auth(a), payload: { pairingId } });
  expect(c1.json().paired).toBe(false);
  const c2 = await f.inject({ method: 'POST', url: '/v1/pair/confirm', headers: auth(b), payload: { pairingId } });
  expect(c2.json().paired).toBe(true);

  return { pairingId, code, secretsA, secretsB };
}

function generateNonceFrom(b64: string): Uint8Array {
  return Uint8Array.from(Buffer.from(b64, 'base64'));
}

const locationPayload: LocationPayload = {
  t: 'loc',
  fix: { lat: 52.520008, lon: 13.404954, ts: Date.now(), acc: 8, speed: 1.4, heading: 12, alt: 40, battery: 76 },
};

describe('health', () => {
  it('reports limits without authentication', async () => {
    const res = await f.inject({ method: 'GET', url: '/v1/health' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ ok: true, apiVersion: 1 });
    expect(res.json().limits.messageTtlSeconds).toBe(3600);
  });
});

describe('registration', () => {
  it('registers a device with a valid signature', async () => {
    const d = await register();
    expect(d.deviceId).toMatch(/^[0-9A-HJKMNP-TV-Z]{5}-[0-9A-HJKMNP-TV-Z]{5}$/);
    expect(d.token.length).toBeGreaterThan(20);
  });

  it('rejects a forged signature', async () => {
    const identity = deriveIdentity(generateIdentitySeed());
    const other = deriveIdentity(generateIdentitySeed());
    const ts = Date.now();
    const res = await f.inject({
      method: 'POST',
      url: '/v1/devices/register',
      payload: {
        signPk: toBase64(identity.signPk),
        kxPk: toBase64(identity.kxPk),
        ts,
        sig: toBase64(signRegistration(other, ts)),
      },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toBe('bad-signature');
  });

  it('rejects a stale registration timestamp', async () => {
    const identity = deriveIdentity(generateIdentitySeed());
    const ts = Date.now() - 60 * 60 * 1000;
    const res = await f.inject({
      method: 'POST',
      url: '/v1/devices/register',
      payload: {
        signPk: toBase64(identity.signPk),
        kxPk: toBase64(identity.kxPk),
        ts,
        sig: toBase64(signRegistration(identity, ts)),
      },
    });
    expect(res.statusCode).toBe(400);
  });

  it('rejects malformed keys', async () => {
    const res = await f.inject({
      method: 'POST',
      url: '/v1/devices/register',
      payload: { signPk: 'AAAA', kxPk: 'AAAA', ts: Date.now(), sig: 'AAAA' },
    });
    expect(res.statusCode).toBe(400);
  });

  it('keeps the device id and rotates the token when re-registering', async () => {
    const d = await register();
    const ts = Date.now();
    const again = await f.inject({
      method: 'POST',
      url: '/v1/devices/register',
      payload: {
        signPk: toBase64(d.identity.signPk),
        kxPk: toBase64(d.identity.kxPk),
        ts,
        sig: toBase64(signRegistration(d.identity, ts)),
      },
    });
    expect(again.json().deviceId).toBe(d.deviceId);
    expect(again.json().deviceToken).not.toBe(d.token);
    // the old token is now invalid
    const old = await f.inject({ method: 'GET', url: '/v1/link', headers: auth(d) });
    expect(old.statusCode).toBe(401);
  });
});

describe('authentication', () => {
  it('rejects unauthenticated access to every non-public route', async () => {
    for (const url of ['/v1/link', '/v1/messages', '/v1/pair/pending']) {
      expect((await f.inject({ method: 'GET', url })).statusCode).toBe(401);
    }
  });

  it('rejects a bogus bearer token', async () => {
    const res = await f.inject({ method: 'GET', url: '/v1/link', headers: { authorization: 'Bearer nope' } });
    expect(res.statusCode).toBe(401);
  });
});

describe('pairing', () => {
  it('completes a full pairing and links both devices', async () => {
    const a = await register();
    const b = await register();
    const { secretsA, secretsB } = await pair(a, b);
    expect(secretsA.safetyNumber).toBe(secretsB.safetyNumber);

    const linkA = await f.inject({ method: 'GET', url: '/v1/link', headers: auth(a) });
    expect(linkA.json()).toMatchObject({ paired: true, partnerDeviceId: b.deviceId });
  });

  it('does not link until both sides confirmed the safety number', async () => {
    const a = await register();
    const b = await register();
    const code = generatePairingCode();
    const nonce = generatePairingNonce();
    const keyA = derivePairingCodeKey(code, nonce);
    const { pairingId } = (
      await f.inject({
        method: 'POST',
        url: '/v1/pair/request',
        headers: auth(a),
        payload: {
          targetDeviceId: b.deviceId,
          pairingNonce: toBase64(nonce),
          sealedInit: sealPairingIdentity('init', keyA, nonce, a.identity, a.deviceId),
        },
      })
    ).json();

    await f.inject({
      method: 'POST',
      url: '/v1/pair/accept',
      headers: auth(b),
      payload: { pairingId, sealedAccept: sealPairingIdentity('accept', keyA, nonce, b.identity, b.deviceId) },
    });
    await f.inject({ method: 'POST', url: '/v1/pair/confirm', headers: auth(a), payload: { pairingId } });

    expect((await f.inject({ method: 'GET', url: '/v1/link', headers: auth(a) })).json().paired).toBe(false);
  });

  it('refuses a third device once two are paired', async () => {
    const a = await register();
    const b = await register();
    const c = await register();
    await pair(a, b);

    const res = await f.inject({
      method: 'POST',
      url: '/v1/pair/request',
      headers: auth(c),
      payload: {
        targetDeviceId: a.deviceId,
        pairingNonce: toBase64(generatePairingNonce()),
        sealedInit: { nonce: toBase64(new Uint8Array(24)), ciphertext: 'AAAA' },
      },
    });
    expect(res.statusCode).toBe(409);
    expect(res.json().error).toBe('target-already-paired');
  });

  it('refuses pairing with yourself', async () => {
    const a = await register();
    const res = await f.inject({
      method: 'POST',
      url: '/v1/pair/request',
      headers: auth(a),
      payload: {
        targetDeviceId: a.deviceId,
        pairingNonce: toBase64(generatePairingNonce()),
        sealedInit: { nonce: toBase64(new Uint8Array(24)), ciphertext: 'AAAA' },
      },
    });
    expect(res.statusCode).toBe(400);
  });

  it('hides pairing blobs from unrelated devices', async () => {
    const a = await register();
    const b = await register();
    const c = await register();
    const code = generatePairingCode();
    const nonce = generatePairingNonce();
    const keyA = derivePairingCodeKey(code, nonce);
    const { pairingId } = (
      await f.inject({
        method: 'POST',
        url: '/v1/pair/request',
        headers: auth(a),
        payload: {
          targetDeviceId: b.deviceId,
          pairingNonce: toBase64(nonce),
          sealedInit: sealPairingIdentity('init', keyA, nonce, a.identity, a.deviceId),
        },
      })
    ).json();

    expect((await f.inject({ method: 'GET', url: `/v1/pair/${pairingId}`, headers: auth(c) })).statusCode).toBe(403);
    expect((await f.inject({ method: 'GET', url: '/v1/pair/pending', headers: auth(c) })).json().items).toHaveLength(0);
  });

  it('burns pairing attempts after repeated wrong codes', async () => {
    const a = await register();
    const b = await register();
    const nonce = generatePairingNonce();
    const keyA = derivePairingCodeKey(generatePairingCode(), nonce);
    const { pairingId } = (
      await f.inject({
        method: 'POST',
        url: '/v1/pair/request',
        headers: auth(a),
        payload: {
          targetDeviceId: b.deviceId,
          pairingNonce: toBase64(nonce),
          sealedInit: sealPairingIdentity('init', keyA, nonce, a.identity, a.deviceId),
        },
      })
    ).json();

    for (let i = 0; i < 5; i++) {
      await f.inject({ method: 'POST', url: '/v1/pair/attempt-failed', headers: auth(b), payload: { pairingId } });
    }
    const gone = await f.inject({ method: 'GET', url: `/v1/pair/${pairingId}`, headers: auth(b) });
    expect(gone.statusCode).toBe(404);
  });

  it('expires stale pairing requests during a sweep', async () => {
    const a = await register();
    const b = await register();
    const nonce = generatePairingNonce();
    const keyA = derivePairingCodeKey(generatePairingCode(), nonce);
    const { pairingId } = (
      await f.inject({
        method: 'POST',
        url: '/v1/pair/request',
        headers: auth(a),
        payload: {
          targetDeviceId: b.deviceId,
          pairingNonce: toBase64(nonce),
          sealedInit: sealPairingIdentity('init', keyA, nonce, a.identity, a.deviceId),
        },
      })
    ).json();

    app.sweep(Date.now() + 3600_000);
    expect((await f.inject({ method: 'GET', url: `/v1/pair/${pairingId}`, headers: auth(a) })).statusCode).toBe(404);
  });
});

describe('messages', () => {
  it('relays an encrypted blob and deletes it on ack', async () => {
    const a = await register();
    const b = await register();
    const { secretsA, secretsB } = await pair(a, b);

    const sealed = sealMessage(locationPayload, {
      rootKey: secretsA.rootKey,
      isLow: secretsA.isLow,
      fromDeviceId: a.deviceId,
      toDeviceId: b.deviceId,
      counter: 1,
    });

    const send = await f.inject({
      method: 'POST',
      url: '/v1/messages',
      headers: auth(a),
      payload: { to: b.deviceId, msg: sealed },
    });
    expect(send.statusCode).toBe(200);

    const inbox = await f.inject({ method: 'GET', url: '/v1/messages', headers: auth(b) });
    const items = inbox.json().items;
    expect(items).toHaveLength(1);
    expect(items[0].from).toBe(a.deviceId);

    const ack = await f.inject({
      method: 'POST',
      url: '/v1/messages/ack',
      headers: auth(b),
      payload: { ids: [items[0].id] },
    });
    expect(ack.json().deleted).toBe(1);
    expect((await f.inject({ method: 'GET', url: '/v1/messages', headers: auth(b) })).json().items).toHaveLength(0);
  });

  it('refuses to relay to a non-partner', async () => {
    const a = await register();
    const b = await register();
    const c = await register();
    const { secretsA } = await pair(a, b);
    const sealed = sealMessage(locationPayload, {
      rootKey: secretsA.rootKey,
      isLow: secretsA.isLow,
      fromDeviceId: a.deviceId,
      toDeviceId: c.deviceId,
      counter: 1,
    });
    const res = await f.inject({
      method: 'POST',
      url: '/v1/messages',
      headers: auth(a),
      payload: { to: c.deviceId, msg: sealed },
    });
    expect(res.statusCode).toBe(403);
  });

  it('refuses to relay when not paired at all', async () => {
    const a = await register();
    const b = await register();
    const res = await f.inject({
      method: 'POST',
      url: '/v1/messages',
      headers: auth(a),
      payload: {
        to: b.deviceId,
        msg: { v: 1, epoch: 1, counter: 1, ts: Date.now(), nonce: toBase64(new Uint8Array(24)), ct: 'AAAA' },
      },
    });
    expect(res.statusCode).toBe(409);
  });

  it('cannot ack another device queue', async () => {
    const a = await register();
    const b = await register();
    const { secretsA } = await pair(a, b);
    const sealed = sealMessage(locationPayload, {
      rootKey: secretsA.rootKey,
      isLow: secretsA.isLow,
      fromDeviceId: a.deviceId,
      toDeviceId: b.deviceId,
      counter: 1,
    });
    await f.inject({ method: 'POST', url: '/v1/messages', headers: auth(a), payload: { to: b.deviceId, msg: sealed } });
    const id = (await f.inject({ method: 'GET', url: '/v1/messages', headers: auth(b) })).json().items[0].id;

    const res = await f.inject({ method: 'POST', url: '/v1/messages/ack', headers: auth(a), payload: { ids: [id] } });
    expect(res.json().deleted).toBe(0);
  });

  it('enforces the queue limit by dropping the oldest blobs', async () => {
    const a = await register();
    const b = await register();
    const { secretsA } = await pair(a, b);

    for (let i = 1; i <= 8; i++) {
      const sealed = sealMessage(locationPayload, {
        rootKey: secretsA.rootKey,
        isLow: secretsA.isLow,
        fromDeviceId: a.deviceId,
        toDeviceId: b.deviceId,
        counter: i,
        nowMs: Date.now() + i,
      });
      await f.inject({ method: 'POST', url: '/v1/messages', headers: auth(a), payload: { to: b.deviceId, msg: sealed } });
    }
    const items = (await f.inject({ method: 'GET', url: '/v1/messages', headers: auth(b) })).json().items;
    expect(items).toHaveLength(5);
    expect(items[items.length - 1].msg.counter).toBe(8);
  });

  it('drops expired blobs during a sweep', async () => {
    const a = await register();
    const b = await register();
    const { secretsA } = await pair(a, b);
    const sealed = sealMessage(locationPayload, {
      rootKey: secretsA.rootKey,
      isLow: secretsA.isLow,
      fromDeviceId: a.deviceId,
      toDeviceId: b.deviceId,
      counter: 1,
    });
    await f.inject({ method: 'POST', url: '/v1/messages', headers: auth(a), payload: { to: b.deviceId, msg: sealed } });

    app.sweep(Date.now() + 2 * 3600_000);
    expect((await f.inject({ method: 'GET', url: '/v1/messages', headers: auth(b) })).json().items).toHaveLength(0);
  });

  it('rejects a malformed envelope', async () => {
    const a = await register();
    const b = await register();
    await pair(a, b);
    const res = await f.inject({
      method: 'POST',
      url: '/v1/messages',
      headers: auth(a),
      payload: { to: b.deviceId, msg: { v: 1, epoch: 1, counter: 0, ts: 1, nonce: 'short', ct: '!!' } },
    });
    expect(res.statusCode).toBe(400);
  });

  it('resolves a long poll as soon as a blob arrives', async () => {
    const a = await register();
    const b = await register();
    const { secretsA } = await pair(a, b);
    const started = Date.now();
    const pending = f.inject({ method: 'GET', url: '/v1/messages?wait=5', headers: auth(b) });

    await new Promise((r) => setTimeout(r, 50));
    const sealed = sealMessage(locationPayload, {
      rootKey: secretsA.rootKey,
      isLow: secretsA.isLow,
      fromDeviceId: a.deviceId,
      toDeviceId: b.deviceId,
      counter: 1,
    });
    await f.inject({ method: 'POST', url: '/v1/messages', headers: auth(a), payload: { to: b.deviceId, msg: sealed } });

    const res = await pending;
    expect(res.json().items).toHaveLength(1);
    expect(Date.now() - started).toBeLessThan(4000);
  });
});

describe('unpairing', () => {
  it('removes the link and all queued blobs, and blocks reconnection', async () => {
    const a = await register();
    const b = await register();
    const { secretsA } = await pair(a, b);

    const sealed = sealMessage(locationPayload, {
      rootKey: secretsA.rootKey,
      isLow: secretsA.isLow,
      fromDeviceId: a.deviceId,
      toDeviceId: b.deviceId,
      counter: 1,
    });
    await f.inject({ method: 'POST', url: '/v1/messages', headers: auth(a), payload: { to: b.deviceId, msg: sealed } });

    const res = await f.inject({ method: 'DELETE', url: '/v1/link', headers: auth(a) });
    expect(res.json().partnerDeviceId).toBe(b.deviceId);

    expect((await f.inject({ method: 'GET', url: '/v1/link', headers: auth(a) })).json().paired).toBe(false);
    expect((await f.inject({ method: 'GET', url: '/v1/link', headers: auth(b) })).json().paired).toBe(false);
    expect((await f.inject({ method: 'GET', url: '/v1/messages', headers: auth(b) })).json().items).toHaveLength(0);

    // No automatic reconnection: sending fails until a brand new pairing runs.
    const after = await f.inject({
      method: 'POST',
      url: '/v1/messages',
      headers: auth(a),
      payload: { to: b.deviceId, msg: sealed },
    });
    expect(after.statusCode).toBe(409);
  });

  it('deletes everything when a device deregisters', async () => {
    const a = await register();
    const b = await register();
    await pair(a, b);
    expect((await f.inject({ method: 'DELETE', url: '/v1/devices/me', headers: auth(a) })).statusCode).toBe(200);
    expect((await f.inject({ method: 'GET', url: '/v1/link', headers: auth(a) })).statusCode).toBe(401);
    expect((await f.inject({ method: 'GET', url: '/v1/link', headers: auth(b) })).json().paired).toBe(false);
  });
});

describe('zero knowledge guarantees', () => {
  it('stores no plaintext location anywhere in the database', async () => {
    const a = await register();
    const b = await register();
    const { secretsA } = await pair(a, b);

    const sealed = sealMessage(locationPayload, {
      rootKey: secretsA.rootKey,
      isLow: secretsA.isLow,
      fromDeviceId: a.deviceId,
      toDeviceId: b.deviceId,
      counter: 1,
    });
    await f.inject({ method: 'POST', url: '/v1/messages', headers: auth(a), payload: { to: b.deviceId, msg: sealed } });

    const tables = app.db
      .prepare<[], { name: string }>("SELECT name FROM sqlite_master WHERE type = 'table'")
      .all()
      .map((r) => r.name);

    let dump = '';
    for (const t of tables) {
      for (const row of app.db.prepare(`SELECT * FROM "${t}"`).all()) dump += JSON.stringify(row);
    }

    expect(dump).not.toContain('52.52');
    expect(dump).not.toContain('13.40');
    expect(dump).not.toContain('lat');
    expect(dump).not.toContain('"t":"loc"');
  });

  it('has no schema column that could hold coordinates or geofences', () => {
    const columns = app.db
      .prepare<[], { name: string }>("SELECT name FROM sqlite_master WHERE type = 'table'")
      .all()
      .flatMap((t) =>
        app.db.prepare<[], { name: string }>(`PRAGMA table_info("${t.name}")`).all().map((c) => c.name.toLowerCase()),
      );
    for (const forbidden of ['lat', 'latitude', 'lon', 'longitude', 'speed', 'geofence', 'radius', 'route']) {
      expect(columns).not.toContain(forbidden);
    }
  });

  it('exposes no endpoint that returns another device location or history', async () => {
    const a = await register();
    for (const url of ['/v1/locations', '/v1/history', '/v1/admin', '/v1/devices', '/v1/geofences']) {
      expect((await f.inject({ method: 'GET', url, headers: auth(a) })).statusCode).toBe(404);
    }
  });
});
