# Bedrohungsmodell

## Schutzziel

Zwei Menschen teilen dauerhaft ihren Standort miteinander. Niemand sonst — auch
nicht der Betreiber des Servers — soll erfahren, **wo** sie sind oder waren.

## Angreifer und was sie erreichen können

### 1. Der Server-Betreiber (oder wer den Server übernimmt)

**Kann:** sehen, welche zwei Geräte-IDs wann wie viele Pakete austauschen; die
Quell-IPs sehen; Pakete verzögern, verwerfen oder wiedereinspielen; die
Registrierung sperren.

**Kann nicht:** Standorte lesen. Der Root-Key entsteht aus einem X25519-DH, der
mit dem Pairing-Code verknüpft ist; beides sieht der Server nie. In der
Datenbank existiert keine Spalte, die Koordinaten aufnehmen könnte — die
Testsuite prüft das explizit
([`server/test/relay.test.ts`](../server/test/relay.test.ts), Abschnitt
*zero knowledge guarantees*).

**Kann nicht:** alte Pakete unbemerkt wiedereinspielen. Zähler-Fenster und
Zeitstempelprüfung laufen auf dem Empfängergerät.

**Kann nicht:** sich beim Pairing dazwischenschalten, ohne aufzufliegen — die
Sicherheitsnummern beider Geräte würden auseinanderlaufen.

### 2. Netzwerkbeobachter

Bei HTTPS: sieht Zeitpunkte und Paketgrößen, nicht die Inhalte. Bei
Zertifikat-Pinning kann er auch mit einem gefälschten CA-Zertifikat nichts
aufbrechen.

Ohne TLS (die ausdrücklich abzuwählende VPN-Ausnahme): sieht Geräte-IDs und
Ciphertexte, weiterhin keine Standorte.

### 3. Aktiver MITM während des Pairings

Muss den 10-Zeichen-Code kennen, um die versiegelten Identitätspakete zu
fälschen. Gelingt ihm das (etwa durch Offline-Brute-Force eines mitgeschnittenen
Pakets), scheitert er trotzdem am Vergleich der Sicherheitsnummer — sofern die
Nutzer ihn wirklich durchführen. Deshalb ist dieser Schritt nicht
überspringbar und die App erklärt ihn im Klartext.

### 4. Dritter, der sich einklinken will

Ein Gerät kann in genau einer Verbindung stehen; der Versuch, ein bereits
gekoppeltes Gerät anzufragen, wird mit `409` abgelehnt. Nachrichten an ein
Nicht-Partner-Gerät werden mit `403` verworfen. Selbst wenn ein Blob durchkäme,
wäre er ohne Root-Key unbrauchbar.

### 5. Wer das Telefon in die Hand bekommt

Bei **gesperrtem** Gerät: Schlüssel liegen im OS-Keystore
(`WHEN_UNLOCKED_THIS_DEVICE_ONLY`), die Verlaufsdatenbank ist mit SQLCipher
verschlüsselt, der Schlüssel ebenfalls im Keystore. Backups sind auf beiden
Plattformen ausgeschlossen (`allowBackup=false`, ThisDeviceOnly).

Bei **entsperrtem** Gerät oder Root/Jailbreak: verloren. Dagegen kann diese App
nichts tun. Gegenmaßnahme des Nutzers: kurze Aufbewahrungsdauer (Standard
7 Tage) oder `nie`.

### 6. Google und Apple

Werden nicht als Zustellweg verwendet: keine Push-Dienste, keine Google-Play-
Services-Standort-API, keine Google-/Mapbox-Karten. Benachrichtigungen sind
ausschließlich lokal, die Zustellung läuft über Long Polling gegen den eigenen
Server.

## Bewusste Nicht-Ziele

* **Verbergen, *dass* kommuniziert wird.** Kein Cover Traffic, kein Padding, kein
  Onion Routing.
* **Schutz gegen Verweigerung des Dienstes.** Wer den Server abschaltet,
  verhindert Standortaustausch. Die App puffert lokal und sendet später nach.
* **Forward Secrecy gegen Root-Key-Diebstahl.** Siehe [CRYPTO.md](CRYPTO.md).
* **Verstecktes Tracking.** Gibt es nicht — und das ist eine
  Sicherheitseigenschaft, keine Lücke: Android zeigt dauerhaft eine
  Foreground-Service-Benachrichtigung, iOS den Standortindikator, und der eigene
  Freigabestatus steht permanent auf der Karte.

## Was der Betreiber selbst tun muss

* Server aktuell halten, `REGISTRATION_OPEN=false` setzen, sobald beide Telefone
  registriert sind.
* Bei Domain-Betrieb: gültiges TLS-Zertifikat, sonst Pinning verwenden.
* Backups des Servers sind unnötig — er enthält nur kurzlebige Ciphertexte. Ein
  Verlust kostet höchstens eine Neuregistrierung.
