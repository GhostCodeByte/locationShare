import sodium from 'react-native-libsodium';
import { setSodium, type SodiumAdapter } from '@locshare/protocol';

/**
 * react-native-libsodium adapter. Same narrow interface as the Node adapter
 * used by the server and the test suite, so the protocol code that runs on the
 * phone is byte-for-byte the code that is covered by `npm test`.
 */
let ready: Promise<void> | null = null;

export function initCrypto(): Promise<void> {
  if (ready) return ready;
  ready = (async () => {
    await sodium.ready;

    const adapter: SodiumAdapter = {
      randombytes_buf: (n) => sodium.randombytes_buf(n),
      crypto_generichash: (out, msg, key) =>
        key ? sodium.crypto_generichash(out, msg, key) : sodium.crypto_generichash(out, msg),
      crypto_sign_seed_keypair: (seed) => {
        const kp = sodium.crypto_sign_seed_keypair(seed);
        return { publicKey: kp.publicKey, privateKey: kp.privateKey };
      },
      crypto_sign_detached: (msg, sk) => sodium.crypto_sign_detached(msg, sk),
      crypto_sign_verify_detached: (sig, msg, pk) => sodium.crypto_sign_verify_detached(sig, msg, pk),
      crypto_scalarmult_base: (sk) => sodium.crypto_scalarmult_base(sk),
      crypto_scalarmult: (sk, pk) => sodium.crypto_scalarmult(sk, pk),
      crypto_aead_xchacha20poly1305_ietf_encrypt: (m, ad, n, k) =>
        sodium.crypto_aead_xchacha20poly1305_ietf_encrypt(m, ad, null, n, k),
      crypto_aead_xchacha20poly1305_ietf_decrypt: (c, ad, n, k) =>
        sodium.crypto_aead_xchacha20poly1305_ietf_decrypt(null, c, ad, n, k),
      crypto_pwhash: (out, pw, salt, ops, mem, alg) => sodium.crypto_pwhash(out, pw, salt, ops, mem, alg),
      compare_equal: (a, b) => {
        if (a.length !== b.length) return false;
        let diff = 0;
        for (let i = 0; i < a.length; i++) diff |= a[i]! ^ b[i]!;
        return diff === 0;
      },
      memzero: (buf) => {
        try {
          sodium.memzero(buf);
        } catch {
          buf.fill(0);
        }
      },
      crypto_pwhash_ALG_ARGON2ID13: sodium.crypto_pwhash_ALG_ARGON2ID13,
      crypto_pwhash_SALTBYTES: sodium.crypto_pwhash_SALTBYTES,
    };

    setSodium(adapter);
  })();
  return ready;
}
