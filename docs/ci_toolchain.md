# CI toolchain

CI builds and tests the Android and iOS apps on the toolchain the GitHub runner image already ships, and only downloads what the
image lacks. This is done by `.github/actions/prepare-android-build/resolve_toolchain.sh`, the first step of that action.

## What is used

| Toolchain | Expected | Where the expectation lives |
|---|---|---|
| Java | 17 | `JAVA_MAJOR` in `.github/actions/prepare-android-build/toolchain-expectations.conf` |
| NDK | any 27.x (fallback 27.3.13750724) | `NDK_MAJOR`, `NDK_FALLBACK` in the same file |
| Build-tools | 36.1.x (fallback 36.1.0) | `BUILD_TOOLS_VERSION`, `BUILD_TOOLS_FALLBACK` |
| Platform | android-36 | `PLATFORM_API` |
| Node | the major of `.nvmrc` | `.nvmrc` |
| Ruby | the minor of `.ruby-version` | `.ruby-version` |
| Gradle | the wrapper's version | `android/gradle/wrapper/gradle-wrapper.properties` |

- The NDK and build-tools versions the resolver found are passed to Gradle as the `ndkVersion` and `buildToolsVersion`
  properties (`android/build.gradle` falls back to the values above when they are not set, for example in Android Studio).
- Node and Ruby: the resolver rewrites `.nvmrc` to its major and `.ruby-version` to the cached version of its minor in the
  CI checkout when the image's tool-cache has them, so `setup-node` and `setup-ruby` use the cached version instead of
  downloading the exact patch. When it does not, the exact pin stays and is downloaded.
- Something the image does not ship is downloaded (the SDK parts with retries) and listed in the job summary and in a
  warning, so it can be reviewed and the expected version bumped.
- Gradle, CMake (the native modules ask for 3.22.1, which the image does not ship) and Maven dependencies download in the
  build and are not checked.
- JDK 17 is what React Native's setup docs use. Java 21 builds; Java 25 fails in the Android Gradle Plugin's native
  configure step unless `JAVA_TOOL_OPTIONS=--enable-native-access=ALL-UNNAMED` is set, and Gradle 9.9.4 breaks the Kotlin
  compile of React Native's Gradle plugins, so both wait for a React Native or Expo upgrade.

## iOS

`.github/actions/prepare-ios-build/resolve_ios_toolchain.sh` resolves the Xcode and the Simulator runtime;
`prepare-ios-build` runs it after the Android resolver has handled Node and Ruby (`TOOLCHAIN_COMPONENTS="node ruby"`, the same
rule and the same `.nvmrc` / `.ruby-version` rewrite as above, titled "Node and Ruby" in the job summary).

| Toolchain | Expected | Where the expectation lives |
|---|---|---|
| Xcode | 27 or newer | `XCODE_MAJOR` in `.github/actions/prepare-ios-build/ios-toolchain-expectations.conf` |
| iOS SDK | 27 or newer | `IOS_SDK_MAJOR` in the same file |
| iOS Simulator runtime | the active SDK's exact version | derived: `xcodebuild` reports "iOS X.Y is not installed" for another one |

- The expectations are minimums. The image's default Xcode is used when it meets them; otherwise the newest
  `/Applications/Xcode_<version>.app` that does is selected (`xcode-select`, and `DEVELOPER_DIR` for the later steps).
- Xcode is never downloaded. An image without one that meets the minimum fails the build and names the runner to use
  (`xcode-27`).
- Only a missing Simulator runtime is downloaded (`xcodebuild -downloadPlatform iOS`, with retries and a check that the exact
  version arrived), and that is listed in the job summary and in a warning.
- The action's `toolchain-downloaded` output is `true` when the runtime, Node or Ruby was downloaded.
- The legacy v1 E2E templates keep their own runners and iOS versions until they are deleted.

## The local check

`npm run check:toolchain` (also run by `npm install`) says what CI uses and warns when this machine is older. The iOS part
(Xcode, iOS SDK, Simulator runtime) runs on macOS only; on other systems it says it was not checked. `CHECK_IOS=1` or `0`
forces it on or off.

## The e2e emulator

The runner image ships the Android SDK but not the emulator or any system image. `.github/actions/android-emulator-install`
installs the emulator and the system image of the lane's API level (36, the app's compile and target SDK) with retries,
and installs platform-tools or the platform only if the image lacks them.

## Bumping a version

Change the value in the file above, then run the Android build and the e2e lanes on a branch: the job summary shows what
came from the image and what was downloaded.

## On your machine

`npm run check:toolchain` (also run, warn only, by `npm install`) says what CI uses and compares it with this machine:
a version older than CI's or a missing tool is reported with how to fix it, a newer one is fine. CI is the gate, so a
newer version here can still fail there, and Java above the newest the app has been built with (`JAVA_NEWEST_TESTED`,
21) is a warning: JDK 24 and newer fail the Android build's native configure step unless
`JAVA_TOOL_OPTIONS=--enable-native-access=ALL-UNNAMED` is set. `scripts/check_toolchain.sh --strict` exits 1 on a warning.

To fix an older or missing Android SDK part: Android Studio > Settings > Languages & Frameworks > Android SDK (SDK Tools >
Show Package Details for build-tools and the NDK, SDK Platforms for the platform), or the command-line tools'
`sdkmanager "build-tools;36.1.0"`. A Gradle build also installs a missing NDK or build-tools itself when the SDK licenses are
accepted.
