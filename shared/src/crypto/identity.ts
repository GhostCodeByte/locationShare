import { sodium } from './sodium';
import { concat, lpConcat, toBase64, u64le, utf8 } from '../util/bytes';

/**
 * Long term device identity.
 *
 * Everything is derived deterministically from a single 32 byte master seed so
 * that exactly one secret has to live in the platform keystore (Android
 * Keystore / iOS Keychain). The seed never leaves the device.
 */
export const IDENTITY_SEED_BYTES = 32;

export interface PublicIdentity {
  /** Ed25519 public key - authenticates the device towards the relay. */
  signPk: Uint8Array;
  /** X25519 public key - used for the pairing key agreement. */
  kxPk: Uint8Array;
}

export interface Identity extends PublicIdentity {
  signSk: Uint8Array;
  kxSk: Uint8Array;
}

const SIGN_SUBKEY = utf8('locshare-identity-sign-v1');
const KX_SUBKEY = utf8('locshare-identity-kx-v1');

export function generateIdentitySeed(): Uint8Array {
  return sodium().randombytes_buf(IDENTITY_SEED_BYTES);
}

export function deriveIdentity(seed: Uint8Array): Identity {
  if (seed.length !== IDENTITY_SEED_BYTES) {
    throw new Error(`identity seed must be ${IDENTITY_SEED_BYTES} bytes`);
  }
  const s = sodium();
  const signSeed = s.crypto_generichash(32, SIGN_SUBKEY, seed);
  const kxSk = s.crypto_generichash(32, KX_SUBKEY, seed);
  const signPair = s.crypto_sign_seed_keypair(signSeed);
  s.memzero(signSeed);
  return {
    signPk: signPair.publicKey,
    signSk: signPair.privateKey,
    kxPk: s.crypto_scalarmult_base(kxSk),
    kxSk,
  };
}

/**
 * Stable, self-certifying short identifier shown in the UI. The relay assigns
 * its own random device id; this one is derived from the keys so a user can
 * spot a swapped identity even before the fingerprint check.
 */
export function identityTag(pub: PublicIdentity): string {
  const h = sodium().crypto_generichash(8, lpConcat(utf8('locshare-tag-v1'), pub.signPk, pub.kxPk));
  const alphabet = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'; // Crockford base32, no I/L/O/U
  let out = '';
  for (let i = 0; i < 8; i++) out += alphabet[h[i]! & 0x1f];
  return `${out.slice(0, 4)}-${out.slice(4)}`;
}

/**
 * Canonical message signed when registering with a relay. Binds both public
 * keys and a timestamp so the relay can verify key possession and reject
 * replayed registrations.
 */
export function registrationChallenge(pub: PublicIdentity, timestampMs: number): Uint8Array {
  return concat(lpConcat(utf8('locshare-register-v1'), pub.signPk, pub.kxPk), u64le(timestampMs));
}

export function signRegistration(identity: Identity, timestampMs: number): Uint8Array {
  return sodium().crypto_sign_detached(registrationChallenge(identity, timestampMs), identity.signSk);
}

export function verifyRegistration(
  pub: PublicIdentity,
  timestampMs: number,
  signature: Uint8Array,
): boolean {
  try {
    return sodium().crypto_sign_verify_detached(signature, registrationChallenge(pub, timestampMs), pub.signPk);
  } catch {
    return false;
  }
}

export function publicIdentityToWire(pub: PublicIdentity): { signPk: string; kxPk: string } {
  return { signPk: toBase64(pub.signPk), kxPk: toBase64(pub.kxPk) };
}
