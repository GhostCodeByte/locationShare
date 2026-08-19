# Self-hosting

The relay is a single Node process with one SQLite file. It needs a few MB of
RAM and runs fine on a Raspberry Pi.

## Quick start

```bash
git clone https://github.com/GhostCodeByte/locationShare.git
cd locationShare/server
cp .env.example .env
docker compose up --build -d
curl -s http://localhost:8443/health
```

## Option A: domain with HTTPS (recommended)

Put a reverse proxy in front and terminate TLS there:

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

nginx (long polling needs generous timeouts):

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

Enter `https://relay.example.org` in the app.

## Option B: IP and port on a private network or VPN

For WireGuard, Tailscale, or a home network. Generate a self-signed certificate
and pin it in the app:

```bash
cd server
./scripts/gen-cert.sh 192.168.1.50    # or relay.home.arpa
```

The script writes `certs/cert.pem` and `certs/key.pem` and prints the SHA-256
fingerprint. Then in `.env`:

```bash
TLS_CERT_FILE=/certs/cert.pem
TLS_KEY_FILE=/certs/key.pem
```

In the app: address `https://192.168.1.50:8443`, and the fingerprint under
*Settings → Server → Certificate pinning*. Use **the same fingerprint on both
phones**, and compare them with each other before you pair.

Running without TLS at all only works if you turn on the HTTP exception in the
app. End-to-end encryption still applies, but anyone watching the network sees
timings and device IDs.

## Configuration

Every value has a safe default. See
[`server/.env.example`](../server/.env.example).

| Variable | Default | Effect |
| --- | --- | --- |
| `MESSAGE_TTL_SECONDS` | `86400` | Uncollected blobs are deleted after this |
| `PAIRING_TTL_SECONDS` | `600` | Lifetime of a pairing request |
| `MAX_QUEUE_PER_DEVICE` | `200` | Older blobs drop out on overflow |
| `MAX_MESSAGE_BYTES` | `16384` | Size limit per packet |
| `RATE_LIMIT_MAX` | `600` / min / IP | Global limit |
| `REGISTER_RATE_LIMIT_MAX` | `10` / min / IP | Registrations |
| `REGISTRATION_OPEN` | `true` | **Set to `false` once you are set up** |
| `REGISTRATION_TOKEN` | none | Optional shared secret |
| `DEVICE_IDLE_TTL_SECONDS` | `15552000` | Cleans up unpaired leftovers |
| `LOG_LEVEL` | `warn` | `silent` logs nothing at all |

## Logging

Request logging is off in the code (`disableRequestLogging: true`), no bodies
are ever logged, and request IDs are a constant `-`. Even at `debug` nothing
location-related shows up, because there is nothing. Docker logs are capped at
2 × 1 MB.

## Operations

```bash
docker compose logs -f          # should be close to empty
docker compose pull && docker compose up -d --build   # update
docker compose down             # stop (volume stays)
docker volume rm server_relay-data                    # delete everything
```

A backup is not worth the trouble. The database holds device registrations and
short-lived ciphertexts, nothing else. If you lose it, both devices register
again; the pairing itself lives on the phones and just needs one fresh
confirmation.

## Hardening

The compose file already runs as an unprivileged user, with `read_only`,
`cap_drop: ALL`, and `no-new-privileges`. Worth adding:

* Expose the port over a VPN instead of hanging it on the internet.
* `REGISTRATION_OPEN=false` once you are set up.
* fail2ban or a proxy rate limit in front of the relay.
