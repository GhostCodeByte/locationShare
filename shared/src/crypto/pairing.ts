import { sodium, NONCE_BYTES } from './sodium';
import type { Identity, PublicIdentity } from './identity';
import { compareBytes, fromBase64, fromUtf8, lpConcat, toBase64, utf8 } from '../util/bytes';

/**
 * Pairing between exactly two devices.
 *
 * Security summary
 * ----------------
 *  1. The initiator shows a 10 character Crockford-base32 code (50 bits of
 *     entropy). The code is stretched with Argon2id into `codeKey`.
 *  2. Both devices publish their long term public keys to the relay, but only
 *     inside an XChaCha20-Poly1305 envelope keyed with `codeKey`. A relay (or
 *     anyone who can read/modify relay traffic) that does not know the code
 *     cannot read or forge those envelopes online.
 *  3. The X25519 shared secret is mixed with `codeKey` and with both identity
 *     key pairs, so an active attacker would have to guess the code *and*
 *     survive step 4.
 *  4. Both devices display the same 40 digit safety number (plus a 6 emoji
 *     short authentication string) computed from the two public identities.
 *     Users compare it out of band. This is the authoritative MITM defence -
 *     the code alone only raises the cost of an online attack.
 *
 * The relay never learns the code, the root key or any session key.
 */

export const PAIRING_CODE_LENGTH = 10;
export const PAIRING_NONCE_BYTES = 16;

const CODE_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/** Argon2id parameters. Interactive-ish, but sized for a one-off pairing step. */
export const PAIRING_KDF_OPS = 3;
export const PAIRING_KDF_MEM = 64 * 1024 * 1024;

export interface PairingSecrets {
  /** Shared root key. Never leaves the device, never sent anywhere. */
  rootKey: Uint8Array;
  /** true if we own the lexicographically smaller signing key ("device A"). */
  isLow: boolean;
  peer: PublicIdentity;
  /** 40 digit safety number, grouped for reading aloud. */
  safetyNumber: string;
  /** 6 emoji short authentication string derived from the same hash. */
  sasEmoji: string[];
}

export function generatePairingCode(): string {
  const raw = sodium().randombytes_buf(PAIRING_CODE_LENGTH);
  let out = '';
  for (let i = 0; i < PAIRING_CODE_LENGTH; i++) out += CODE_ALPHABET[raw[i]! & 0x1f];
  return out;
}

export function formatPairingCode(code: string): string {
  const n = normalisePairingCode(code);
  return `${n.slice(0, 5)}-${n.slice(5)}`;
}

/** Accepts user input with dashes, spaces and the usual look-alike characters. */
export function normalisePairingCode(input: string): string {
  return input
    .toUpperCase()
    .replace(/[\s-]/g, '')
    .replace(/O/g, '0')
    .replace(/[IL]/g, '1')
    .replace(/U/g, 'V');
}

export function isValidPairingCode(input: string): boolean {
  const n = normalisePairingCode(input);
  return n.length === PAIRING_CODE_LENGTH && [...n].every((c) => CODE_ALPHABET.includes(c));
}

export function generatePairingNonce(): Uint8Array {
  return sodium().randombytes_buf(PAIRING_NONCE_BYTES);
}

/** Argon2id(code, salt = pairing nonce) -> 32 byte envelope key. */
export function derivePairingCodeKey(code: string, pairingNonce: Uint8Array): Uint8Array {
  const s = sodium();
  const salt = s.crypto_generichash(s.crypto_pwhash_SALTBYTES, lpConcat(utf8('locshare-pair-salt-v1'), pairingNonce));
  return s.crypto_pwhash(
    32,
    utf8(normalisePairingCode(code)),
    salt,
    PAIRING_KDF_OPS,
    PAIRING_KDF_MEM,
    s.crypto_pwhash_ALG_ARGON2ID13,
  );
}

export type PairingStep = 'init' | 'accept';

interface SealedIdentity {
  signPk: string;
  kxPk: string;
  deviceId: string;
}

function aad(step: PairingStep, pairingNonce: Uint8Array): Uint8Array {
  return lpConcat(utf8(`locshare-pair-${step}-v1`), pairingNonce);
}

/** Encrypt our public identity + relay device id under the pairing code key. */
export function sealPairingIdentity(
  step: PairingStep,
  codeKey: Uint8Array,
  pairingNonce: Uint8Array,
  pub: PublicIdentity,
  deviceId: string,
): { nonce: string; ciphertext: string } {
  const s = sodium();
  const nonce = s.randombytes_buf(NONCE_BYTES);
  const payload: SealedIdentity = {
    signPk: toBase64(pub.signPk),
    kxPk: toBase64(pub.kxPk),
    deviceId,
  };
  const ct = s.crypto_aead_xchacha20poly1305_ietf_encrypt(
    utf8(JSON.stringify(payload)),
    aad(step, pairingNonce),
    nonce,
    codeKey,
  );
  return { nonce: toBase64(nonce), ciphertext: toBase64(ct) };
}

export function openPairingIdentity(
  step: PairingStep,
  codeKey: Uint8Array,
  pairingNonce: Uint8Array,
  sealed: { nonce: string; ciphertext: string },
): { pub: PublicIdentity; deviceId: string } {
  const s = sodium();
  const plain = s.crypto_aead_xchacha20poly1305_ietf_decrypt(
    fromBase64(sealed.ciphertext),
    aad(step, pairingNonce),
    fromBase64(sealed.nonce),
    codeKey,
  );
  const parsed = JSON.parse(fromUtf8(plain)) as SealedIdentity;
  const pub: PublicIdentity = { signPk: fromBase64(parsed.signPk), kxPk: fromBase64(parsed.kxPk) };
  if (pub.signPk.length !== 32 || pub.kxPk.length !== 32) throw new Error('malformed peer identity');
  if (typeof parsed.deviceId !== 'string' || !parsed.deviceId) throw new Error('malformed peer device id');
  return { pub, deviceId: parsed.deviceId };
}

/**
 * Final key agreement. Mixes the X25519 shared secret with the pairing code key
 * and with both identities so the transcript is bound into the root key.
 */
export function derivePairingSecrets(me: Identity, peer: PublicIdentity, codeKey: Uint8Array): PairingSecrets {
  const s = sodium();
  if (compareBytes(me.signPk, peer.signPk) === 0) throw new Error('refusing to pair a device with itself');

  const dh = s.crypto_scalarmult(me.kxSk, peer.kxPk);
  const isLow = compareBytes(me.signPk, peer.signPk) < 0;
  const low = isLow ? (me as PublicIdentity) : peer;
  const high = isLow ? peer : (me as PublicIdentity);

  const rootKey = s.crypto_generichash(
    32,
    lpConcat(utf8('locshare-root-v1'), dh, low.signPk, low.kxPk, high.signPk, high.kxPk),
    codeKey,
  );
  s.memzero(dh);

  return {
    rootKey,
    isLow,
    peer,
    safetyNumber: safetyNumber(low, high),
    sasEmoji: sasEmoji(low, high),
  };
}

function fingerprintHash(low: PublicIdentity, high: PublicIdentity): Uint8Array {
  return sodium().crypto_generichash(
    32,
    lpConcat(utf8('locshare-fingerprint-v1'), low.signPk, low.kxPk, high.signPk, high.kxPk),
  );
}

/** Order-independent safety number: 8 groups of 5 digits. */
export function safetyNumber(a: PublicIdentity, b: PublicIdentity): string {
  const [low, high] = compareBytes(a.signPk, b.signPk) < 0 ? [a, b] : [b, a];
  const h = fingerprintHash(low, high);
  const groups: string[] = [];
  for (let i = 0; i < 8; i++) {
    const chunk = (h[i * 4]! << 24) | (h[i * 4 + 1]! << 16) | (h[i * 4 + 2]! << 8) | h[i * 4 + 3]!;
    groups.push(String((chunk >>> 0) % 100000).padStart(5, '0'));
  }
  return groups.join(' ');
}

/** 64 visually distinct emoji, 6 of them = 36 bits of short authentication string. */
const SAS_EMOJI = [
  '🐶','🐱','🦊','🐻','🐼','🐨','🦁','🐯','🐮','🐷','🐸','🐵','🐔','🐧','🦉','🦆',
  '🦅','🐝','🦋','🐌','🐢','🐍','🐙','🦀','🐳','🐬','🐠','🌵','🌲','🌻','🍀','🍄',
  '🍎','🍌','🍇','🍉','🍒','🥕','🌽','🍞','🧀','🍕','🍔','🍟','🍦','🍰','☕','🍺',
  '⚽','🏀','🎾','🎸','🎺','🎨','🚗','🚌','🚲','✈️','🚀','⛵','🏠','🔑','💡','⭐',
];

export function sasEmoji(a: PublicIdentity, b: PublicIdentity): string[] {
  const [low, high] = compareBytes(a.signPk, b.signPk) < 0 ? [a, b] : [b, a];
  const h = fingerprintHash(low, high);
  const out: string[] = [];
  for (let i = 0; i < 6; i++) out.push(SAS_EMOJI[h[i]! & 0x3f]!);
  return out;
}
