# Kryptografie

Alle hier beschriebenen Primitive stammen aus libsodium. Es gibt keine
selbstgebaute Kryptografie: der Code besteht aus Aufrufen etablierter
Konstruktionen plus sauberer Domain-Separation.

Die Implementierung liegt in [`shared/src/crypto`](../shared/src/crypto) und
wird von App, Server und Testsuite **identisch** verwendet — die Tests decken
also genau den Code ab, der auf dem Telefon läuft.

## Primitive

| Zweck | Primitive |
| --- | --- |
| Geräteidentität (Signatur) | Ed25519 |
| Schlüsselaustausch | X25519 |
| KDF / Fingerprints | BLAKE2b (keyed) |
| Nachrichtenverschlüsselung | XChaCha20-Poly1305-IETF (AEAD) |
| Stretching des Pairing-Codes | Argon2id (3 Iterationen, 64 MiB) |

## Geräteidentität

Aus einem einzigen 32-Byte-Seed werden zwei Subkeys abgeleitet:

```
signSeed = BLAKE2b(key = seed, "locshare-identity-sign-v1")
kxSk     = BLAKE2b(key = seed, "locshare-identity-kx-v1")
```

Damit muss nur **ein** Geheimnis im OS-Keystore liegen (Android Keystore /
iOS Keychain, `WHEN_UNLOCKED_THIS_DEVICE_ONLY`, von Backups ausgenommen).

Bei der Registrierung signiert das Gerät

```
"locshare-register-v1" || signPk || kxPk || timestamp
```

mit Ed25519. Der Server prüft die Signatur und ein ±10-Minuten-Zeitfenster, kann
also keine fremde Identität registrieren und keine alte Registrierung
wiedereinspielen.

## Pairing

1. Gerät A erzeugt einen zufälligen 10-Zeichen-Code (Crockford-Base32,
   **50 Bit Entropie**) und ein öffentliches 16-Byte-`pairingNonce`.
2. `codeKey = Argon2id(code, salt = BLAKE2b("locshare-pair-salt-v1" || nonce))`
3. A lädt seine öffentlichen Schlüssel + Device-ID **nur verschlüsselt** hoch:
   `AEAD(codeKey, {signPk, kxPk, deviceId}, AAD = "locshare-pair-init-v1" || nonce)`
4. B tippt den Code ein, entschlüsselt das Paket und antwortet symmetrisch mit
   `AAD = "locshare-pair-accept-v1" || nonce`.
5. Beide berechnen

```
dh   = X25519(eigener kxSk, fremder kxPk)
root = BLAKE2b(key = codeKey,
               "locshare-root-v1" || dh || lowSignPk || lowKxPk || highSignPk || highKxPk)
```

   `low`/`high` ergeben sich aus dem lexikografischen Vergleich der Ed25519-
   Schlüssel, damit beide Seiten dieselbe Reihenfolge verwenden.

6. Beide zeigen dieselbe **Sicherheitsnummer** (8 × 5 Ziffern) und dieselben
   **6 SAS-Emoji**, abgeleitet aus

```
BLAKE2b("locshare-fingerprint-v1" || lowSignPk || lowKxPk || highSignPk || highKxPk)
```

7. Erst wenn **beide** Nutzer bestätigt haben, legt der Server die Verbindung an
   und die App speichert den Root-Key.

### Was schützt wogegen

* Der Code verhindert **online** durchgeführte MITM-Angriffe: Wer ihn nicht
  kennt, kann die Pairing-Pakete weder lesen noch fälschen. Der Server sieht den
  Code nie.
* Der Code allein ist **kein** vollständiger MITM-Schutz. 50 Bit plus Argon2id
  machen Brute Force teuer, aber nicht unmöglich, wenn ein Angreifer beide
  Ciphertexte mitschneidet und offline rechnet. Deshalb ist der Vergleich der
  Sicherheitsnummer verpflichtend und der maßgebliche Schutz — er deckt jeden
  Schlüsseltausch auf, unabhängig vom Code.
* Der Server begrenzt Eingabeversuche (5) und die Lebensdauer einer
  Pairing-Anfrage (10 Minuten).

## Nachrichten

Sitzungsschlüssel werden pro Richtung und pro Zeit-Epoche aus dem Root-Key
abgeleitet:

```
epoch = floor(unixSeconds / 21600)          # 6 Stunden
key   = BLAKE2b(key = root, "locshare-session-v1" || direction || epoch)
```

Zeitbasierte Epochen brauchen keinen zusätzlichen Roundtrip — wichtig für eine
App, die die halbe Zeit offline ist, und für Nachrichten, die einige Stunden in
der Serverqueue liegen.

Jede Nachricht:

```
nonce = 24 zufällige Bytes
ct    = XChaCha20-Poly1305(key, payload, nonce,
          AAD = "locshare-msg-v1" || direction || epoch || counter || ts
                || fromDeviceId || toDeviceId)
```

Die AAD bindet Richtung, Reihenfolge, Zeit und beide Geräte-IDs — ein
umgeleitetes oder umetikettiertes Paket schlägt bei der Entschlüsselung fehl.

### Replay-Schutz

Der Empfänger führt ein IPsec-artiges Anti-Replay-Fenster über einen streng
monoton wachsenden Zähler des Senders (64er-Bitmap, persistent gespeichert),
zusätzlich:

* Zeitstempel mehr als 5 Minuten in der Zukunft → abgelehnt
* Zeitstempel älter als 48 Stunden → abgelehnt
* Zähler außerhalb des Fensters oder bereits gesehen → abgelehnt

Der Server ist an diesem Schutz nicht beteiligt und könnte ihn auch nicht
aushebeln.

## Grenzen — ehrlich benannt

* **Keine Forward Secrecy gegenüber dem Root-Key.** Die Epochenrotation
  begrenzt den Schaden eines geleakten Sitzungsschlüssels, aber wer den Root-Key
  aus dem Keystore extrahiert, kann alle Epochen ableiten. Ein Doppel-Ratchet
  wäre der nächste Schritt; für ein Gerätepaar mit langlebiger Beziehung wurde
  bewusst Robustheit (kein Desync bei tagelanger Offline-Zeit) vorgezogen.
* **Metadaten.** Der Server sieht, welche zwei Geräte-IDs wann wie viele Pakete
  austauschen, und die Quell-IPs. TLS und ein VPN reduzieren das, beseitigen es
  aber nicht.
* **Kompromittiertes Gerät.** Wer Root-Zugriff auf ein entsperrtes Telefon hat,
  kommt an Standorte. Dagegen hilft keine Transportverschlüsselung.
* **Nachrichtenlänge.** Es gibt kein Padding; die Paketgröße verrät grob, ob ein
  Backlog mitgeschickt wurde.
