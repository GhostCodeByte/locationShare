# Architektur

```
┌────────────────────┐            ┌────────────────────┐
│   Telefon A        │            │   Telefon B        │
│                    │            │                    │
│  OS-Keystore       │            │  OS-Keystore       │
│   · Identity-Seed  │            │   · Identity-Seed  │
│   · Root-Key       │            │   · Root-Key       │
│   · DB-Key         │            │   · DB-Key         │
│                    │            │                    │
│  SQLCipher-DB      │            │  SQLCipher-DB      │
│   · eigene Fixes   │            │   · eigene Fixes   │
│   · Partner-Fixes  │            │   · Partner-Fixes  │
│   · Kreise         │            │   · Kreise         │
└─────────┬──────────┘            └──────────┬─────────┘
          │  AEAD-Blob                       │  AEAD-Blob
          │  (XChaCha20-Poly1305)            │
          ▼                                  ▼
       ┌───────────────────────────────────────────┐
       │   Relay (Docker, Node + SQLite)           │
       │   speichert: Ciphertext, Absender,        │
       │   Empfänger, Zeitstempel, TTL             │
       │   speichert nicht: alles andere           │
       └───────────────────────────────────────────┘
```

## Drei Pakete

| Paket | Inhalt |
| --- | --- |
| `shared/` | Krypto, Protokolltypen, Sendepolitik, Geofence-Logik, Statistik, GPX — reines TypeScript ohne Plattformabhängigkeiten |
| `server/` | Fastify-Relay, SQLite, Docker |
| `app/` | React Native (Android + iOS) |

`shared/` ist der Schlüssel zur Testbarkeit: Der sicherheitskritische Code hängt
nur von einem schmalen libsodium-Interface ab
([`SodiumAdapter`](../shared/src/crypto/sodium.ts)). In Node registriert die
Testsuite `libsodium-wrappers-sumo`, auf dem Telefon `react-native-libsodium` —
derselbe Code, zwei Backends. `npm test` deckt damit genau die Logik ab, die
später auf dem Gerät läuft.

## Datenfluss eines Standort-Updates

1. `Geolocation.watchPosition` liefert eine Position.
2. `tracker` baut daraus einen `LocationFix` (inkl. Akku und Bewegungsklasse).
3. `decideSend()` entscheidet anhand von Modus, Bewegung, Akku und
   Mindestabstand, ob gesendet wird — reine Funktion, vollständig getestet.
4. Der Fix wird lokal gespeichert (falls Aufbewahrung ≠ *nie*) und **immer**
   lokal gegen die Kreise geprüft.
5. `sealMessage()` verschlüsselt den Payload mit dem Sitzungsschlüssel der
   aktuellen Epoche.
6. `RelayClient` lädt den Blob hoch. Scheitert das, landet er in der lokalen
   Outbox und wird beim nächsten Erfolg als `backlog` nachgereicht.
7. Der Partner holt ihn per Long Poll, prüft Replay-Fenster und Zeitstempel,
   entschlüsselt, speichert und wertet seine eigenen Kreise aus.
8. Der Partner bestätigt — der Server löscht den Blob sofort.

## Hintergrundbetrieb

* **Android:** notifee-Foreground-Service mit `foregroundServiceType=location`
  und dauerhaft sichtbarer Benachrichtigung. Der Service-Task hält den Long Poll
  offen.
* **iOS:** `UIBackgroundModes: location` plus
  `showsBackgroundLocationIndicator`, sodass der Statusindikator sichtbar
  bleibt.

Es gibt keinen Codepfad, der ohne diese sichtbaren Anzeigen trackt.

## Akkustrategie

Long Polling statt Polling im Sekundentakt; `distanceFilter` und Sample-Intervall
folgen dem gewählten Modus. Im Smart-Modus:

| Zustand | Basisintervall |
| --- | --- |
| Stillstand | 15 min |
| Gehen | 90 s |
| Laufen | 60 s |
| Fahrrad | 30 s |
| Auto | 20 s |

Multipliziert mit einem Akkufaktor: ≤ 5 % → ×6, ≤ 10 % → ×4, ≤ 20 % → ×2,5,
≤ 35 % → ×1,5, beim Laden ×0,8. Zusätzlich gibt es eine harte Untergrenze
(20 s) und eine Obergrenze (30 min, danach Keepalive), und eine deutliche
Ortsveränderung sendet sofort. Alle Werte stehen in
[`shared/src/geo/sendPolicy.ts`](../shared/src/geo/sendPolicy.ts) und sind
getestet.

## Was bewusst fehlt

Keine Accounts, keine Telefonnummern, keine Gruppen, kein Chat, keine Web-App,
kein Admin-Dashboard, keine Analytics, keine Crash-Reporter, keine Push-Dienste.
Jede dieser Funktionen würde entweder Metadaten erzeugen oder die Angriffsfläche
vergrößern.
