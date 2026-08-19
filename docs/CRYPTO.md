# Cryptography

Every primitive described here comes from libsodium. There is no homemade
crypto. The code is a set of calls into established constructions plus careful
domain separation.

The implementation lives in [`shared/src/crypto`](../shared/src/crypto) and the
app, the server, and the test suite all use it **unchanged**, so the tests cover
exactly the code that runs on the phone.

## Primitives

| Purpose | Primitive |
| --- | --- |
| Device identity (signature) | Ed25519 |
| Key exchange | X25519 |
| KDF / fingerprints | BLAKE2b (keyed) |
| Message encryption | XChaCha20-Poly1305-IETF (AEAD) |
| Stretching the pairing code | Argon2id (3 iterations, 64 MiB) |

## Device identity

A single 32-byte seed produces two subkeys:

```
signSeed = BLAKE2b(key = seed, "locshare-identity-sign-v1")
kxSk     = BLAKE2b(key = seed, "locshare-identity-kx-v1")
```

That way only **one** secret has to sit in the OS keystore (Android Keystore /
iOS Keychain, `WHEN_UNLOCKED_THIS_DEVICE_ONLY`, excluded from backups).

At registration the device signs

```
"locshare-register-v1" || signPk || kxPk || timestamp
```

with Ed25519. The server verifies the signature and a ±10-minute time window, so
it can neither register someone else's identity nor replay an old registration.

## Pairing

1. Device A generates a random 10-character code (Crockford Base32,
   **50 bits of entropy**) and a public 16-byte `pairingNonce`.
2. `codeKey = Argon2id(code, salt = BLAKE2b("locshare-pair-salt-v1" || nonce))`
3. A uploads its public keys and device ID **only encrypted**:
   `AEAD(codeKey, {signPk, kxPk, deviceId}, AAD = "locshare-pair-init-v1" || nonce)`
4. B types in the code, decrypts the packet, and answers symmetrically with
   `AAD = "locshare-pair-accept-v1" || nonce`.
5. Both sides compute

```
dh   = X25519(own kxSk, peer kxPk)
root = BLAKE2b(key = codeKey,
               "locshare-root-v1" || dh || lowSignPk || lowKxPk || highSignPk || highKxPk)
```

   `low` and `high` follow from comparing the Ed25519 keys lexicographically, so
   both sides use the same order.

6. Both show the same **safety number** (8 groups of 5 digits) and the same
   **6 SAS emoji**, derived from

```
BLAKE2b("locshare-fingerprint-v1" || lowSignPk || lowKxPk || highSignPk || highKxPk)
```

7. Only once **both** users confirm does the server create the link and the app
   store the root key.

### What protects against what

* The code blocks **online** MITM attacks. Without it an attacker can neither
  read nor forge the pairing packets, and the server never sees it.
* The code alone is **not** complete MITM protection. 50 bits plus Argon2id make
  brute force expensive, but not impossible for an attacker who captures both
  ciphertexts and grinds offline. That is why comparing the safety number is
  mandatory and is the protection that actually counts. It catches any key
  swap, code or no code.
* The server caps entry attempts (5) and the lifetime of a pairing request
  (10 minutes).

## Messages

Session keys are derived from the root key per direction and per time epoch:

```
epoch = floor(unixSeconds / 21600)          # 6 hours
key   = BLAKE2b(key = root, "locshare-session-v1" || direction || epoch)
```

Time-based epochs need no extra round trip, which matters for an app that is
offline half the time and for messages that sit in the server queue for hours.

Every message:

```
nonce = 24 random bytes
ct    = XChaCha20-Poly1305(key, payload, nonce,
          AAD = "locshare-msg-v1" || direction || epoch || counter || ts
                || fromDeviceId || toDeviceId)
```

The AAD binds direction, order, time, and both device IDs, so a rerouted or
relabelled packet fails to decrypt.

### Replay protection

The recipient keeps an IPsec-style anti-replay window over a strictly
increasing counter from the sender (64-bit bitmap, stored persistently), plus:

* timestamp more than 5 minutes in the future → rejected
* timestamp older than 48 hours → rejected
* counter outside the window or already seen → rejected

The server plays no part in this and could not undermine it.

## Limits, stated plainly

* **No forward secrecy against the root key.** Epoch rotation limits the damage
  from a leaked session key, but anyone who extracts the root key from the
  keystore can derive every epoch. A double ratchet would be the next step. For
  a pair of devices in a long-lived relationship I chose robustness instead: no
  desync after days offline.
* **Metadata.** The server sees which two device IDs exchange how many packets
  and when, plus the source IPs. TLS and a VPN reduce that but do not remove it.
* **Compromised device.** Anyone with root access to an unlocked phone can read
  locations. No transport encryption helps there.
* **Message length.** There is no padding, so packet size roughly reveals
  whether a backlog rode along.
