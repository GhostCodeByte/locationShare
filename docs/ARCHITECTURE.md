# Architecture

```
┌────────────────────┐            ┌────────────────────┐
│   Phone A          │            │   Phone B          │
│                    │            │                    │
│  OS keystore       │            │  OS keystore       │
│   · identity seed  │            │   · identity seed  │
│   · root key       │            │   · root key       │
│   · DB key         │            │   · DB key         │
│                    │            │                    │
│  SQLCipher DB      │            │  SQLCipher DB      │
│   · own fixes      │            │   · own fixes      │
│   · partner fixes  │            │   · partner fixes  │
│   · circles        │            │   · circles        │
└─────────┬──────────┘            └──────────┬─────────┘
          │  AEAD blob                       │  AEAD blob
          │  (XChaCha20-Poly1305)            │
          ▼                                  ▼
       ┌───────────────────────────────────────────┐
       │   Relay (Docker, Node + SQLite)           │
       │   stores: ciphertext, sender,             │
       │   recipient, timestamp, TTL               │
       │   stores nothing else                     │
       └───────────────────────────────────────────┘
```

## Three packages

| Package | Contents |
| --- | --- |
| `shared/` | Crypto, protocol types, send policy, geofence logic, statistics, GPX. Plain TypeScript with no platform dependencies |
| `server/` | Fastify relay, SQLite, Docker |
| `app/` | React Native (Android + iOS) |

`shared/` is what makes the project testable. The security-critical code depends
only on a narrow libsodium interface
([`SodiumAdapter`](../shared/src/crypto/sodium.ts)). Under Node the test suite
registers `libsodium-wrappers-sumo`, on the phone it is
`react-native-libsodium`. Same code, two backends. So `npm test` covers exactly
the logic that later runs on the device.

## Data flow of a location update

1. `Geolocation.watchPosition` reports a position.
2. `tracker` turns it into a `LocationFix`, including battery and motion class.
3. `decideSend()` weighs mode, motion, battery, and minimum distance to decide
   whether to send. It is a pure function and fully tested.
4. The phone stores the fix locally (unless retention is *never*) and **always**
   checks it against the circles locally.
5. `sealMessage()` encrypts the payload with the session key of the current
   epoch.
6. `RelayClient` uploads the blob. If that fails, the blob goes into the local
   outbox and rides along as `backlog` on the next successful send.
7. The partner fetches it via long poll, checks the replay window and the
   timestamp, decrypts, stores, and evaluates its own circles.
8. The partner acknowledges, and the server deletes the blob immediately.

## Running in the background

* **Android:** a notifee foreground service with
  `foregroundServiceType=location` and a permanently visible notification. The
  service task keeps the long poll open.
* **iOS:** `UIBackgroundModes: location` plus
  `showsBackgroundLocationIndicator`, so the status indicator stays visible.

No code path tracks without those visible indicators.

## Battery strategy

Long polling replaces per-second polling, and `distanceFilter` and the sample
interval follow the selected mode. In smart mode:

| State | Base interval |
| --- | --- |
| Stationary | 15 min |
| Walking | 90 s |
| Running | 60 s |
| Cycling | 30 s |
| Driving | 20 s |

Multiply that by a battery factor: ≤ 5 % → ×6, ≤ 10 % → ×4, ≤ 20 % → ×2.5,
≤ 35 % → ×1.5, and ×0.8 while charging. On top of that sit a hard floor (20 s)
and a ceiling (30 min, keepalive after that), and a large change in position
sends right away. All the numbers live in
[`shared/src/geo/sendPolicy.ts`](../shared/src/geo/sendPolicy.ts) and are
tested.

## What is deliberately missing

No accounts, no phone numbers, no groups, no chat, no web app, no admin
dashboard, no analytics, no crash reporters, no push services. Each of those
would either produce metadata or widen the attack surface.
