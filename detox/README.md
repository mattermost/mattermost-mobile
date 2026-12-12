# How to Run Detox Tests

This guide will help you set up and run Detox tests for your project.

## Install Dependencies

First, navigate to the root directory of your project and install the necessary dependencies by running:

```sh
npm install
```

navigate to the `detox` folder and run `npm install`

## Configure your server details
`detox/e2e/support/test_config.ts` defaults to one local server on port `8065`.
For iOS, both the test runner and simulator use `http://localhost:8065`. For
Android, the test runner uses `http://localhost:8065` while the emulator uses
`http://10.0.2.2:8065`.

If you use a remote server, set the logical site variable to a URL reachable
from both the host test runner and the device:
```sh
  export SITE_1_URL="https://your-server.example.com"
  export ADMIN_USERNAME="your-username"
  export ADMIN_PASSWORD="your-password"
  export ADMIN_EMAIL="your-email"
```

You can instead create a `detox/.env` file:
```sh
  # detox/.env
  SITE_1_URL=https://your-server.example.com
  ADMIN_USERNAME=your-username
  ADMIN_PASSWORD=your-password
  ADMIN_EMAIL=your-email@example.com
```

**Note**: no need to provide all variables, only the ones that differ.

`SITE_2_URL` and `SITE_3_URL` are only needed for tests that add distinct
Mattermost servers, such as `server_login/server_list.e2e.ts`. If they are
unset, their URL helpers alias site 1 and tests that require distinct servers
are skipped. The five-server `ANDROID_SITE_*` and `IOS_SITE_*` topology is
assigned by CI and is not required for ordinary local runs.

## Android

### Build Detox Android App

To build the Detox Android app, navigate to the `detox` folder and run:

```sh
npm run e2e:android-build
```

The debug apk will be built and available at `android/app/build/outputs/apk/debug/app-debug.apk`

### Run Detox Android Tests

#### Create emulator

```sh
./create_android_emulator.sh SDK_VERSION AVD_NAME

# example ./create_android_emulator.sh 34 pixel_5a_avd
# example ./create_android_emulator.sh 34 pixel_5a_avd --headless
# If we want to see the emulator logs. Run it in debug mode example ./create_android_emulator.sh 34 pixel_5a_avd --debug
```

To execute the Detox tests on Android, navigate to the `detox` folder and run:

```sh
npm run e2e:android-test

# To run a particular tests

npm run e2e:android-test <path to test file>
```

Local runs now default to a lower-memory setup so they coexist better with other tools:
- Detox uses `1` worker unless you set `DETOX_MAX_WORKERS`.
- Detox caps Node heap at `4096MB` unless you already set `NODE_OPTIONS`.
- Android Detox builds cap Gradle heap at `3072MB` and use at most `2` Gradle workers unless you override `MM_GRADLE_XMX_MB` or `MM_GRADLE_WORKERS_MAX`.
- Android emulator RAM defaults to `3072MB` when created or refreshed; override with `MM_ANDROID_EMULATOR_RAM_MB`.

## iOS

### Build iOS Simulator

To build the iOS simulator for Detox, from the project folder run:

```sh
npm run e2e:ios-build
```

This will build the Simulator .zip file at the root folder.

Create a folder named `mobile-artifacts` at the project root. Move the zip file under `mobile-artifacts` and unzip it there.

```sh
# From project root
mkdir mobile-artifacts
```

### Configure your local
`detox/.detoxrc.json` names the simulators under test, and it is the one place the iOS version is set:

```json
"ios.simulator": {"type": "ios.simulator", "device": {"type": "iPhone 18 Pro", "os": "iOS 27.2"}},
"ios.ipad":      {"type": "ios.simulator", "device": {"type": "iPad Pro 13-inch (M5)", "os": "iOS 27.2"}}
```

To run on another simulator locally, change `type` and `os` to a device and runtime from `xcrun simctl list devices`.
CI reads the same values: the v2 iOS templates (their `prepare` job, from the commit under test), `ios_sim_prep.sh`, `select_xcode.sh` (which picks the Xcode
that ships the runtime) and the Maestro scripts. So **to bump the iOS version, edit the two `os` values** (and the
device names if the new runtime drops them); nothing else changes, and the dispatch action's bundle holds no iOS
version. Each lane's template reads the file from the commit under test and reports the device it used. The
v2 iOS templates take an `ios_runner` input (`xcode-27`, `macos-26` or `macos-15`) for a runner whose image ships the
runtime under test.

### Prepare the simulator

Detox and Maestro CI prepare their simulator with `scripts/ios_sim_prep.sh`. Run the script locally to get that starting state, so a system alert covering the app shows up
before CI:

```sh
# Needs the app in ../mobile-artifacts/*.app, and applesimutils on PATH
# (brew tap wix/brew && brew install applesimutils).
npm run e2e:ios-sim-prep   # the device and OS default to ios.simulator in .detoxrc.json; set DEVICE_NAME and DEVICE_OS_VERSION to override
```

It owns the state of the simulator itself: it finds (or creates) the device, restricts Password AutoFill while the
device is shut down (otherwise the AutoFill keyboard bar covers the app), boots it, dismisses the keyboard
onboarding, seeds Passwords defaults, installs the app and grants it the notification permission. It fails if the AutoFill restriction did not hold or the notification grant
failed. The "Save Password?" sheet is a separate prompt; the login flow dismisses it when the defaults do not.
The script prints `SIMULATOR_ID` and, outside GitHub Actions, does not export it. Pass that value and the same OS
version into config generation, or Detox picks a device by name and can land on a different runtime:

```sh
export DEVICE_OS_VERSION="iOS 27.2"
export SIMULATOR_ID=<udid printed by ios_sim_prep>
npm run detox:config-gen
```

Detox grants the notification permission again at every launch. The script reuses a matching simulator you already
have, so it shuts that one down and reboots it.

### Run iOS Tests

To execute the Detox tests on iOS, navigate to the `detox` folder and run:

```sh
npm run e2e:ios-test

# To run a particular tests

npm run e2e:android-test path to test file.
```

### Disabling Password Autofill

from iOS v26 password autofill can interfere with login tests by automatically filling credentials. To disable this feature on your simulator:

```sh
# Interactive mode - select simulator from list
npm run e2e:ios-disable-autofill

# Or specify simulator ID directly
npm run e2e:ios-disable-autofill -- --simulator-id SIMULATOR_UDID
```

**When to use this:**
- if using iOS 26 or later
- Before running iOS E2E tests if you notice password fields being auto-filled
- When login tests fail unexpectedly due to autofill interference
- After creating a new iOS simulator for testing

**Note:** CI environments automatically disable this setting, so this is only needed for local development.

**Finding your simulator ID:**
```sh
xcrun simctl list devices | grep Booted
```

#### TIP : For iOS, you can download the simulator from `~Mobile: Test build` or `~Release: Mobile Apps` channel in the community.

### Results

The Local Runs generate artifacts under `detox/artifacts/ios-debug-**` or `detox/artifacts/android-debug-**`.
You can see the html report, failure screenshot under that folder.

## Webhook sidecar (mm_blocks / interactive dialog specs)

The `mm_blocks_*` and interactive-dialog specs register integrations that the
Mattermost server calls back into. `detox/webhook_server.js` serves those
callbacks on `:3000`, and the server must be able to reach it:

- **Local server** (`SITE_1_URL=http://localhost:8065`): no tunnel needed, the
  server reaches `127.0.0.1:3000` directly.

  ```sh
  cd detox && npm run start:webhook
  ```

- **Remote/cloud test server**: the server cannot reach your machine, so the
  sidecar needs a public HTTPS origin. `detox/scripts/start_webhook_sidecar.sh`
  starts `webhook_server.js` and resolves that origin, in priority order:

  | Env | Behaviour |
  |-----|-----------|
  | `WEBHOOK_PUBLIC_BASE_URL` | Use an already-routable HTTPS origin as-is (named tunnel, ngrok, reverse proxy). Preferred. |
  | `WEBHOOK_PUBLIC_BASE_URL` + `CLOUDFLARED_TUNNEL_TOKEN` | Run a named Cloudflare tunnel for that hostname. The token is passed via `TUNNEL_TOKEN` because argv is world-readable. |
  | neither | Fall back to a `trycloudflare.com` quick tunnel. Time-boxed and DNS-flaky, so treat it as a last resort. |

- **e2e-test-stack server**: no tunnel. A batch created with `services: webhook`
  runs the stack's own sidecar inside each server, which the server calls at
  `http://webhook:3000`. Set `WEBHOOK_BASE_URL=http://webhook:3000` and
  `WEBHOOK_SIDECAR=e2e-test-stack`: the runner cannot reach that address, so
  the specs skip their check from the runner, and the stack reports the server
  ready only once the sidecar is configured. Its replies say `Playwright
  mm_blocks …` where this repository's sidecar says `Detox mm_blocks …`; the
  specs accept either. The E2E workflows do this for e2e-test-stack lanes.

  ```sh
  cd detox
  SITE_1_URL="https://your-test-server" \
  WEBHOOK_PUBLIC_BASE_URL="https://your-tunnel-hostname" \
  bash scripts/start_webhook_sidecar.sh
  ```

  Pin a different `cloudflared` with `CLOUDFLARED_VERSION`; the script defaults to
  a known-good release rather than `latest`.

The script always exits 0 — it exports `WEBHOOK_SIDECAR_READY` and
`WEBHOOK_CALLBACKS_REACHABLE` instead of failing, and specs that need a webhook
fail fast on their own health check. A quick tunnel passes outbound health checks
but does not reliably deliver server-to-sidecar callbacks, so it reports
`WEBHOOK_CALLBACKS_REACHABLE=false`.

### iOS compatibility runs

`E2E iOS Compatibility` (`.github/workflows/e2e-test-ios-compat.yml`) runs a subset of the Detox iPhone specs on older iOS
versions and devices than the E2E lanes. The app is built once, as the lanes build it; each target only changes the
simulator and the runner image that ships its runtime. It runs weekly (Monday 05:00 UTC) and by hand from `main` or a
release branch (`gh workflow run e2e-test-ios-compat.yml --ref main -f targets=ios18`). Its targets are in
`detox/ios-compat.json`: an `id`, the `runner` (`macos-15` has iOS 18 and 26.0–26.2, `macos-26` has 26.x, `xcode-27` has
27.x only), the `device` and the `os`. Add or drop a version by editing that file. Each target runs `spec_count` specs,
picked from the ISO week number, and reports on `e2e-test/ios-compat-<id>` (failures) and `e2e-test/ios-compat`.
