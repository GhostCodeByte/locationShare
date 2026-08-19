# Building the app

The repository holds the complete JS/TS side of the app plus the
platform-specific snippets. The generated native projects (`android/`, `ios/`)
are deliberately **not** checked in. They are boilerplate, they go stale fast,
and they would bloat a security repo for no gain.

## Requirements

* Node ≥ 20, JDK 17, Android SDK 34+
* for iOS: macOS, Xcode 15+, CocoaPods

## 1. Generate the native projects

```bash
cd app
npx @react-native-community/cli init LocationShare \
    --version 0.76.5 --directory ./_tmp --skip-install
mv ./_tmp/android ./android
mv ./_tmp/ios ./ios
rm -rf ./_tmp
npm install
```

The app name in `app.json` is `LocationShare` and has to match the generated
project.

## 2. Configure Android

Copy the blocks from
[`native-templates/AndroidManifest.additions.xml`](../app/native-templates/AndroidManifest.additions.xml)
into `android/app/src/main/AndroidManifest.xml`:

* location permissions including `ACCESS_BACKGROUND_LOCATION`
* `POST_NOTIFICATIONS` (Android 13+)
* `FOREGROUND_SERVICE_LOCATION` and the notifee service with
  `android:foregroundServiceType="location"`
* `android:allowBackup="false"`

Also drop a monochrome icon `ic_stat_location` into
`android/app/src/main/res/drawable/` (24 dp, white on transparent). The
persistent notification uses it.

For SQLCipher, in `android/app/build.gradle`:

```gradle
project.ext.set("op-sqlite", [sqlcipher: true])
```

## 3. Configure iOS

Copy the keys from
[`native-templates/Info.plist.additions.xml`](../app/native-templates/Info.plist.additions.xml):

* `NSLocationWhenInUseUsageDescription`
* `NSLocationAlwaysAndWhenInUseUsageDescription`
* `UIBackgroundModes` with `location`

Then:

```bash
cd ios && pod install && cd ..
```

For SQLCipher, in the `Podfile`:

```ruby
ENV['OP_SQLITE_SQLCIPHER'] = '1'
```

## 4. Run it

```bash
npm run android      # or: npm run ios
```

The shared crypto package sits outside `app/` and comes in through
`metro.config.js` (`watchFolders`). Do not copy it in, or the app and the test
suite will drift apart.

## Release build (Android)

```bash
cd android
./gradlew assembleRelease      # or bundleRelease for the Play Store
```

Sign it the way you would any RN project, through `android/app/build.gradle` and
your own keystore. The keystore does **not** belong in the repository.

## Setting up both phones

1. Install the app and grant the permissions (location *always*,
   notifications).
2. Enter the same server address on both, and the same certificate fingerprint
   if you use one.
3. On device A: enter device B's ID. A code appears.
4. On device B: the request shows up, type in the code.
5. On **both** phones, compare the safety number and confirm.

That is it. Sharing now runs in the background from here on.
