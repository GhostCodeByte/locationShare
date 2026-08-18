# Sicherheitslücken melden

Bitte **keine** öffentlichen Issues für Sicherheitsprobleme.

Nutze stattdessen die private Meldefunktion von GitHub:
**Security → Report a vulnerability** in diesem Repository.

Ich melde mich normalerweise innerhalb weniger Tage. Wenn du möchtest, wird
dein Name im Fix-Commit genannt.

## Besonders relevant

* Alles, wodurch der Relay an Klartext-Standorte käme.
* Umgehung des Sicherheitsnummer-Vergleichs beim Pairing.
* Replay- oder Reorder-Angriffe, die das Anti-Replay-Fenster überlisten.
* Schlüsselmaterial, das den OS-Keystore verlässt oder in einem Backup landet.
* Wege, ein drittes Gerät in eine bestehende Kopplung einzuschleusen.

## Bekannte, dokumentierte Grenzen

Diese sind bewusst so und brauchen keine Meldung — siehe
[docs/CRYPTO.md](docs/CRYPTO.md) und [docs/THREAT_MODEL.md](docs/THREAT_MODEL.md):

* Keine Forward Secrecy gegenüber einem gestohlenen Root-Key.
* Der Relay sieht Metadaten (welche Geräte-IDs, wann, wie viele Pakete).
* Ein kompromittiertes, entsperrtes Telefon gibt alles preis.
* Kein Padding, keine Verschleierung der Paketgrößen.

## Scope

Dieses Repository. Nicht im Scope: fremde Instanzen, die jemand betreibt, und
Abhängigkeiten Dritter (bitte direkt dort melden).
