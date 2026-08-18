/**
 * Narrow libsodium surface used by the protocol.
 *
 * The protocol code never imports a concrete libsodium build. Both the mobile
 * app (react-native-libsodium, JSI/native) and the server / test suite
 * (libsodium-wrappers-sumo) register an adapter that implements this interface.
 * That keeps a single, auditable implementation of the cryptography and lets us
 * unit-test it in plain Node.
 *
 * Every primitive below is a standard libsodium construction. There is no
 * hand-rolled cryptography anywhere in this repository.
 */
export interface SodiumAdapter {
  /** Cryptographically secure random bytes. */
  randombytes_buf(length: number): Uint8Array;

  /** BLAKE2b, optionally keyed. Used as KDF/PRF and for fingerprints. */
  crypto_generichash(outLength: number, message: Uint8Array, key?: Uint8Array): Uint8Array;

  /** Ed25519 keypair from a 32 byte seed. */
  crypto_sign_seed_keypair(seed: Uint8Array): { publicKey: Uint8Array; privateKey: Uint8Array };
  crypto_sign_detached(message: Uint8Array, privateKey: Uint8Array): Uint8Array;
  crypto_sign_verify_detached(sig: Uint8Array, message: Uint8Array, publicKey: Uint8Array): boolean;

  /** X25519 public key for a given secret scalar. */
  crypto_scalarmult_base(secretKey: Uint8Array): Uint8Array;
  /** X25519 Diffie-Hellman. Throws / returns all-zero on small-order input. */
  crypto_scalarmult(secretKey: Uint8Array, publicKey: Uint8Array): Uint8Array;

  /** XChaCha20-Poly1305-IETF AEAD. */
  crypto_aead_xchacha20poly1305_ietf_encrypt(
    message: Uint8Array,
    additionalData: Uint8Array | null,
    nonce: Uint8Array,
    key: Uint8Array,
  ): Uint8Array;
  crypto_aead_xchacha20poly1305_ietf_decrypt(
    ciphertext: Uint8Array,
    additionalData: Uint8Array | null,
    nonce: Uint8Array,
    key: Uint8Array,
  ): Uint8Array;

  /** Argon2id. Used only to stretch the short human pairing code. */
  crypto_pwhash(
    outLength: number,
    password: Uint8Array,
    salt: Uint8Array,
    opsLimit: number,
    memLimit: number,
    algorithm: number,
  ): Uint8Array;

  /** Constant-time comparison. */
  compare_equal(a: Uint8Array, b: Uint8Array): boolean;

  /** Best-effort zeroing of a secret buffer. */
  memzero(buf: Uint8Array): void;

  readonly crypto_pwhash_ALG_ARGON2ID13: number;
  readonly crypto_pwhash_SALTBYTES: number;
}

let adapter: SodiumAdapter | null = null;

/** Registered once at app/server start-up, before any protocol call. */
export function setSodium(impl: SodiumAdapter): void {
  adapter = impl;
}

export function sodium(): SodiumAdapter {
  if (!adapter) {
    throw new Error('libsodium adapter not initialised - call setSodium() during start-up');
  }
  return adapter;
}

export const NONCE_BYTES = 24;
export const KEY_BYTES = 32;
export const TAG_BYTES = 16;
