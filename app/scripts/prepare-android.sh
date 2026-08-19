#!/usr/bin/env bash
#
# Generates app/android/ and applies the project's native configuration.
#
# The native project is boilerplate and stays out of the repository (see
# docs/NATIVE_SETUP.md), so it has to be recreated on a fresh clone and in CI.
# This script does exactly what the docs describe, in a form that can run
# unattended. It is idempotent: with app/android/ already present it only
# re-applies the patches.
#
set -euo pipefail

app_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
android_dir="$app_dir/android"
templates="$app_dir/native-templates"

rn_version="$(node -p "require('$app_dir/package.json').dependencies['react-native']")"
app_name="$(node -p "require('$app_dir/app.json').name")"

if [[ ! -d "$android_dir" ]]; then
  echo "==> Generating the React Native $rn_version project for $app_name"
  tmp="$(mktemp -d)"
  trap 'rm -rf "$tmp"' EXIT
  npx --yes @react-native-community/cli@15.0.1 init "$app_name" \
    --version "$rn_version" \
    --directory "$tmp/project" \
    --skip-install \
    --skip-git-init \
    --install-pods false
  mv "$tmp/project/android" "$android_dir"
else
  echo "==> Reusing the existing app/android"
fi

echo "==> Merging AndroidManifest additions"
python3 "$app_dir/scripts/merge-manifest.py" \
  "$android_dir/app/src/main/AndroidManifest.xml" \
  "$templates/AndroidManifest.additions.xml"

echo "==> Enabling SQLCipher for op-sqlite"
gradle_file="$android_dir/app/build.gradle"
if ! grep -q 'op-sqlite' "$gradle_file"; then
  printf '\n// The history database is encrypted with SQLCipher (docs/NATIVE_SETUP.md).\nproject.ext.set("op-sqlite", [sqlcipher: true])\n' >> "$gradle_file"
fi

echo "==> Installing the notification icon"
drawable="$android_dir/app/src/main/res/drawable"
mkdir -p "$drawable"
cat > "$drawable/ic_stat_location.xml" <<'XML'
<!--
  Small icon for the permanent foreground-service notification. Android renders
  it as a silhouette, so it is a single white path on transparent.
-->
<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="24dp"
    android:height="24dp"
    android:viewportWidth="24"
    android:viewportHeight="24"
    android:tint="#FFFFFF">
    <path
        android:fillColor="#FFFFFF"
        android:pathData="M12,2C8.13,2 5,5.13 5,9c0,5.25 7,13 7,13s7,-7.75 7,-13c0,-3.87 -3.13,-7 -7,-7zM12,11.5c-1.38,0 -2.5,-1.12 -2.5,-2.5s1.12,-2.5 2.5,-2.5 2.5,1.12 2.5,2.5 -1.12,2.5 -2.5,2.5z" />
</vector>
XML

echo "==> Installing the backup exclusion rules"
xml_res="$android_dir/app/src/main/res/xml"
mkdir -p "$xml_res"
cat > "$xml_res/data_extraction_rules.xml" <<'XML'
<?xml version="1.0" encoding="utf-8"?>
<!--
  Referenced by android:dataExtractionRules. Keys live in the Keystore and the
  history database is SQLCipher-encrypted, but neither should ever reach a
  cloud backup or a device transfer, so everything is excluded.
-->
<data-extraction-rules>
    <cloud-backup>
        <exclude domain="root" />
        <exclude domain="file" />
        <exclude domain="database" />
        <exclude domain="sharedpref" />
        <exclude domain="external" />
    </cloud-backup>
    <device-transfer>
        <exclude domain="root" />
        <exclude domain="file" />
        <exclude domain="database" />
        <exclude domain="sharedpref" />
        <exclude domain="external" />
    </device-transfer>
</data-extraction-rules>
XML

echo "==> app/android is ready"
