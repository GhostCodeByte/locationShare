# App bauen

Das Repository enthält den kompletten JS/TS-Teil der App sowie die
plattformspezifischen Snippets. Die generierten Nativ-Projekte (`android/`,
`ios/`) sind bewusst **nicht** eingecheckt — sie sind Boilerplate, veralten
schnell und blähen ein Sicherheits-Repo unnötig auf.

## Voraussetzungen

* Node ≥ 20, JDK 17, Android SDK 34+
* für iOS: macOS, Xcode 15+, CocoaPods

## 1. Nativ-Projekte erzeugen

```bash
cd app
npx @react-native-community/cli init LocationShare \
    --version 0.76.5 --directory ./_tmp --skip-install
mv ./_tmp/android ./android
mv ./_tmp/ios ./ios
rm -rf ./_tmp
npm install
```

Der App-Name in `app.json` ist `LocationShare` — er muss zum generierten Projekt
passen.

## 2. Android konfigurieren

Übernimm die Blöcke aus
[`native-templates/AndroidManifest.additions.xml`](../app/native-templates/AndroidManifest.additions.xml)
in `android/app/src/main/AndroidManifest.xml`:

* Standort-Permissions inkl. `ACCESS_BACKGROUND_LOCATION`
* `POST_NOTIFICATIONS` (Android 13+)
* `FOREGROUND_SERVICE_LOCATION` und der notifee-Service mit
  `android:foregroundServiceType="location"`
* `android:allowBackup="false"`

Zusätzlich ein monochromes Icon `ic_stat_location` unter
`android/app/src/main/res/drawable/` ablegen (24 dp, weiß auf transparent) — es
wird für die Dauerbenachrichtigung verwendet.

Für SQLCipher in `android/app/build.gradle`:

```gradle
project.ext.set("op-sqlite", [sqlcipher: true])
```

## 3. iOS konfigurieren

Übernimm die Keys aus
[`native-templates/Info.plist.additions.xml`](../app/native-templates/Info.plist.additions.xml):

* `NSLocationWhenInUseUsageDescription`
* `NSLocationAlwaysAndWhenInUseUsageDescription`
* `UIBackgroundModes` mit `location`

Danach:

```bash
cd ios && pod install && cd ..
```

Für SQLCipher in der `Podfile`:

```ruby
ENV['OP_SQLITE_SQLCIPHER'] = '1'
```

## 4. Starten

```bash
npm run android      # oder: npm run ios
```

Das gemeinsame Krypto-Paket liegt außerhalb von `app/` und wird über
`metro.config.js` (`watchFolders`) eingebunden — an dieser Stelle also nichts
kopieren, sonst laufen App und Testsuite auseinander.

## Release-Build (Android)

```bash
cd android
./gradlew assembleRelease      # oder bundleRelease für den Play Store
```

Signieren wie in jedem RN-Projekt über `android/app/build.gradle` und einen
eigenen Keystore. Der Keystore gehört **nicht** ins Repository.

## Beide Telefone einrichten

1. App installieren, Berechtigungen erteilen (Standort *immer*,
   Benachrichtigungen).
2. Dieselbe Serveradresse eintragen, ggf. denselben Zertifikat-Fingerprint.
3. Auf Gerät A: Geräte-ID von B eingeben → Code wird angezeigt.
4. Auf Gerät B: Anfrage erscheint, Code eintippen.
5. Auf **beiden** Geräten die Sicherheitsnummer vergleichen und bestätigen.

Fertig — ab hier läuft die Freigabe dauerhaft im Hintergrund.
