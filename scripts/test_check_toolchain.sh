#!/usr/bin/env bash
#
# Tests for check_toolchain.sh against a fake repository, fake tool versions and a fake Android SDK.
# Run: scripts/test_check_toolchain.sh

set -uo pipefail

script_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
work="$(mktemp -d)"
trap 'rm -rf "${work}"' EXIT

failures=0
checks=0

check() {
    # description, expected, actual
    checks=$((checks + 1))
    if [[ "$2" == "$3" ]]; then
        echo "ok   $1"
    else
        echo "FAIL $1: expected '$2', got '$3'"
        failures=$((failures + 1))
    fi
}

# A repository with CI's expectations: Node 24, Java 17, Ruby 3.4, NDK 27.x, build-tools 36.1, android-36.
new_case() {
    case_dir="$(mktemp -d "${work}/case.XXXXXX")"
    repo="${case_dir}/repo"
    mkdir -p "${repo}/scripts" "${repo}/android/gradle/wrapper" "${repo}/.github/actions/prepare-android-build" "${case_dir}/bin" "${case_dir}/home"
    cp "${script_dir}/check_toolchain.sh" "${repo}/scripts/check_toolchain.sh"
    echo "24.15.0" > "${repo}/.nvmrc"
    echo "3.4.9" > "${repo}/.ruby-version"
    echo 'distributionUrl=https\://services.gradle.org/distributions/gradle-9.0.0-all.zip' > "${repo}/android/gradle/wrapper/gradle-wrapper.properties"
    cat > "${repo}/.github/actions/prepare-android-build/toolchain-expectations.conf" <<'CONF'
JAVA_MAJOR=17
JAVA_NEWEST_TESTED=21
NDK_MAJOR=27
NDK_FALLBACK=27.3.13750724
BUILD_TOOLS_VERSION=36.1
BUILD_TOOLS_FALLBACK=36.1.0
PLATFORM_API=36
CONF
    sdk="${case_dir}/sdk"
    mkdir -p "${sdk}/ndk/27.3.13750724" "${sdk}/build-tools/36.1.0" "${sdk}/platforms/android-36"
    # Only these tools are on PATH, so a tool the case removes is really missing (the machine may have its own Ruby).
    for tool in sed head tr basename dirname cat; do
        ln -sf "$(command -v "${tool}")" "${case_dir}/bin/${tool}"
    done
    stub node "v24.24.0"
    stub ruby "ruby 3.4.13 (2026-11-19 revision 48857d6f2e) +PRISM [x86_64-linux]"
    stub_java "openjdk version \"17.0.21\" 2026-10-20"
}

stub() {
    printf '#!/bin/sh\necho "%s"\n' "$2" > "${case_dir}/bin/$1"
    chmod +x "${case_dir}/bin/$1"
}

# java -version prints to stderr.
stub_java() {
    printf '#!/bin/sh\necho '"'%s'"' >&2\n' "$1" > "${case_dir}/bin/java"
    chmod +x "${case_dir}/bin/java"
}

run() {
    # arguments of the script
    out="$(env -i PATH="${case_dir}/bin" HOME="${case_dir}/home" ANDROID_HOME="${sdk}" /bin/bash "${repo}/scripts/check_toolchain.sh" "$@" 2>&1)"
    status=$?
}

echo "== everything as CI has it"
new_case
run
check "exits 0" 0 "${status}"
check "no warnings" "0" "$(grep -c '^  !' <<< "${out}")"
check "says what CI uses" "1" "$(grep -c '^Toolchain check. CI uses: Java 17 · Node 24 · Ruby 3.4 · Gradle 9.0.0 (wrapper) · NDK 27.x · build-tools 36.1 · android-36' <<< "${out}")"
check "Node matches" "1" "$(grep -c '✓ Node: 24.24 (CI: 24 from .nvmrc)' <<< "${out}")"
check "NDK, build-tools and platform match" "3" "$(grep -cE '✓ (NDK|Build-tools|Platform)' <<< "${out}")"

echo "== newer than CI is fine, with a note"
new_case
stub_java 'openjdk version "21.0.10" 2026-01-20'
stub node "v26.15.1"
run
check "no warnings" "0" "$(grep -c '^  !' <<< "${out}")"
check "Java 21 is noted as newer" "1" "$(grep -c '✓ Java: 21.0, newer than CI' <<< "${out}")"
check "Node 26 is noted as newer" "1" "$(grep -c '✓ Node: 26.15, newer than CI' <<< "${out}")"

echo "== Java 24 and newer warns, and names the workaround"
new_case
stub_java 'openjdk version "25.0.5.1" 2026-11-17 LTS'
run
check "Java 25 is a warning" "1" "$(grep -c '^  ! Java: 25.0 fails the Android build' <<< "${out}")"
check "it names the JAVA_TOOL_OPTIONS workaround for Java 25" "1" "$(grep -c 'for Java 25 set: export JAVA_TOOL_OPTIONS=--enable-native-access=ALL-UNNAMED' <<< "${out}")"
check "and the JDK CI uses" "1" "$(grep -c 'Use JDK 17 (CI.s)' <<< "${out}")"
run --strict
check "--strict exits 1" 1 "${status}"
out="$(env -i PATH="${case_dir}/bin" HOME="${case_dir}/home" ANDROID_HOME="${sdk}" JAVA_TOOL_OPTIONS="-Dfoo --enable-native-access=ALL-UNNAMED" /bin/bash "${repo}/scripts/check_toolchain.sh" 2>&1)"
check "with the workaround set it is fine" "1 0" "$(grep -c '✓ Java: 25.0, newer than CI.s 17; JAVA_TOOL_OPTIONS has --enable-native-access=ALL-UNNAMED' <<< "${out}") $(grep -c '^  ! Java' <<< "${out}")"
for opts in "--enable-native-access=java.base" "--enable-native-access=java.base,java.logging"; do
    out="$(env -i PATH="${case_dir}/bin" HOME="${case_dir}/home" ANDROID_HOME="${sdk}" JAVA_TOOL_OPTIONS="${opts}" /bin/bash "${repo}/scripts/check_toolchain.sh" 2>&1)"
    check "${opts} is not the workaround, so it still warns" "1 0" "$(grep -c '^  ! Java: 25.0 fails the Android build' <<< "${out}") $(grep -c '✓ Java' <<< "${out}")"
done
out="$(env -i PATH="${case_dir}/bin" HOME="${case_dir}/home" ANDROID_HOME="${sdk}" JAVA_TOOL_OPTIONS="--enable-native-access=java.base,ALL-UNNAMED" /bin/bash "${repo}/scripts/check_toolchain.sh" 2>&1)"
check "ALL-UNNAMED inside a module list is the workaround" "1 0" "$(grep -c '✓ Java: 25.0' <<< "${out}") $(grep -c '^  ! Java' <<< "${out}")"
for opts in '--enable-native-access="ALL-UNNAMED"' "--enable-native-access='ALL-UNNAMED'" '"--enable-native-access=java.base,ALL-UNNAMED"'; do
    out="$(env -i PATH="${case_dir}/bin" HOME="${case_dir}/home" ANDROID_HOME="${sdk}" JAVA_TOOL_OPTIONS="${opts}" /bin/bash "${repo}/scripts/check_toolchain.sh" 2>&1)"
    check "${opts} is the workaround, the JVM removes the quotes" "1 0" "$(grep -c '✓ Java: 25.0' <<< "${out}") $(grep -c '^  ! Java' <<< "${out}")"
done
out="$(env -i PATH="${case_dir}/bin" HOME="${case_dir}/home" ANDROID_HOME="${sdk}" JAVA_TOOL_OPTIONS='--enable-native-access="java.base"' /bin/bash "${repo}/scripts/check_toolchain.sh" 2>&1)"
check "a quoted java.base alone is still not the workaround" "1 0" "$(grep -c '^  ! Java: 25.0 fails the Android build' <<< "${out}") $(grep -c '✓ Java' <<< "${out}")"
out="$(env -i PATH="${case_dir}/bin" HOME="${case_dir}/home" ANDROID_HOME="${sdk}" JAVA_TOOL_OPTIONS="-Dnote='use --enable-native-access=ALL-UNNAMED'" /bin/bash "${repo}/scripts/check_toolchain.sh" 2>&1)"
check "the option inside a quoted property value is one argument, not the workaround" "1 0" "$(grep -c '^  ! Java: 25.0 fails the Android build' <<< "${out}") $(grep -c '✓ Java' <<< "${out}")"
new_case
stub_java 'openjdk version "22.0.2" 2026-07-16'
run
check "Java 22 is newer than the newest tried, and is not a known failure" "1" "$(grep -c '^  ! Java: 22.0 is newer than the newest the app has been built with (21)' <<< "${out}")"

echo "== older than CI warns"
new_case
stub node "v22.23.5"
stub_java 'openjdk version "11.0.33" 2026-10-20'
mkdir -p "${sdk}/ndk/26.1.10909125"
rm -rf "${sdk}/ndk/27.3.13750724"
rm -rf "${sdk}/build-tools/36.1.0"
mkdir -p "${sdk}/build-tools/36.0.0"
run
check "still exits 0" 0 "${status}"
check "four warnings: Node, Java, NDK and build-tools" "4" "$(grep -c '^  !' <<< "${out}")"
check "Node names its fix" "1" "$(grep -c '! Node: 22.23 is older than CI.s 24 from .nvmrc. Run: nvm install' <<< "${out}")"
check "build-tools names the package to install" "1" "$(grep -c 'sdkmanager "build-tools;36.1.0"' <<< "${out}")"
check "says CI is the gate" "1" "$(grep -c '^CI is the gate' <<< "${out}")"
run --strict
check "--strict exits 1" 1 "${status}"

echo "== JAVA_HOME wins over the java on PATH, as for the Gradle wrapper"
new_case
mkdir -p "${case_dir}/jdk11/bin"
printf '#!/bin/sh\necho '"'"'openjdk version "11.0.33" 2026-10-20'"'"' >&2\n' > "${case_dir}/jdk11/bin/java"
chmod +x "${case_dir}/jdk11/bin/java"
out="$(env -i PATH="${case_dir}/bin" HOME="${case_dir}/home" ANDROID_HOME="${sdk}" JAVA_HOME="${case_dir}/jdk11" /bin/bash "${repo}/scripts/check_toolchain.sh" 2>&1)"
check "reports the JAVA_HOME JDK (11), though PATH has 17" "1" "$(grep -c '! Java: 11.0 is older than CI' <<< "${out}")"

echo "== missing tools"
new_case
rm "${case_dir}/bin/ruby"
run
check "Ruby not found" "1" "$(grep -c '! Ruby: not found' <<< "${out}")"
new_case
out="$(env -i PATH="${case_dir}/bin" HOME="${case_dir}/home" /bin/bash "${repo}/scripts/check_toolchain.sh" 2>&1)"
check "no Android SDK: says it did not check the SDK parts" "1" "$(grep -c 'Android SDK: ANDROID_HOME is not set' <<< "${out}")"
check "no Android SDK: no warning for it" "0" "$(grep -cE '! (NDK|Build-tools|Platform)' <<< "${out}")"

echo "== iOS: Xcode, SDK and runtime as CI has them"
new_ios_case() {
    new_case
    mkdir -p "${repo}/.github/actions/prepare-ios-build"
    printf 'XCODE_MAJOR=27\nIOS_SDK_MAJOR=27\n' > "${repo}/.github/actions/prepare-ios-build/ios-toolchain-expectations.conf"
    ln -sf "$(command -v grep)" "${case_dir}/bin/grep"
    printf '#!/bin/sh\necho "Xcode %s"\n' "$1" > "${case_dir}/bin/xcodebuild"
    printf '#!/bin/sh\ncase "$*" in\n  "--sdk iphonesimulator --show-sdk-version") echo %s ;;\n  "simctl list runtimes") echo "iOS %s (x) - ID" ;;\nesac\n' "$2" "$3" > "${case_dir}/bin/xcrun"
    chmod +x "${case_dir}/bin/xcodebuild" "${case_dir}/bin/xcrun"
}
run_ios() {
    out="$(env -i PATH="${case_dir}/bin" HOME="${case_dir}/home" ANDROID_HOME="${sdk}" CHECK_IOS=1 /bin/bash "${repo}/scripts/check_toolchain.sh" "$@" 2>&1)"
    status=$?
}
new_ios_case 27.3 27.3 27.3
run_ios
check "no warnings" "0" "$(grep -c '^  !' <<< "${out}")"
check "says what CI uses for iOS" "1" "$(grep -c 'Xcode 27+ · iOS SDK 27+' <<< "${out}")"
check "Xcode and SDK match" "2" "$(grep -cE '✓ (Xcode|iOS SDK): 27.3 \(CI: 27\+\)' <<< "${out}")"

echo "== iOS: older Xcode warns"
new_ios_case 26.4 26.4 26.4
run_ios
check "two warnings: Xcode and SDK" "2" "$(grep -c '^  !' <<< "${out}")"
check "Xcode names its fix" "1" "$(grep -c '! Xcode: 26.4 is older than CI.s 27+. Install Xcode 27' <<< "${out}")"
run_ios --strict
check "--strict exits 1" 1 "${status}"

echo "== iOS: runtime of the SDK is missing"
new_ios_case 27.3 27.3 27.2
run_ios
check "warns and names the download" "1" "$(grep -c '! iOS Simulator runtime: iOS 27.3 is not installed' <<< "${out}")"

echo "== iOS: the runtime query fails"
new_ios_case 27.3 27.3 27.3
printf '#!/bin/sh\ncase "$*" in\n  "--sdk iphonesimulator --show-sdk-version") echo 27.3 ;;\n  *) exit 1 ;;\nesac\n' > "${case_dir}/bin/xcrun"
run_ios
check "warns that the runtime could not be checked" "1" "$(grep -c '! iOS Simulator runtime: could not list the installed runtimes' <<< "${out}")"
run_ios --strict
check "--strict exits 1" 1 "${status}"

echo "== iOS: Xcode not installed"
new_ios_case 27.3 27.3 27.3
rm "${case_dir}/bin/xcodebuild"
run_ios
check "Xcode not found" "1" "$(grep -c '! Xcode: not found' <<< "${out}")"

echo "== iOS: not checked off macOS"
new_ios_case 27.3 27.3 27.3
out="$(env -i PATH="${case_dir}/bin" HOME="${case_dir}/home" ANDROID_HOME="${sdk}" CHECK_IOS=0 /bin/bash "${repo}/scripts/check_toolchain.sh" 2>&1)"
check "no iOS checks" "0" "$(grep -cE '(✓|!) (Xcode|iOS SDK)' <<< "${out}")"
check "says iOS was not checked and why" "1" "$(grep -c 'iOS: .* not checked, because that needs macOS' <<< "${out}")"
check "that is not a warning" "0" "$(grep -c '^  !' <<< "${out}")"

echo
echo "${checks} checks, ${failures} failed"
[[ "${failures}" -eq 0 ]]
