import { beforeAll, describe, expect, it } from 'vitest';
import { initNodeSodium } from '../src/crypto/nodeSodium';
import {
  deriveIdentity,
  generateIdentitySeed,
  identityTag,
  signRegistration,
  verifyRegistration,
} from '../src/crypto/identity';
import {
  derivePairingCodeKey,
  derivePairingSecrets,
  generatePairingCode,
  generatePairingNonce,
  isValidPairingCode,
  normalisePairingCode,
  openPairingIdentity,
  safetyNumber,
  sasEmoji,
  sealPairingIdentity,
} from '../src/crypto/pairing';
import {
  checkReplay,
  currentEpoch,
  DEFAULT_EPOCH_SECONDS,
  deriveSessionKey,
  initialReplayState,
  openMessage,
  sealMessage,
  type ReplayState,
} from '../src/crypto/session';
import type { LocationPayload } from '../src/protocol/payloads';
import { toBase64 } from '../src/util/bytes';

beforeAll(async () => {
  await initNodeSodium();
});

const payload: LocationPayload = {
  t: 'loc',
  fix: { lat: 52.520008, lon: 13.404954, ts: 1_700_000_000_000, acc: 12, speed: 1.2, heading: 90, alt: 34 },
};

function pairDevices(codeOverrideForB?: string) {
  const a = deriveIdentity(generateIdentitySeed());
  const b = deriveIdentity(generateIdentitySeed());
  const code = generatePairingCode();
  const nonce = generatePairingNonce();

  const keyA = derivePairingCodeKey(code, nonce);
  const sealedInit = sealPairingIdentity('init', keyA, nonce, a, 'dev-a');

  const keyB = derivePairingCodeKey(codeOverrideForB ?? code, nonce);
  const openedByB = openPairingIdentity('init', keyB, nonce, sealedInit);
  const sealedAccept = sealPairingIdentity('accept', keyB, nonce, b, 'dev-b');
  const openedByA = openPairingIdentity('accept', keyA, nonce, sealedAccept);

  return {
    a,
    b,
    code,
    secretsA: derivePairingSecrets(a, openedByA.pub, keyA),
    secretsB: derivePairingSecrets(b, openedByB.pub, keyB),
  };
}

describe('identity', () => {
  it('derives deterministically from the seed', () => {
    const seed = generateIdentitySeed();
    const one = deriveIdentity(seed);
    const two = deriveIdentity(seed);
    expect(toBase64(one.signPk)).toBe(toBase64(two.signPk));
    expect(toBase64(one.kxPk)).toBe(toBase64(two.kxPk));
    expect(one.signPk).toHaveLength(32);
    expect(one.kxPk).toHaveLength(32);
    expect(identityTag(one)).toMatch(/^[0-9A-Z]{4}-[0-9A-Z]{4}$/);
  });

  it('rejects a registration signature for tampered keys', () => {
    const id = deriveIdentity(generateIdentitySeed());
    const other = deriveIdentity(generateIdentitySeed());
    const ts = Date.now();
    const sig = signRegistration(id, ts);
    expect(verifyRegistration(id, ts, sig)).toBe(true);
    expect(verifyRegistration(id, ts + 1, sig)).toBe(false);
    expect(verifyRegistration({ signPk: id.signPk, kxPk: other.kxPk }, ts, sig)).toBe(false);
  });

  it('rejects seeds of the wrong size', () => {
    expect(() => deriveIdentity(new Uint8Array(16))).toThrow();
  });
});

describe('pairing', () => {
  it('produces the same root key and safety number on both devices', () => {
    const { a, b, secretsA, secretsB } = pairDevices();
    expect(toBase64(secretsA.rootKey)).toBe(toBase64(secretsB.rootKey));
    expect(secretsA.safetyNumber).toBe(secretsB.safetyNumber);
    expect(secretsA.safetyNumber).toMatch(/^(\d{5} ){7}\d{5}$/);
    expect(secretsA.sasEmoji).toEqual(secretsB.sasEmoji);
    expect(secretsA.isLow).not.toBe(secretsB.isLow);
    expect(safetyNumber(a, b)).toBe(safetyNumber(b, a));
    expect(sasEmoji(a, b)).toHaveLength(6);
  });

  it('cannot be opened with a wrong pairing code', () => {
    const wrong = generatePairingCode();
    expect(() => pairDevices(wrong)).toThrow();
  });

  it('gives different safety numbers when an attacker substitutes keys (MITM detection)', () => {
    const honest = pairDevices();
    const mitm = deriveIdentity(generateIdentitySeed());
    expect(safetyNumber(honest.a, mitm)).not.toBe(honest.secretsA.safetyNumber);
  });

  it('normalises look-alike characters in user typed codes', () => {
    expect(normalisePairingCode('ab-cd ef0123')).toBe('ABCDEF0123');
    expect(normalisePairingCode('O1LI-234567')).toBe('01112' + '34567');
    expect(isValidPairingCode('ABCDE-FGH01')).toBe(true);
    expect(isValidPairingCode('ABC')).toBe(false);
  });

  it('refuses to pair a device with itself', () => {
    const id = deriveIdentity(generateIdentitySeed());
    const key = derivePairingCodeKey(generatePairingCode(), generatePairingNonce());
    expect(() => derivePairingSecrets(id, id, key)).toThrow(/itself/);
  });
});

describe('session', () => {
  it('round-trips a location payload', () => {
    const { secretsA, secretsB } = pairDevices();
    const sealed = sealMessage(payload, {
      rootKey: secretsA.rootKey,
      isLow: secretsA.isLow,
      fromDeviceId: 'dev-a',
      toDeviceId: 'dev-b',
      counter: 1,
    });
    const opened = openMessage<LocationPayload>(sealed, {
      rootKey: secretsB.rootKey,
      isLow: secretsB.isLow,
      fromDeviceId: 'dev-a',
      toDeviceId: 'dev-b',
    });
    expect(opened).toEqual(payload);
  });

  it('leaks no plaintext coordinates into the wire format', () => {
    const { secretsA } = pairDevices();
    const sealed = sealMessage(payload, {
      rootKey: secretsA.rootKey,
      isLow: secretsA.isLow,
      fromDeviceId: 'dev-a',
      toDeviceId: 'dev-b',
      counter: 7,
    });
    const wire = JSON.stringify(sealed);
    expect(wire).not.toContain('52.5');
    expect(wire).not.toContain('13.4');
    expect(wire).not.toContain('lat');
  });

  it('fails when the device ids in the AAD are swapped', () => {
    const { secretsA, secretsB } = pairDevices();
    const sealed = sealMessage(payload, {
      rootKey: secretsA.rootKey,
      isLow: secretsA.isLow,
      fromDeviceId: 'dev-a',
      toDeviceId: 'dev-b',
      counter: 1,
    });
    expect(() =>
      openMessage(sealed, {
        rootKey: secretsB.rootKey,
        isLow: secretsB.isLow,
        fromDeviceId: 'dev-evil',
        toDeviceId: 'dev-b',
      }),
    ).toThrow();
  });

  it('fails when the ciphertext is modified', () => {
    const { secretsA, secretsB } = pairDevices();
    const sealed = sealMessage(payload, {
      rootKey: secretsA.rootKey,
      isLow: secretsA.isLow,
      fromDeviceId: 'dev-a',
      toDeviceId: 'dev-b',
      counter: 1,
    });
    const tampered = { ...sealed, ct: sealed.ct.slice(0, -2) + (sealed.ct.endsWith('A') ? 'BB' : 'AA') };
    expect(() =>
      openMessage(tampered, {
        rootKey: secretsB.rootKey,
        isLow: secretsB.isLow,
        fromDeviceId: 'dev-a',
        toDeviceId: 'dev-b',
      }),
    ).toThrow();
  });

  it('cannot be decrypted by a third device', () => {
    const { secretsA } = pairDevices();
    const other = pairDevices();
    const sealed = sealMessage(payload, {
      rootKey: secretsA.rootKey,
      isLow: secretsA.isLow,
      fromDeviceId: 'dev-a',
      toDeviceId: 'dev-b',
      counter: 1,
    });
    expect(() =>
      openMessage(sealed, {
        rootKey: other.secretsB.rootKey,
        isLow: other.secretsB.isLow,
        fromDeviceId: 'dev-a',
        toDeviceId: 'dev-b',
      }),
    ).toThrow();
  });

  it('derives distinct keys per direction and per epoch', () => {
    const { secretsA } = pairDevices();
    const k1 = deriveSessionKey(secretsA.rootKey, 'low2high', 100);
    const k2 = deriveSessionKey(secretsA.rootKey, 'high2low', 100);
    const k3 = deriveSessionKey(secretsA.rootKey, 'low2high', 101);
    expect(toBase64(k1)).not.toBe(toBase64(k2));
    expect(toBase64(k1)).not.toBe(toBase64(k3));
  });

  it('rotates the epoch on the configured schedule', () => {
    const t = 1_700_000_000_000;
    expect(currentEpoch(t)).toBe(currentEpoch(t + 1000));
    expect(currentEpoch(t + DEFAULT_EPOCH_SECONDS * 1000)).toBe(currentEpoch(t) + 1);
  });

  it('decrypts a message from the previous epoch (offline delivery)', () => {
    const { secretsA, secretsB } = pairDevices();
    const past = Date.now() - DEFAULT_EPOCH_SECONDS * 1000;
    const sealed = sealMessage(payload, {
      rootKey: secretsA.rootKey,
      isLow: secretsA.isLow,
      fromDeviceId: 'dev-a',
      toDeviceId: 'dev-b',
      counter: 3,
      nowMs: past,
    });
    const opened = openMessage<LocationPayload>(sealed, {
      rootKey: secretsB.rootKey,
      isLow: secretsB.isLow,
      fromDeviceId: 'dev-a',
      toDeviceId: 'dev-b',
    });
    expect(opened.fix.lat).toBeCloseTo(payload.fix.lat);
  });
});

describe('replay protection', () => {
  const now = 1_700_000_000_000;
  const msg = (counter: number, ts = now) => ({ counter, ts });

  it('accepts strictly increasing counters', () => {
    let state: ReplayState = initialReplayState;
    for (let c = 1; c <= 10; c++) {
      const r = checkReplay(state, msg(c), now);
      expect(r.verdict).toBe('ok');
      state = r.next;
    }
    expect(state.highest).toBe(10);
  });

  it('rejects an exact replay', () => {
    const first = checkReplay(initialReplayState, msg(5), now);
    const second = checkReplay(first.next, msg(5), now);
    expect(second.verdict).toBe('replayed');
  });

  it('accepts an out-of-order counter once, then rejects it', () => {
    let state = checkReplay(initialReplayState, msg(10), now).next;
    const late = checkReplay(state, msg(7), now);
    expect(late.verdict).toBe('ok');
    state = late.next;
    expect(checkReplay(state, msg(7), now).verdict).toBe('replayed');
    expect(checkReplay(state, msg(8), now).verdict).toBe('ok');
  });

  it('rejects counters that fell out of the window', () => {
    const state = checkReplay(initialReplayState, msg(1000), now).next;
    expect(checkReplay(state, msg(900), now).verdict).toBe('too-old');
    expect(checkReplay(state, msg(999), now).verdict).toBe('ok');
  });

  it('keeps the window consistent across a large jump', () => {
    let state = checkReplay(initialReplayState, msg(1), now).next;
    state = checkReplay(state, msg(2), now).next;
    state = checkReplay(state, msg(500), now).next;
    expect(checkReplay(state, msg(500), now).verdict).toBe('replayed');
    expect(checkReplay(state, msg(499), now).verdict).toBe('ok');
  });

  it('rejects timestamps outside the accepted window', () => {
    expect(checkReplay(initialReplayState, msg(1, now + 3600_000), now).verdict).toBe('future-timestamp');
    expect(checkReplay(initialReplayState, msg(1, now - 5 * 24 * 3600_000), now).verdict).toBe('stale-timestamp');
  });

  it('rejects a zero or negative counter', () => {
    expect(checkReplay(initialReplayState, msg(0), now).verdict).toBe('replayed');
    expect(checkReplay(initialReplayState, msg(-3), now).verdict).toBe('replayed');
  });
});
