# LocationShare

End-to-end encrypted location sharing for **exactly two people**. No accounts,
no phone numbers, no cloud. Two phones and one self-hosted server that never
sees a coordinate in the clear.

[![Tests](https://github.com/GhostCodeByte/locationShare/actions/workflows/ci.yml/badge.svg)](https://github.com/GhostCodeByte/locationShare/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

> **Status:** working MVP. 83 automated tests cover the crypto and protocol
> logic, and the server runs in Docker. Nobody has audited the app externally,
> so read the [threat model](docs/THREAT_MODEL.md) before you rely on it.

## What it does

* **End-to-end encryption** with libsodium (X25519, XChaCha20-Poly1305,
  Ed25519, Argon2id). The server only ever handles opaque blobs.
* **Two-device pairing** through a one-time code plus a safety-number
  comparison that exposes an active man-in-the-middle.
* **Background tracking** in four send modes, including a smart mode that
  reacts to movement and battery level.
* **Local history** in a SQLCipher database, with statistics computed on the
  phone and a retention period you pick (7 days by default).
* **Circles** (geofences). The phone evaluates them and fires the notification;
  nothing leaves the device.
* **OSM map** through MapLibre, deliberately plain, with per-country offline
  downloads. No Google, no Mapbox, no map service that tracks you.
* **Pause sharing** (15 min / 1 h / until tomorrow / indefinitely). Your partner
  sees "paused" instead of a faked connection error.

## What the server never learns

Latitude and longitude, routes, speeds, geofences and their names, movement
patterns, the pairing code, any session key.

It knows two random device IDs, public keys, timestamps, and ciphertext blobs
that it deletes after 24 hours at the latest, or immediately once delivered. The
test suite checks explicitly that the database has no column capable of holding
a coordinate.

## Quick start

### 1. Server

```bash
git clone https://github.com/GhostCodeByte/locationShare.git
cd locationShare/server
cp .env.example .env
docker compose up --build -d
curl -s http://localhost:8443/health
```

For a domain with HTTPS, or an IP on a VPN with certificate pinning, see
[docs/SELF_HOSTING.md](docs/SELF_HOSTING.md).

### 2. App

```bash
npm install --prefix app
bash app/scripts/prepare-android.sh   # generates app/android, see docs/NATIVE_SETUP.md
npm run android --prefix app          # or: npm run ios --prefix app
```

No Android toolchain at hand? The **Android APK** workflow builds one on a
GitHub runner. Start it by hand from Actions and take the APK from the run's
artifacts.

### 3. Pair

1. Point both phones at the same server.
2. On device A, type in device B's ID. A shows a code.
3. On device B, enter that code.
4. **Compare the safety number on both phones** and confirm.

Sharing now runs in the background from here on.

## Layout

```
shared/   crypto + protocol + logic   (plain TypeScript, fully tested)
server/   relay: Fastify + SQLite + Docker
app/      React Native for Android and iOS
docs/     architecture, crypto, protocol, threat model, operations
```

The security-critical code lives in `shared/` and runs **identically** on the
phone, on the server, and in the test suite. It depends only on a narrow
libsodium interface that each platform fills in differently.

## Development

```bash
npm install          # workspaces: shared + server
npm test             # 83 tests: crypto, protocol, relay, geo logic
npm run typecheck
npm run server:dev   # relay locally on port 8443
```

## Documentation

| Document | Contents |
| --- | --- |
| [ARCHITECTURE.md](docs/ARCHITECTURE.md) | Structure, data flow, battery strategy |
| [CRYPTO.md](docs/CRYPTO.md) | Key derivation, pairing, message format, **limits** |
| [PROTOCOL.md](docs/PROTOCOL.md) | The full relay API |
| [THREAT_MODEL.md](docs/THREAT_MODEL.md) | Who can do what, and what they cannot |
| [SELF_HOSTING.md](docs/SELF_HOSTING.md) | Operation, TLS, pinning, configuration |
| [NATIVE_SETUP.md](docs/NATIVE_SETUP.md) | Android and iOS builds |
| [SECURITY.md](SECURITY.md) | Reporting vulnerabilities |

## Deliberate non-goals

Accounts, groups, chat, a web app, social features, an admin dashboard,
analytics, crash reporters, push services. Every one of them would either
produce metadata or widen the attack surface.

There is also **no hidden tracking mode**. Android keeps a foreground-service
notification on screen, iOS shows the location indicator, and your own sharing
status sits permanently on the map.

## License

[MIT](LICENSE)
