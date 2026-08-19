# Building the app

The repository holds the complete JS/TS side of the app plus the
platform-specific snippets. The generated native projects (`android/`, `ios/`)
are deliberately **not** checked in. They are boilerplate, they go stale fast,
and they would bloat a security repo for no gain.

## Requirements

* Node ≥ 20, JDK 17, Android SDK 34+
* for iOS: macOS, Xcode 15+, CocoaPods

## 1. Android, in one command

```bash
npm install --prefix app
bash app/scripts/prepare-android.sh
```

The script generates `app/android/` and applies everything the project needs on
top of the stock template. Run it again any time; it only re-applies the
patches when `app/android/` already exists.

What it does:

* generates the React Native project named after `app.json` (`LocationShare`),
  pinned to the `react-native` version in `app/package.json`
* merges
  [`native-templates/AndroidManifest.additions.xml`](../app/native-templates/AndroidManifest.additions.xml)
  into the generated manifest: the location permissions including
  `ACCESS_BACKGROUND_LOCATION`, `POST_NOTIFICATIONS` (Android 13+),
  `FOREGROUND_SERVICE_LOCATION` with the notifee service typed as a location
  service, and `android:allowBackup="false"`
* turns on SQLCipher for op-sqlite in `android/app/build.gradle`
* writes the monochrome `ic_stat_location` notification icon and the
  `data_extraction_rules` that keep app data out of cloud backups and device
  transfers

Building the APK on GitHub runs the same script, so a local build and a CI
build produce the same native project.

## 2. Configure iOS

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

## 3. Run it

```bash
npm run android      # or: npm run ios
```

The shared crypto package sits outside `app/` and comes in through
`metro.config.js` (`watchFolders`). Do not copy it in, or the app and the test
suite will drift apart.

## Release build (Android)

```bash
cd app/android
./gradlew assembleRelease      # or bundleRelease for the Play Store
```

Restrict the ABIs to cut the build time, for example
`-PreactNativeArchitectures=arm64-v8a` for a modern phone.

Sign it the way you would any RN project, through `android/app/build.gradle` and
your own keystore. The keystore does **not** belong in the repository.

## Building an APK on GitHub

The **Android APK** workflow
([`.github/workflows/android-apk.yml`](../.github/workflows/android-apk.yml))
builds one on a runner and attaches it to the run. It starts by hand only, from
Actions → Android APK → Run workflow, and it picks the ABIs there. The default,
`arm64-v8a`, covers every phone sold in the last several years and is the
fastest option.

The result is a release APK signed with the React Native template's debug key,
so it installs on a phone but is not a store build. Grab it from the run's
Artifacts section; artifacts expire after 30 days.

## Setting up both phones

1. Install the app and grant the permissions (location *always*,
   notifications).
2. Enter the same server address on both, and the same certificate fingerprint
   if you use one.
3. On device A: enter device B's ID. A code appears.
4. On device B: the request shows up, type in the code.
5. On **both** phones, compare the safety number and confirm.

That is it. Sharing now runs in the background from here on.
