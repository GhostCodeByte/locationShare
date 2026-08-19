# Relay API (v1)

Base path: `/v1`. All requests and responses are JSON. Authentication uses
`Authorization: Bearer <deviceToken>`, except for `/v1/health` and
`/v1/devices/register`.

The server has **no** endpoint that accepts or returns coordinates, routes,
geofences, or statistics. Everything under `msg` is an opaque base64 blob to it.

## Health

```http
GET /v1/health
```

```json
{
  "ok": true,
  "name": "my-relay",
  "apiVersion": 1,
  "serverTime": 1766000000000,
  "limits": {
    "maxMessageBytes": 16384,
    "messageTtlSeconds": 86400,
    "pairingTtlSeconds": 600,
    "maxQueuePerDevice": 200,
    "maxLongPollSeconds": 25
  }
}
```

## Registration

```http
POST /v1/devices/register
{ "signPk": "b64", "kxPk": "b64", "ts": 1766000000000, "sig": "b64",
  "registrationToken": "optional" }
```

The server verifies the Ed25519 signature over
`"locshare-register-v1" || signPk || kxPk || ts` and a ±10-minute window.

```json
{ "deviceId": "K3M7Q-9XZ2T", "deviceToken": "…", "serverTime": 1766000000000 }
```

Registering again with the same `signPk` keeps the `deviceId` and only rotates
the token, so a reinstall does not break an existing pairing.

```http
DELETE /v1/devices/me
```

Deletes the device, the link, any open pairings, and all queue entries.

## Pairing

| Method | Path | Purpose |
| --- | --- | --- |
| `POST` | `/v1/pair/request` | Request with `targetDeviceId`, `pairingNonce`, `sealedInit` |
| `GET` | `/v1/pair/pending` | Incoming requests for this device |
| `POST` | `/v1/pair/accept` | `pairingId` + `sealedAccept` |
| `POST` | `/v1/pair/attempt-failed` | Burns one of the 5 code attempts |
| `GET` | `/v1/pair/:id` | Status plus both sealed packets (participants only) |
| `POST` | `/v1/pair/confirm` | After the safety-number comparison |
| `DELETE` | `/v1/pair/:id` | Cancel |

The link only comes into existence once **both** sides have called `confirm`. A
device can be in exactly one link at a time, which the database enforces with a
unique index on each of the two columns of `links`.

## Link

```http
GET    /v1/link      -> { deviceId, partnerDeviceId, paired }
DELETE /v1/link      -> deletes the link and all queue entries on both sides
```

After `DELETE /v1/link` every send attempt fails with `409 not-paired`. There is
no automatic reconnect. You need a full new pairing with a new code and a new
safety-number comparison.

## Messages

```http
POST /v1/messages
{ "to": "K3M7Q-9XZ2T",
  "msg": { "v": 1, "epoch": 1234, "counter": 42, "ts": 1766000000000,
           "nonce": "b64(24)", "ct": "b64" } }
```

The server checks only the framing (field types, nonce length, size limit) and
whether `to` is the registered partner. When the queue overflows it drops the
**oldest** blobs, since for location data the newest is the one that matters.

```http
GET  /v1/messages?wait=25&limit=50
POST /v1/messages/ack   { "ids": ["…"] }
```

`wait` opens a long poll (up to `maxLongPollSeconds`) that returns as soon as
something arrives. This replaces FCM and APNs, so Google and Apple learn nothing
about the communication. Acknowledged blobs are deleted immediately,
unacknowledged ones after `messageTtlSeconds` at the latest.

## Payloads (visible only inside the AEAD)

```ts
{ t: 'loc',    fix: LocationFix, backlog?: LocationFix[] }
{ t: 'status', sharing: 'active' | 'paused', pausedUntil?: number | null }
{ t: 'hb',     ts: number, battery?: number | null }
{ t: 'unpair' }
```

`LocationFix`: `lat`, `lon`, `ts`, `acc`, and optionally `speed`, `heading`,
`alt`, `altAcc`, `battery`, `charging`, `motion`, `manual`.

## Error codes

| Status | `error` | Meaning |
| --- | --- | --- |
| 400 | `invalid-field`, `bad-signature`, `timestamp-out-of-range` | Input rejected |
| 401 | `unauthorised` | Token missing or invalid |
| 403 | `not-your-pairing`, `not-your-partner`, `registration-closed` | Access denied |
| 404 | `unknown-device`, `pairing-not-found` | |
| 409 | `already-paired`, `not-paired`, `pairing-not-accepted` | State conflict |
| 410 | `pairing-expired` | |
| 413 | `payload-too-large` | |
| 429 | `rate-limited`, `too-many-attempts`, `too-many-open-pairings` | |
