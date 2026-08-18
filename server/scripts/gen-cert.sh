#!/usr/bin/env bash
# Generates a self-signed certificate for a private-network relay and prints the
# SHA-256 fingerprint that you enter in the app under
# Settings -> Server -> Certificate pinning.
#
# Usage: ./scripts/gen-cert.sh 192.168.1.50
#        ./scripts/gen-cert.sh relay.home.arpa
set -euo pipefail

HOST="${1:-}"
if [[ -z "$HOST" ]]; then
  echo "usage: $0 <ip-or-hostname>" >&2
  exit 1
fi

OUT_DIR="$(cd "$(dirname "$0")/.." && pwd)/certs"
mkdir -p "$OUT_DIR"

if [[ "$HOST" =~ ^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
  SAN="IP:$HOST"
else
  SAN="DNS:$HOST"
fi

openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 \
  -keyout "$OUT_DIR/key.pem" -out "$OUT_DIR/cert.pem" \
  -days 3650 -nodes -subj "/CN=$HOST" -addext "subjectAltName=$SAN" 2>/dev/null

chmod 600 "$OUT_DIR/key.pem"

FP=$(openssl x509 -in "$OUT_DIR/cert.pem" -noout -fingerprint -sha256 | cut -d= -f2)

cat <<EOF

Certificate written to $OUT_DIR

  TLS_CERT_FILE=/certs/cert.pem
  TLS_KEY_FILE=/certs/key.pem

Enter this fingerprint in the app (Settings -> Server -> Certificate pinning):

  $FP

Compare it on both phones before you pair.
EOF
