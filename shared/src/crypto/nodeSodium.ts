import _sodium from 'libsodium-wrappers-sumo';
import { setSodium, type SodiumAdapter } from './sodium';

/**
 * libsodium adapter for Node (server + test suite). The mobile app registers
 * an equivalent adapter backed by react-native-libsodium; see
 * app/src/crypto/sodiumProvider.ts.
 */
export async function initNodeSodium(): Promise<SodiumAdapter> {
  await _sodium.ready;
  const s = _sodium;

  const adapter: SodiumAdapter = {
    randombytes_buf: (n) => s.randombytes_buf(n),
    crypto_generichash: (out, msg, key) => s.crypto_generichash(out, msg, key),
    crypto_sign_seed_keypair: (seed) => {
      const kp = s.crypto_sign_seed_keypair(seed);
      return { publicKey: kp.publicKey, privateKey: kp.privateKey };
    },
    crypto_sign_detached: (msg, sk) => s.crypto_sign_detached(msg, sk),
    crypto_sign_verify_detached: (sig, msg, pk) => s.crypto_sign_verify_detached(sig, msg, pk),
    crypto_scalarmult_base: (sk) => s.crypto_scalarmult_base(sk),
    crypto_scalarmult: (sk, pk) => s.crypto_scalarmult(sk, pk),
    crypto_aead_xchacha20poly1305_ietf_encrypt: (m, ad, n, k) =>
      s.crypto_aead_xchacha20poly1305_ietf_encrypt(m, ad, null, n, k),
    crypto_aead_xchacha20poly1305_ietf_decrypt: (c, ad, n, k) =>
      s.crypto_aead_xchacha20poly1305_ietf_decrypt(null, c, ad, n, k),
    crypto_pwhash: (out, pw, salt, ops, mem, alg) => s.crypto_pwhash(out, pw, salt, ops, mem, alg),
    compare_equal: (a, b) => a.length === b.length && s.memcmp(a, b),
    memzero: (buf) => s.memzero(buf),
    crypto_pwhash_ALG_ARGON2ID13: s.crypto_pwhash_ALG_ARGON2ID13,
    crypto_pwhash_SALTBYTES: s.crypto_pwhash_SALTBYTES,
  };

  setSodium(adapter);
  return adapter;
}
