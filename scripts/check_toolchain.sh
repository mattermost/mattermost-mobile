#!/usr/bin/env bash
#
# Compares this machine's toolchain with what CI uses and says what CI uses. It only warns: CI is the gate, so a newer
# version here is fine (and can still fail there), and an older or missing one is reported with how to fix it.
#
#   scripts/check_toolchain.sh            warn only, exit 0
#   scripts/check_toolchain.sh --strict   exit 1 when something is older than CI's or missing
#
# CI's versions come from the files CI reads: .nvmrc, .ruby-version, android/gradle/wrapper/gradle-wrapper.properties and
# .github/actions/prepare-android-build/toolchain-expectations.conf (Java, NDK, build-tools, platform) and, on macOS,
# .github/actions/prepare-ios-build/ios-toolchain-expectations.conf (Xcode, iOS SDK). CHECK_IOS=1 or 0 forces the iOS part on
# or off; by default it runs on macOS only.

set -uo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
conf="${root}/.github/actions/prepare-android-build/toolchain-expectations.conf"
ios_conf="${root}/.github/actions/prepare-ios-build/ios-toolchain-expectations.conf"
check_ios="${CHECK_IOS:-auto}"
if [[ "${check_ios}" == "auto" ]]; then
    [[ "${OSTYPE:-}" == darwin* ]] && check_ios=1 || check_ios=0
fi
strict=false
[[ "${1:-}" == "--strict" ]] && strict=true

warnings=0
lines=()

conf_value() {
    sed -n "s/^$1=//p" "${conf}" 2> /dev/null | head -n 1
}

ios_conf_value() {
    sed -n "s/^$1=//p" "${ios_conf}" 2> /dev/null | head -n 1
}

# $1 and $2 are "major[.minor]" versions: succeeds when $1 is at least $2.
at_least() {
    local have_major have_minor want_major want_minor
    have_major="${1%%.*}"
    have_minor="${1#*.}"
    [[ "${1}" == *.* ]] || have_minor=0
    want_major="${2%%.*}"
    want_minor="${2#*.}"
    [[ "${2}" == *.* ]] || want_minor=0
    have_minor="${have_minor%%.*}"
    want_minor="${want_minor%%.*}"
    ((have_major > want_major)) || { ((have_major == want_major)) && ((have_minor >= want_minor)); }
}

# name, found version ("" when missing), wanted version, how CI gets it, how to fix it
report() {
    local name="$1" found="$2" wanted="$3" ci="$4" fix="$5"

    if [[ -z "${found}" ]]; then
        lines+=("  ! ${name}: not found (CI: ${ci}). ${fix}")
        warnings=$((warnings + 1))
    elif at_least "${found}" "${wanted}"; then
        if [[ "${found%%.*}" == "${wanted%%.*}" ]]; then
            lines+=("  ✓ ${name}: ${found} (CI: ${ci})")
        else
            lines+=("  ✓ ${name}: ${found}, newer than CI's ${ci}; it can pass here and still fail there")
        fi
    else
        lines+=("  ! ${name}: ${found} is older than CI's ${ci}. ${fix}")
        warnings=$((warnings + 1))
    fi
}

node_expected="$(sed -nE 's/^[[:space:]]*v?([0-9]+).*/\1/p' "${root}/.nvmrc" 2> /dev/null | head -n 1)"
ruby_expected="$(sed -nE 's/^[[:space:]]*(ruby-)?v?([0-9]+\.[0-9]+).*/\2/p' "${root}/.ruby-version" 2> /dev/null | head -n 1)"
gradle_expected="$(sed -nE 's#^distributionUrl=.*/gradle-([0-9.]+)-(bin|all)\.zip$#\1#p' "${root}/android/gradle/wrapper/gradle-wrapper.properties" 2> /dev/null | head -n 1)"
java_expected="$(conf_value JAVA_MAJOR)"
java_newest_tested="$(conf_value JAVA_NEWEST_TESTED)"
ndk_expected="$(conf_value NDK_MAJOR)"
build_tools_expected="$(conf_value BUILD_TOOLS_VERSION)"
platform_expected="$(conf_value PLATFORM_API)"

node_found=""
if command -v node > /dev/null 2>&1; then
    node_found="$(node --version 2> /dev/null | sed -nE 's/^v([0-9]+\.[0-9]+).*/\1/p')"
fi

# The JDK the Gradle wrapper runs: JAVA_HOME's when set, else the one on PATH.
java_found=""
java_cmd="java"
[[ -n "${JAVA_HOME:-}" ]] && java_cmd="${JAVA_HOME}/bin/java"
if command -v "${java_cmd}" > /dev/null 2>&1; then
    java_found="$("${java_cmd}" -version 2>&1 | sed -nE 's/.*version "([0-9]+)(\.[0-9]+)?.*/\1\2/p' | head -n 1)"
    [[ "${java_found}" == 1.* ]] && java_found="${java_found#1.}"
fi

ruby_found=""
if command -v ruby > /dev/null 2>&1; then
    ruby_found="$(ruby --version 2> /dev/null | sed -nE 's/^ruby ([0-9]+\.[0-9]+).*/\1/p')"
fi

sdk="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-}}"
if [[ -z "${sdk}" ]]; then
    for candidate in "${HOME}/Library/Android/sdk" "${HOME}/Android/Sdk"; do
        [[ -d "${candidate}" ]] && sdk="${candidate}" && break
    done
fi

# The highest "major.minor" among the directories of $1 that are at least $2, else the highest there is.
highest() {
    local dir="$1" best="" name
    [[ -d "${dir}" ]] || return 0
    for entry in "${dir}"/*/; do
        [[ -d "${entry}" ]] || continue
        name="$(basename "${entry}")"
        [[ "${name}" =~ ^[0-9]+(\.[0-9]+)* ]] || continue
        if [[ -z "${best}" ]] || at_least "${name}" "${best}"; then
            best="${name}"
        fi
    done
    printf '%s' "${best}"
}

header="CI uses: Java ${java_expected:-?} · Node ${node_expected:-?} · Ruby ${ruby_expected:-?} · Gradle ${gradle_expected:-?} (wrapper) · NDK ${ndk_expected:-?}.x · build-tools ${build_tools_expected:-?} · android-${platform_expected:-?}"

[[ -n "${node_expected}" ]] && report "Node" "${node_found}" "${node_expected}" "${node_expected} from .nvmrc" "Run: nvm install (or use the version in .nvmrc)."
# Java: older than CI's is a warning; newer is fine up to the newest the app has been built with. Above that it warns: JDK 24
# and newer fail the Android Gradle Plugin's native configure step (its prefab tool treats the JDK's native-access warning as
# an error), which JAVA_TOOL_OPTIONS=--enable-native-access=ALL-UNNAMED avoids.
# An --enable-native-access option counts only when its module list (comma separated) includes ALL-UNNAMED; for example
# --enable-native-access=java.base does not cover the class-path code Gradle runs.
# JAVA_TOOL_OPTIONS is split the way the JVM splits it: on whitespace outside quotes, and the quotes are removed, so
# --enable-native-access="ALL-UNNAMED" is the workaround and -Dnote='use --enable-native-access=ALL-UNNAMED' (one argument) is not.
native_access_all_unnamed='^--enable-native-access=([^[:space:]]*,)?ALL-UNNAMED(,[^[:space:]]*)?$'
has_native_access_all_unnamed() {
    local opts="$1" token="" in_token=0 quote="" char i
    for ((i = 0; i <= ${#opts}; i++)); do
        char="${opts:i:1}"
        if [[ -n "${quote}" ]]; then
            if [[ "${char}" == "${quote}" ]]; then quote=""; else token+="${char}"; fi
        elif [[ "${char}" == '"' || "${char}" == "'" ]]; then
            quote="${char}"
            in_token=1
        elif [[ -z "${char}" || "${char}" == [[:space:]] ]]; then
            if ((in_token)) && [[ "${token}" =~ ${native_access_all_unnamed} ]]; then return 0; fi
            token=""
            in_token=0
        else
            token+="${char}"
            in_token=1
        fi
    done
    return 1
}
if [[ -n "${java_expected}" ]]; then
    java_major="${java_found%%.*}"
    if [[ -n "${java_found}" && -n "${java_newest_tested}" ]] && ((java_major > java_newest_tested)); then
        if ((java_major >= 24)) && has_native_access_all_unnamed "${JAVA_TOOL_OPTIONS:-}"; then
            lines+=("  ✓ Java: ${java_found}, newer than CI's ${java_expected}; JAVA_TOOL_OPTIONS has --enable-native-access=ALL-UNNAMED, the workaround for the Android Gradle Plugin's native configure step")
        elif ((java_major >= 24)); then
            lines+=("  ! Java: ${java_found} fails the Android build's native configure step (configureCMakeDebug: \"A restricted method in java.lang.System has been called\"). Use JDK ${java_expected} (CI's), or for Java ${java_major} set: export JAVA_TOOL_OPTIONS=--enable-native-access=ALL-UNNAMED")
            warnings=$((warnings + 1))
        else
            lines+=("  ! Java: ${java_found} is newer than the newest the app has been built with (${java_newest_tested}) and has not been tried; CI uses ${java_expected}")
            warnings=$((warnings + 1))
        fi
    else
        report "Java" "${java_found}" "${java_expected}" "${java_expected}" "Install JDK ${java_expected} or newer and point JAVA_HOME (and Android Studio's Gradle JDK) at it."
    fi
fi
[[ -n "${ruby_expected}" ]] && report "Ruby" "${ruby_found}" "${ruby_expected}" "${ruby_expected} from .ruby-version" "Run: rbenv install $(tr -d '[:space:]' < "${root}/.ruby-version")."
[[ -n "${gradle_expected}" ]] && lines+=("  · Gradle: ${gradle_expected} through the wrapper, the same as CI")

if [[ -n "${sdk}" && -d "${sdk}" ]]; then
    ndk_found="$(highest "${sdk}/ndk")"
    [[ -n "${ndk_expected}" ]] && report "NDK" "${ndk_found}" "${ndk_expected}" "${ndk_expected}.x" "Install it: Android Studio > Settings > Languages & Frameworks > Android SDK > SDK Tools > Show Package Details > NDK (Side by side) $(conf_value NDK_FALLBACK); or the build installs it itself if the SDK licenses are accepted."
    tools_found="$(highest "${sdk}/build-tools")"
    [[ -n "${build_tools_expected}" ]] && report "Build-tools" "${tools_found}" "${build_tools_expected}" "${build_tools_expected}.x" "Install it: Android Studio > Settings > Languages & Frameworks > Android SDK > SDK Tools > Show Package Details > Android SDK Build-Tools $(conf_value BUILD_TOOLS_FALLBACK); with the command-line tools: sdkmanager \"build-tools;$(conf_value BUILD_TOOLS_FALLBACK)\"; or the build installs it itself if the SDK licenses are accepted."
    platform_found=""
    for entry in "${sdk}"/platforms/android-*; do
        [[ -d "${entry}" ]] || continue
        level="$(basename "${entry}")"
        level="${level#android-}"
        [[ "${level}" =~ ^[0-9]+(\.[0-9]+)?$ ]] || continue
        if [[ -z "${platform_found}" ]] || at_least "${level}" "${platform_found}"; then
            platform_found="${level}"
        fi
    done
    [[ -n "${platform_expected}" ]] && report "Platform" "${platform_found}" "${platform_expected}" "android-${platform_expected}" "Install it: Android Studio > Settings > Languages & Frameworks > Android SDK > SDK Platforms > Android ${platform_expected}; or with the command-line tools: sdkmanager \"platforms;android-${platform_expected}\"."
else
    lines+=("  · Android SDK: ANDROID_HOME is not set and no SDK was found, so the NDK, build-tools and platform were not checked")
fi

# iOS: the Xcode that CI selects has the expected major, and its iOS SDK the major of IOS_SDK_MAJOR. CI also uses the image's
# simulator runtime of the SDK's version; locally, Xcode > Settings > Components installs it.
if [[ "${check_ios}" == "1" && -f "${ios_conf}" ]]; then
    xcode_expected="$(ios_conf_value XCODE_MAJOR)"
    ios_sdk_expected="$(ios_conf_value IOS_SDK_MAJOR)"
    header="${header} · Xcode ${xcode_expected:-?}+ · iOS SDK ${ios_sdk_expected:-?}+"
    xcode_found=""
    ios_sdk_found=""
    if command -v xcodebuild > /dev/null 2>&1; then
        xcode_found="$(xcodebuild -version 2> /dev/null | sed -nE '1s/^Xcode ([0-9]+(\.[0-9]+)?).*/\1/p')"
        ios_sdk_found="$(xcrun --sdk iphonesimulator --show-sdk-version 2> /dev/null | sed -nE 's/^([0-9]+(\.[0-9]+)?).*/\1/p')"
    fi
    [[ -n "${xcode_expected}" ]] && report "Xcode" "${xcode_found}" "${xcode_expected}" "${xcode_expected}+" "Install Xcode ${xcode_expected} or newer and select it: sudo xcode-select -s /Applications/Xcode.app."
    if [[ -n "${ios_sdk_expected}" && -n "${xcode_found}" ]]; then
        report "iOS SDK" "${ios_sdk_found}" "${ios_sdk_expected}" "${ios_sdk_expected}+" "Select an Xcode that ships the iOS ${ios_sdk_expected} SDK: sudo xcode-select -s /Applications/Xcode.app."
        if ! command -v xcrun > /dev/null 2>&1 || ! ios_runtimes="$(xcrun simctl list runtimes 2> /dev/null)"; then
            lines+=("  ! iOS Simulator runtime: could not list the installed runtimes (xcrun simctl list runtimes failed), so iOS ${ios_sdk_found:-?} was not checked")
            warnings=$((warnings + 1))
        elif [[ -n "${ios_sdk_found}" ]] && ! grep -qE "iOS ${ios_sdk_found//./\\.}( |$)" <<< "${ios_runtimes}"; then
            lines+=("  ! iOS Simulator runtime: iOS ${ios_sdk_found} is not installed (CI uses the image's). Install it: Xcode > Settings > Components, or: xcodebuild -downloadPlatform iOS")
            warnings=$((warnings + 1))
        fi
    fi
fi

if [[ "${check_ios}" != "1" && -f "${ios_conf}" ]]; then
    lines+=("  · iOS: Xcode, the iOS SDK and the Simulator runtime were not checked, because that needs macOS")
fi

echo "Toolchain check. ${header}"
printf '%s\n' "${lines[@]}"
if ((warnings > 0)); then
    echo "CI is the gate: the lines marked ! may behave differently from CI on this machine."
fi

if [[ "${strict}" == "true" && "${warnings}" -gt 0 ]]; then
    exit 1
fi
exit 0
