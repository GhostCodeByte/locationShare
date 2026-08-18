# Relay-API (v1)

Basis-Pfad: `/v1`. Alle Requests und Responses sind JSON. Authentifizierung per
`Authorization: Bearer <deviceToken>`, außer bei `/v1/health` und
`/v1/devices/register`.

Der Server kennt **keinen** Endpunkt, der Koordinaten, Routen, Geofences oder
Statistiken entgegennimmt oder ausliefert. Alles unter `msg` ist für ihn ein
undurchsichtiger Base64-Blob.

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

## Registrierung

```http
POST /v1/devices/register
{ "signPk": "b64", "kxPk": "b64", "ts": 1766000000000, "sig": "b64",
  "registrationToken": "optional" }
```

Der Server prüft die Ed25519-Signatur über
`"locshare-register-v1" || signPk || kxPk || ts` und ein ±10-Minuten-Fenster.

```json
{ "deviceId": "K3M7Q-9XZ2T", "deviceToken": "…", "serverTime": 1766000000000 }
```

Eine erneute Registrierung mit demselben `signPk` behält die `deviceId` und
rotiert nur das Token (Reinstall), sodass eine bestehende Kopplung überlebt.

```http
DELETE /v1/devices/me
```

Löscht Gerät, Verbindung, offene Pairings und alle Queue-Einträge.

## Pairing

| Methode | Pfad | Zweck |
| --- | --- | --- |
| `POST` | `/v1/pair/request` | Anfrage mit `targetDeviceId`, `pairingNonce`, `sealedInit` |
| `GET` | `/v1/pair/pending` | Eingehende Anfragen für dieses Gerät |
| `POST` | `/v1/pair/accept` | `pairingId` + `sealedAccept` |
| `POST` | `/v1/pair/attempt-failed` | Verbrennt einen der 5 Code-Versuche |
| `GET` | `/v1/pair/:id` | Status + beide versiegelte Pakete (nur Beteiligte) |
| `POST` | `/v1/pair/confirm` | Nach dem Vergleich der Sicherheitsnummer |
| `DELETE` | `/v1/pair/:id` | Abbrechen |

Die Verbindung entsteht erst, wenn **beide** Seiten `confirm` aufgerufen haben.
Ein Gerät kann immer nur in genau einer Verbindung stehen — das erzwingt die
Datenbank über je einen Unique-Index auf beide Spalten von `links`.

## Verbindung

```http
GET    /v1/link      -> { deviceId, partnerDeviceId, paired }
DELETE /v1/link      -> löscht Verbindung + alle Queue-Einträge beider Seiten
```

Nach `DELETE /v1/link` schlägt jeder Sendeversuch mit `409 not-paired` fehl. Eine
automatische Wiederverbindung gibt es nicht; nötig ist ein vollständig neues
Pairing mit neuem Code und neuem Sicherheitsnummer-Vergleich.

## Nachrichten

```http
POST /v1/messages
{ "to": "K3M7Q-9XZ2T",
  "msg": { "v": 1, "epoch": 1234, "counter": 42, "ts": 1766000000000,
           "nonce": "b64(24)", "ct": "b64" } }
```

Der Server prüft ausschließlich das Framing (Feldtypen, Nonce-Länge,
Größenlimit) und ob `to` der eingetragene Partner ist. Läuft die Queue über,
werden die **ältesten** Blobs verworfen — bei Standortdaten ist das Neueste das
Relevante.

```http
GET  /v1/messages?wait=25&limit=50
POST /v1/messages/ack   { "ids": ["…"] }
```

`wait` öffnet einen Long Poll (max. `maxLongPollSeconds`), der sofort
zurückkehrt, sobald etwas eintrifft. Das ersetzt FCM/APNs — Google und Apple
erfahren dadurch nichts über die Kommunikation. Bestätigte Blobs werden sofort
gelöscht, unbestätigte spätestens nach `messageTtlSeconds`.

## Nutzlasten (nur innerhalb des AEAD sichtbar)

```ts
{ t: 'loc',    fix: LocationFix, backlog?: LocationFix[] }
{ t: 'status', sharing: 'active' | 'paused', pausedUntil?: number | null }
{ t: 'hb',     ts: number, battery?: number | null }
{ t: 'unpair' }
```

`LocationFix`: `lat`, `lon`, `ts`, `acc` und optional `speed`, `heading`, `alt`,
`altAcc`, `battery`, `charging`, `motion`, `manual`.

## Fehlercodes

| Status | `error` | Bedeutung |
| --- | --- | --- |
| 400 | `invalid-field`, `bad-signature`, `timestamp-out-of-range` | Eingabe abgelehnt |
| 401 | `unauthorised` | Token fehlt oder ist ungültig |
| 403 | `not-your-pairing`, `not-your-partner`, `registration-closed` | Zugriff verweigert |
| 404 | `unknown-device`, `pairing-not-found` | |
| 409 | `already-paired`, `not-paired`, `pairing-not-accepted` | Zustandskonflikt |
| 410 | `pairing-expired` | |
| 413 | `payload-too-large` | |
| 429 | `rate-limited`, `too-many-attempts`, `too-many-open-pairings` | |
