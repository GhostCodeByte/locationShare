# Self-Hosting

Der Relay ist ein einzelner Node-Prozess mit einer SQLite-Datei. Er braucht
wenige MB RAM und läuft problemlos auf einem Raspberry Pi.

## Schnellstart

```bash
git clone https://github.com/GhostCodeByte/locationShare.git
cd locationShare/server
cp .env.example .env
docker compose up --build -d
curl -s http://localhost:8443/health
```

## Variante A — Domain mit HTTPS (empfohlen)

Reverse Proxy davor, TLS dort terminieren:

```bash
# .env
BIND_ADDRESS=127.0.0.1
TRUST_PROXY=true
```

Caddy:

```caddyfile
relay.example.org {
    reverse_proxy 127.0.0.1:8443
}
```

nginx (Long Polling braucht großzügige Timeouts):

```nginx
server {
    listen 443 ssl http2;
    server_name relay.example.org;

    location / {
        proxy_pass http://127.0.0.1:8443;
        proxy_read_timeout 60s;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

In der App eintragen: `https://relay.example.org`.

## Variante B — IP/Port im privaten Netz oder VPN

Für WireGuard, Tailscale oder ein Heimnetz. Selbstsigniertes Zertifikat
erzeugen und in der App pinnen:

```bash
cd server
./scripts/gen-cert.sh 192.168.1.50    # oder relay.home.arpa
```

Das Skript legt `certs/cert.pem` und `certs/key.pem` an und gibt den
SHA-256-Fingerprint aus. Dann in `.env`:

```bash
TLS_CERT_FILE=/certs/cert.pem
TLS_KEY_FILE=/certs/key.pem
```

In der App: Adresse `https://192.168.1.50:8443` und den Fingerprint unter
*Einstellungen → Server → Zertifikat-Pinning* eintragen. **Auf beiden Telefonen
denselben Fingerprint** — vergleicht ihn miteinander, bevor ihr koppelt.

Ganz ohne TLS geht es nur, wenn in der App die HTTP-Ausnahme aktiviert wird.
Die Ende-zu-Ende-Verschlüsselung bleibt dabei aktiv, aber ein Beobachter im
Netz sieht Zeitpunkte und Geräte-IDs.

## Konfiguration

Alle Werte haben sichere Defaults, siehe [`server/.env.example`](../server/.env.example).

| Variable | Default | Wirkung |
| --- | --- | --- |
| `MESSAGE_TTL_SECONDS` | `86400` | Nicht abgeholte Blobs werden danach gelöscht |
| `PAIRING_TTL_SECONDS` | `600` | Lebensdauer einer Kopplungsanfrage |
| `MAX_QUEUE_PER_DEVICE` | `200` | Ältere Blobs fallen bei Überlauf raus |
| `MAX_MESSAGE_BYTES` | `16384` | Größenlimit pro Paket |
| `RATE_LIMIT_MAX` | `600` / min / IP | Globales Limit |
| `REGISTER_RATE_LIMIT_MAX` | `10` / min / IP | Registrierungen |
| `REGISTRATION_OPEN` | `true` | **Nach dem Setup auf `false` stellen** |
| `REGISTRATION_TOKEN` | – | Optionales gemeinsames Geheimnis |
| `DEVICE_IDLE_TTL_SECONDS` | `15552000` | Ungekoppelte Karteileichen aufräumen |
| `LOG_LEVEL` | `warn` | `silent` loggt gar nichts |

## Logging

Request-Logging ist im Code abgeschaltet (`disableRequestLogging: true`), Bodies
werden nirgends geloggt, Request-IDs sind konstant `-`. Selbst auf `debug` fällt
kein Standortbezug an — es gibt keinen. Docker-Logs sind auf 2 × 1 MB begrenzt.

## Betrieb

```bash
docker compose logs -f          # sollte nahezu leer sein
docker compose pull && docker compose up -d --build   # Update
docker compose down             # stoppen (Volume bleibt)
docker volume rm server_relay-data                    # alles löschen
```

Ein Backup lohnt sich nicht: Die Datenbank enthält nur Geräteregistrierungen und
kurzlebige Ciphertexte. Nach einem Verlust registrieren sich beide Geräte neu;
die Kopplung selbst lebt auf den Telefonen und muss dann einmal neu bestätigt
werden.

## Härtung

Das Compose-File läuft bereits als unprivilegierter Nutzer, mit `read_only`,
`cap_drop: ALL` und `no-new-privileges`. Sinnvolle Ergänzungen:

* Port nur über VPN erreichbar machen statt ihn ins Internet zu hängen.
* `REGISTRATION_OPEN=false` nach der Einrichtung.
* fail2ban oder ein Proxy-Ratelimit vor dem Relay.
