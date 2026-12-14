#!/bin/bash
# Prepare an iOS simulator for Detox and Maestro: everything that is state of the simulator itself.
#
# What it guarantees when it exits 0:
#   1. The device exists (named device on the requested runtime, created when missing) and is booted.
#   2. Password AutoFill is restricted in the simulator's settings, and stayed restricted after the boot. That turns
#      off the AutoFill keyboard bar, which otherwise covers the app and makes taps fail with "View is not hittable".
#      The separate "Save Password?" sheet is only seeded best-effort (Passwords.app defaults); the login flow
#      dismisses it when it still appears.
#   3. Keyboard onboarding ("Slide to Type") is dismissed, and system tips (such as Safari's "View Bookmarks, Share
#      Menu, and Open Tabs" bubble over the page of an SSO login) are turned off.
#   4. The app in mobile-artifacts/ (or APP_PATH) is installed.
#   5. The notification permission is granted, via applesimutils (simctl privacy has no notifications service).
#      The script exits if that grant fails. Detox also passes it at every launch; Maestro does not.
#   6. The app has been launched once, so the first launch Detox makes is not the slow one (IOS_SIM_PREWARM=0 skips).
#
# Not done here, because Detox does it: config generation and launching the app.
#
# Usage:  DEVICE_OS_VERSION="iOS 26.5" bash scripts/ios_sim_prep.sh        (npm run e2e:ios-sim-prep)
# Env:    DEVICE_OS_VERSION   required, e.g. "iOS 26.5"
#         DEVICE_NAME         default "iPhone 17 Pro"
#         applesimutils       required (brew tap wix/brew && brew install applesimutils)
#         APP_PATH            default: the first .app in ../mobile-artifacts
#         IOS_SIM_PREWARM     default 1; IOS_SIM_PREWARM_SECS default 15
# Output: the last line is SIMULATOR_ID=<udid>, also appended to $GITHUB_ENV when set.

set -euo pipefail

readonly BUNDLE_ID="com.mattermost.rnbeta"
readonly DEVICE_NAME="${DEVICE_NAME:-iPhone 17 Pro}"
readonly DEVICE_OS_VERSION="${DEVICE_OS_VERSION:?DEVICE_OS_VERSION is required, e.g. \"iOS 26.5\"}"
readonly PREWARM="${IOS_SIM_PREWARM:-1}"
readonly PREWARM_SECS="${IOS_SIM_PREWARM_SECS:-15}"
readonly PREWARM_LAUNCH_TIMEOUT_SECS="${IOS_SIM_PREWARM_LAUNCH_TIMEOUT_SECS:-120}"
REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
readonly REPO_ROOT

# "iOS 26.5" -> com.apple.CoreSimulator.SimRuntime.iOS-26-5
OS_VERSION_DASHED="${DEVICE_OS_VERSION// /-}"
readonly RUNTIME_ID="com.apple.CoreSimulator.SimRuntime.${OS_VERSION_DASHED//./-}"

log() {
    echo "[ios-sim-prep $(date +%H:%M:%S)] $*"
}

die() {
    log "ERROR: $*"
    exit 1
}

# Print "<udid> <state>" of the first available device with this name on this runtime. Read from the JSON listing: the
# plain listing's line format (a trailing space after the state on Xcode 27) is not something to parse.
find_device() {
    xcrun simctl list devices -j | SIM_NAME="$DEVICE_NAME" SIM_RUNTIME="$RUNTIME_ID" node -e '
        let raw = "";
        process.stdin.on("data", (chunk) => { raw += chunk; });
        process.stdin.on("end", () => {
            const devices = JSON.parse(raw).devices[process.env.SIM_RUNTIME] || [];
            const match = devices.find((d) => d.name === process.env.SIM_NAME && d.isAvailable);
            if (match) {
                console.log(match.udid + " " + match.state);
            }
        });
    '
}

sim_state() {
    xcrun simctl list devices -j | SIM_UDID="$SIMULATOR_ID" node -e '
        let raw = "";
        process.stdin.on("data", (chunk) => { raw += chunk; });
        process.stdin.on("end", () => {
            const all = Object.values(JSON.parse(raw).devices).flat();
            const match = all.find((d) => d.udid === process.env.SIM_UDID);
            console.log(match ? match.state : "Unknown");
        });
    '
}

resolve_device() {
    local found
    found=$(find_device)
    if [ -n "$found" ]; then
        SIMULATOR_ID="${found%% *}"
        log "Found $DEVICE_NAME ($DEVICE_OS_VERSION): $SIMULATOR_ID, state ${found##* }"
        return 0
    fi

    local device_type
    device_type=$(xcrun simctl list devicetypes | grep "${DEVICE_NAME} (" | head -1 | awk -F'[()]' '{print $(NF-1)}')
    [ -n "$device_type" ] || die "no device type named \"$DEVICE_NAME\""
    xcrun simctl list runtimes | grep -q "$RUNTIME_ID" || die "runtime $RUNTIME_ID is not installed"
    # Same name find_device looks up, so the next run reuses this simulator instead of creating another.
    SIMULATOR_ID=$(xcrun simctl create "$DEVICE_NAME" "$device_type" "$RUNTIME_ID")
    log "Created $DEVICE_NAME ($DEVICE_OS_VERSION): $SIMULATOR_ID"
}

boot() {
    log "Booting..."
    xcrun simctl bootstatus "$SIMULATOR_ID" -b > /dev/null
}

shutdown() {
    if [ "$(sim_state)" != "Shutdown" ]; then
        log "Shutting down..."
        xcrun simctl shutdown "$SIMULATOR_ID"
    fi
}

# --- AutoFill restriction ------------------------------------------------------------------------------------------
# Only edit the file while the simulator is shut down: iOS rewrites it from its own state while it runs.

autofill_restricted() {
    [ -f "$SETTINGS_PLIST" ] &&
        [ "$(plutil -extract restrictedBool.allowPasswordAutoFill.value raw "$SETTINGS_PLIST" 2> /dev/null)" = "false" ]
}

set_restriction() {
    local plist="$1"
    local key="$2"
    local path="restrictedBool.${key}.value"
    plutil -extract "restrictedBool" xml1 -o /dev/null "$plist" 2> /dev/null ||
        plutil -insert restrictedBool -dictionary "$plist"
    plutil -extract "restrictedBool.${key}" xml1 -o /dev/null "$plist" 2> /dev/null ||
        plutil -insert "restrictedBool.${key}" -dictionary "$plist"
    plutil -replace "$path" -bool NO "$plist" 2> /dev/null || plutil -insert "$path" -bool NO "$plist"
}

restrict_autofill() {
    # A simulator that never booted has no settings directory yet: one boot creates it.
    if [ ! -d "$SETTINGS_DIR" ]; then
        log "First boot of this simulator, to create its settings directory"
        boot
    fi
    shutdown
    log "Restricting Password AutoFill (simulator is shut down)"
    mkdir -p "$SETTINGS_DIR"
    [ -f "$SETTINGS_PLIST" ] || plutil -create xml1 "$SETTINGS_PLIST"
    set_restriction "$SETTINGS_PLIST" allowPasswordAutoFill
    set_restriction "$SETTINGS_PLIST" allowCloudKeychainSync
    autofill_restricted || die "could not write the AutoFill restriction to $SETTINGS_PLIST"
    # iOS reads EffectiveUserSettings at runtime when that file already exists. Mirror while shut down;
    # a missing file is filled from UserSettings on boot. A mirror failure is not fatal: UserSettings is the gate.
    if [ -f "$EFFECTIVE_PLIST" ]; then
        set_restriction "$EFFECTIVE_PLIST" allowPasswordAutoFill || log "Warning: could not mirror allowPasswordAutoFill"
        set_restriction "$EFFECTIVE_PLIST" allowCloudKeychainSync || log "Warning: could not mirror allowCloudKeychainSync"
    fi
    boot
}

verify_autofill() {
    autofill_restricted || die "allowPasswordAutoFill is not false $1; the AutoFill bar would cover the app"
    log "AutoFill restriction in effect $1"
}

# --- Rest of the simulator state -----------------------------------------------------------------------------------

dismiss_keyboard_onboarding() {
    xcrun simctl spawn "$SIMULATOR_ID" defaults write -g DidShowContinuousPathIntroduction -bool YES
    xcrun simctl spawn "$SIMULATOR_ID" defaults write com.apple.Preferences DidShowContinuousPathIntroduction -bool YES
}

# Best-effort. The "Save Password?" sheet is shown by SharedWebCredentialViewService, not by the AutoFill
# keyboard bar the plist restriction turns off. Unknown keys are ignored, and the login flow still dismisses the sheet.
seed_password_defaults() {
    log "Seeding Passwords defaults (best-effort)"
    xcrun simctl spawn "$SIMULATOR_ID" defaults write com.apple.Passwords AutoFill -bool NO 2> /dev/null || true
    xcrun simctl spawn "$SIMULATOR_ID" defaults write com.apple.Passwords AutoSave -bool NO 2> /dev/null || true
    xcrun simctl spawn "$SIMULATOR_ID" defaults write com.apple.Passwords credentialSaveNotificationsEnabled -bool NO 2> /dev/null || true
    xcrun simctl spawn "$SIMULATOR_ID" defaults write com.apple.springboard AutoFillPasswords -bool NO 2> /dev/null || true
}

# iOS 26 shows TipKit tips on first use, and Safari's tip bubble covers the identity provider's page when an SSO login
# opens it in the system browser. HideAllTips in the global domain turns every TipKit tip off, in every app.
hide_system_tips() {
    xcrun simctl spawn "$SIMULATOR_ID" defaults write -g com.apple.TipKit.HideAllTips -bool YES
}

install_app() {
    local app="${APP_PATH:-}"
    [ -n "$app" ] || app=$(find "$REPO_ROOT/mobile-artifacts" -maxdepth 1 -name '*.app' -print -quit 2> /dev/null)
    [ -n "$app" ] && [ -d "$app" ] || die "no .app to install: put it in mobile-artifacts/ or set APP_PATH"
    log "Installing $app"
    xcrun simctl install "$SIMULATOR_ID" "$app"
}

# Needs the app installed. simctl privacy does not list a notifications service, so the grant goes through
# applesimutils, which is what Detox uses at launch. A missing tool or a failed grant is a failed prep:
# Maestro never grants this itself, and the system alert would cover the app.
grant_notification_permission() {
    command -v applesimutils > /dev/null || die "applesimutils is not installed (brew tap wix/brew && brew install applesimutils)"
    log "Granting the notification permission"
    if run_bounded 60 applesimutils --byId "$SIMULATOR_ID" --bundle "$BUNDLE_ID" --setPermissions notifications=YES; then
        return 0
    fi
    die "notification grant failed or did not return within 60s"
}

# Run a command for at most $1 seconds. Returns 124 when it had to be killed. macOS has no timeout(1), and simctl launch
# and terminate can hang on a slow iOS 26.x runner, which would hold the job until its own timeout.
run_bounded() {
    local seconds="$1"
    shift
    local pid ticks=0
    "$@" &
    pid=$!
    while kill -0 "$pid" 2> /dev/null; do
        if [ "$ticks" -ge $((seconds * 2)) ]; then
            # Children first. Killing only the parent leaves a simctl child holding stdout.
            pkill -9 -P "$pid" 2> /dev/null || true
            kill -9 "$pid" 2> /dev/null || true
            wait "$pid" 2> /dev/null || true
            return 124
        fi
        sleep 0.5
        ticks=$((ticks + 1))
    done
    wait "$pid"
}

# Kill the app through the simulator's launchd, which works when simctl terminate does not.
# Best-effort and bounded: pre-warm is optional, so a hung simctl must not hold the prep.
# The launchctl list is written to a file. Reading it through a pipe would wait until every
# child closed stdout, which is the hang this is trying to escape.
kill_app_via_launchd() {
    local list_file pid
    list_file=$(mktemp)
    if ! run_bounded 15 xcrun simctl spawn "$SIMULATOR_ID" launchctl list > "$list_file" 2> /dev/null; then
        log "Warning: launchctl list did not return; leaving the pre-warmed app"
        rm -f "$list_file"
        return 0
    fi
    pid=$(grep "$BUNDLE_ID" "$list_file" | awk '{print $1}' | grep -E '^[0-9]+$' || true)
    rm -f "$list_file"
    if [ -n "$pid" ]; then
        run_bounded 15 xcrun simctl spawn "$SIMULATOR_ID" kill -9 "$pid" > /dev/null 2>&1 || log "Warning: could not kill the pre-warmed app"
    fi
}

# An optimization, so a launch that fails or hangs is logged and does not fail the prep.
prewarm_app() {
    log "Launching the app once (${PREWARM_SECS}s) so Detox's first launch is not the slow one"
    if run_bounded "$PREWARM_LAUNCH_TIMEOUT_SECS" xcrun simctl launch "$SIMULATOR_ID" "$BUNDLE_ID" > /dev/null; then
        sleep "$PREWARM_SECS"
    else
        log "Warning: the pre-warm launch failed or did not return within ${PREWARM_LAUNCH_TIMEOUT_SECS}s; continuing"
    fi
    run_bounded 30 xcrun simctl terminate "$SIMULATOR_ID" "$BUNDLE_ID" > /dev/null 2>&1 || kill_app_via_launchd
}

# --- Main ----------------------------------------------------------------------------------------------------------

resolve_device

SETTINGS_DIR="$HOME/Library/Developer/CoreSimulator/Devices/$SIMULATOR_ID/data/Containers/Shared/SystemGroup/systemgroup.com.apple.configurationprofiles/Library/ConfigurationProfiles"
SETTINGS_PLIST="$SETTINGS_DIR/UserSettings.plist"
EFFECTIVE_PLIST="$SETTINGS_DIR/EffectiveUserSettings.plist"

if [ "$(sim_state)" = "Booted" ] && autofill_restricted; then
    log "Already booted with the AutoFill restriction in effect"
else
    restrict_autofill
fi

# iOS rewrites the settings file on its own schedule around a boot, so check it once the boot has had time to finish.
sleep 5
verify_autofill "after boot"

dismiss_keyboard_onboarding
hide_system_tips
seed_password_defaults
install_app
grant_notification_permission
if [ "$PREWARM" = "1" ]; then
    prewarm_app
fi
# Maestro and Detox drive the booted device through Simulator.app. Headless simctl boot is not enough for that.
open -a Simulator --args -CurrentDeviceUDID "$SIMULATOR_ID" || log "Warning: Simulator.app did not open"
verify_autofill "after install and pre-warm"

# Host tuning, CI only: keep Spotlight from indexing the simulator's files. -n: never prompt for a password.
if [ -n "${CI:-}" ]; then
    sudo -n mdutil -a -i off > /dev/null 2>&1 || true
fi

if [ -n "${GITHUB_ENV:-}" ]; then
    echo "SIMULATOR_ID=$SIMULATOR_ID" >> "$GITHUB_ENV"
fi
echo "SIMULATOR_ID=$SIMULATOR_ID"
