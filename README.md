# LocationShare

Ende-zu-Ende-verschlüsseltes Standort-Teilen für **genau zwei Personen** —
ohne Accounts, ohne Telefonnummern, ohne Cloud. Zwei Telefone, ein selbst
gehosteter Server, der die Standorte niemals im Klartext sieht.

[![Tests](https://github.com/GhostCodeByte/locationShare/actions/workflows/ci.yml/badge.svg)](https://github.com/GhostCodeByte/locationShare/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

> **Status:** funktionsfähiger MVP. Die Krypto- und Protokolllogik ist durch
> 83 automatisierte Tests abgedeckt, der Server läuft in Docker. Die App wurde
> nicht extern auditiert — lies das [Bedrohungsmodell](docs/THREAT_MODEL.md),
> bevor du dich auf sie verlässt.

## Was es tut

* **Ende-zu-Ende-Verschlüsselung** mit libsodium (X25519, XChaCha20-Poly1305,
  Ed25519, Argon2id). Der Server bekommt nur undurchsichtige Blobs.
* **Pairing für zwei Geräte** über einen einmaligen Code plus einen
  Sicherheitsnummer-Vergleich, der aktive Man-in-the-Middle-Angriffe aufdeckt.
* **Hintergrund-Tracking** mit vier Sendemodi, darunter ein Smart-Modus, der
  sich an Bewegung und Akkustand anpasst.
* **Lokaler Verlauf** in einer SQLCipher-Datenbank, mit lokal berechneten
  Statistiken und wählbarer Aufbewahrungsdauer (Standard: 7 Tage).
* **Kreise** (Geofences) — Auswertung und Benachrichtigung passieren
  ausschließlich auf dem Gerät.
* **OSM-Karte** über MapLibre, bewusst reduziert, mit Offline-Downloads pro
  Land. Kein Google, kein Mapbox, kein Tracking-Kartendienst.
* **Freigabe pausieren** (15 min / 1 h / bis morgen / unbegrenzt) — der Partner
  sieht ausdrücklich „pausiert" statt eines vorgetäuschten Verbindungsfehlers.

## Was der Server nie erfährt

Latitude/Longitude · Routen · Geschwindigkeiten · Geofences und deren Namen ·
Bewegungsprofile · den Pairing-Code · irgendeinen Sitzungsschlüssel.

Er kennt: zwei zufällige Geräte-IDs, öffentliche Schlüssel, Zeitstempel und
Ciphertext-Blobs, die nach spätestens 24 Stunden (oder sofort nach Zustellung)
gelöscht werden. Dass in der Datenbank keine Spalte existiert, die Koordinaten
aufnehmen könnte, prüft die Testsuite explizit.

## Schnellstart

### 1. Server

```bash
git clone https://github.com/GhostCodeByte/locationShare.git
cd locationShare/server
cp .env.example .env
docker compose up --build -d
curl -s http://localhost:8443/health
```

Für Domain + HTTPS oder für eine IP im VPN mit Zertifikat-Pinning:
→ [docs/SELF_HOSTING.md](docs/SELF_HOSTING.md)

### 2. App

```bash
cd app
# einmalig die Nativ-Projekte erzeugen und konfigurieren:
#   -> docs/NATIVE_SETUP.md
npm install
npm run android      # oder: npm run ios
```

### 3. Koppeln

1. Beide Telefone auf denselben Server zeigen lassen.
2. Auf Gerät A die Geräte-ID von B eintippen → A zeigt einen Code.
3. Auf Gerät B den Code eingeben.
4. **Auf beiden Geräten die Sicherheitsnummer vergleichen** und bestätigen.

Ab jetzt läuft die Freigabe dauerhaft im Hintergrund.

## Aufbau

```
shared/   Krypto + Protokoll + Logik   (reines TypeScript, vollständig getestet)
server/   Relay: Fastify + SQLite + Docker
app/      React Native für Android und iOS
docs/     Architektur, Krypto, Protokoll, Bedrohungsmodell, Betrieb
```

Der sicherheitskritische Code liegt in `shared/` und läuft **identisch** auf dem
Telefon, auf dem Server und in der Testsuite — sie hängt nur von einem schmalen
libsodium-Interface ab, das je nach Plattform anders befüllt wird.

## Entwicklung

```bash
npm install          # Workspaces: shared + server
npm test             # 83 Tests: Krypto, Protokoll, Relay, Geo-Logik
npm run typecheck
npm run server:dev   # Relay lokal auf Port 8443
```

## Dokumentation

| Dokument | Inhalt |
| --- | --- |
| [ARCHITECTURE.md](docs/ARCHITECTURE.md) | Aufbau, Datenfluss, Akkustrategie |
| [CRYPTO.md](docs/CRYPTO.md) | Schlüsselableitung, Pairing, Nachrichtenformat, **Grenzen** |
| [PROTOCOL.md](docs/PROTOCOL.md) | Vollständige Relay-API |
| [THREAT_MODEL.md](docs/THREAT_MODEL.md) | Wer was kann — und was nicht |
| [SELF_HOSTING.md](docs/SELF_HOSTING.md) | Betrieb, TLS, Pinning, Konfiguration |
| [NATIVE_SETUP.md](docs/NATIVE_SETUP.md) | Android- und iOS-Build |
| [SECURITY.md](SECURITY.md) | Schwachstellen melden |

## Bewusste Nicht-Ziele

Accounts, Gruppen, Chat, Web-App, Social Features, Admin-Dashboard, Analytics,
Crash-Reporter, Push-Dienste. Jedes davon würde Metadaten erzeugen oder die
Angriffsfläche vergrößern.

Es gibt außerdem **keinen versteckten Tracking-Modus**: Android zeigt dauerhaft
eine Foreground-Service-Benachrichtigung, iOS den Standortindikator, und der
eigene Freigabestatus steht permanent auf der Karte.

## Lizenz

[MIT](LICENSE)
