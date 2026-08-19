# Threat model

## The goal

Two people share their location with each other continuously. Nobody else, the
server operator included, should learn **where** they are or have been.

## Attackers and what they can achieve

### 1. The server operator (or whoever takes over the server)

**Can:** see which two device IDs exchange how many packets and when; see the
source IPs; delay, drop, or replay packets; close registration.

**Cannot:** read locations. The root key comes out of an X25519 DH tied to the
pairing code, and the server sees neither. The database has no column that could
hold a coordinate, and the test suite checks that explicitly
([`server/test/relay.test.ts`](../server/test/relay.test.ts), section
*zero knowledge guarantees*).

**Cannot:** replay old packets unnoticed. The counter window and the timestamp
check run on the receiving device.

**Cannot:** sit in the middle during pairing without being caught. The two
safety numbers would diverge.

### 2. Network observers

With HTTPS: they see timings and packet sizes, not contents. With certificate
pinning, even a forged CA certificate gets them nowhere.

Without TLS (the VPN exception you have to opt into explicitly): they see device
IDs and ciphertexts, still no locations.

### 3. An active MITM during pairing

They need the 10-character code to forge the sealed identity packets. Even if
they get it, say by brute-forcing a captured packet offline, they still fail at
the safety-number comparison, as long as the users actually perform it. That is
why the step cannot be skipped and the app spells out why it matters.

### 4. A third party trying to join

A device can be in exactly one link. Requesting an already-paired device gets a
`409`. Messages to a non-partner device get a `403`. Even if a blob did get
through, it would be useless without the root key.

### 5. Whoever gets hold of the phone

On a **locked** device: the keys sit in the OS keystore
(`WHEN_UNLOCKED_THIS_DEVICE_ONLY`), the history database is encrypted with
SQLCipher, and its key is in the keystore too. Both platforms exclude backups
(`allowBackup=false`, ThisDeviceOnly).

On an **unlocked** device, or with root or a jailbreak: lost. This app can do
nothing about that. What the user can do is keep retention short (7 days by
default) or set it to `never`.

### 6. Google and Apple

Neither is a delivery path: no push services, no Google Play Services location
API, no Google or Mapbox maps. Notifications are strictly local, and delivery
runs over long polling against your own server.

## Deliberate non-goals

* **Hiding *that* communication happens.** No cover traffic, no padding, no
  onion routing.
* **Protection against denial of service.** Shut down the server and location
  exchange stops. The app buffers locally and sends later.
* **Forward secrecy against root-key theft.** See [CRYPTO.md](CRYPTO.md).
* **Hidden tracking.** There is none, and that is a security property rather
  than a gap. Android keeps a foreground-service notification on screen, iOS
  shows the location indicator, and your own sharing status sits permanently on
  the map.

## What the operator has to do

* Keep the server updated and set `REGISTRATION_OPEN=false` once both phones are
  registered.
* On a domain: use a valid TLS certificate, or use pinning instead.
* Server backups are unnecessary. It holds only short-lived ciphertexts, and
  losing it costs one re-registration at most.
