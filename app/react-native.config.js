/**
 * The native projects are generated, not checked in (docs/NATIVE_SETUP.md), so
 * the CLI autodetects them from app/android and app/ios. Autolinking reads
 * project.android.packageName from that detection, so do not pin `project`
 * here: an empty object suppresses the detection and breaks the build.
 */
module.exports = {
  assets: [],
};
