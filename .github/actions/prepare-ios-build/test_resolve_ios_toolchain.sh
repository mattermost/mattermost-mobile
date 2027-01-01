#!/usr/bin/env bash
#
# Tests for resolve_ios_toolchain.sh against fake Xcodes and fake xcrun, xcodebuild and xcode-select.
# Run: .github/actions/prepare-ios-build/test_resolve_ios_toolchain.sh

set -uo pipefail

script_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
resolver="${script_dir}/resolve_ios_toolchain.sh"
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

output_value() {
    grep -E "^$1=" "${out}" | tail -n 1 | cut -d= -f2-
}

# Fake tools. The "active Xcode" is DEVELOPER_DIR, else the path xcode-select last got, else FAKE_DEFAULT_APP; an app is a
# directory with the files "version" (Xcode's) and "sdk" (its iPhone Simulator SDK).
write_fakes() {
    mkdir -p "${work}/bin"
    cat > "${work}/bin/active_app" <<'FAKE'
#!/usr/bin/env bash
if [[ -n "${DEVELOPER_DIR:-}" ]]; then
    echo "${DEVELOPER_DIR%/Contents/Developer}"
elif [[ -f "${FAKE_STATE}/selected" ]]; then
    cat "${FAKE_STATE}/selected"
else
    echo "${FAKE_DEFAULT_APP}"
fi
FAKE
    cat > "${work}/bin/xcode-select" <<'FAKE'
#!/usr/bin/env bash
[[ "$1" == "-s" ]] || exit 2
echo "${2%/Contents/Developer}" > "${FAKE_STATE}/selected"
rm -f "${FAKE_STATE}/no_xcode"
FAKE
    cat > "${work}/bin/xcrun" <<'FAKE'
#!/usr/bin/env bash
app="$(active_app)"
case "$*" in
    "--sdk iphonesimulator --show-sdk-version")
        [[ ! -f "${FAKE_STATE}/no_xcode" ]] || exit 1
        cat "${app}/sdk"
        ;;
    "simctl list runtimes")
        echo x >> "${FAKE_STATE}/simctl_calls"
        if [[ "$(wc -l < "${FAKE_STATE}/simctl_calls" | tr -d ' ')" -le "${FAKE_CORESIM_FAIL_FIRST:-0}" ]]; then
            exit 1
        fi
        echo "== Runtimes =="
        cat "${FAKE_STATE}/runtimes"
        ;;
    *) exit 2 ;;
esac
FAKE
    cat > "${work}/bin/xcodebuild" <<'FAKE'
#!/usr/bin/env bash
app="$(active_app)"
case "$*" in
    "-version")
        # A selected Command Line Tools has no xcodebuild to speak of: it fails.
        [[ ! -f "${FAKE_STATE}/no_xcode" ]] || { echo "xcode-select: error: tool 'xcodebuild' requires Xcode" >&2; exit 1; }
        echo "Xcode $(cat "${app}/version")"
        echo "Build version 1"
        ;;
    "-downloadPlatform iOS"*)
        echo "$*" >> "${FAKE_STATE}/downloads"
        if [[ "$(wc -l < "${FAKE_STATE}/downloads" | tr -d ' ')" -le "${FAKE_DOWNLOAD_FAIL_FIRST:-0}" ]]; then
            exit 1
        fi
        # Asked for a version, it installs that one; untargeted, it installs Xcode's bundled one (FAKE_DOWNLOAD_INSTALLS).
        args="$*"
        wanted=""
        [[ "${args}" == *"-buildVersion "* ]] && wanted="${args##*-buildVersion }"
        echo "iOS ${FAKE_DOWNLOAD_INSTALLS:-${wanted:-$(cat "${app}/sdk")}} (x) - ID" >> "${FAKE_STATE}/runtimes"
        ;;
    *) exit 2 ;;
esac
FAKE
    chmod +x "${work}"/bin/*
}

make_app() {
    # name, xcode version, sdk version
    mkdir -p "${APPLICATIONS_DIR}/$1/Contents/Developer"
    echo "$2" > "${APPLICATIONS_DIR}/$1/version"
    echo "$3" > "${APPLICATIONS_DIR}/$1/sdk"
}

# new_case: an image whose default Xcode is 27.3 with its runtime, and clean outputs.
new_case() {
    case_dir="$(mktemp -d "${work}/case.XXXXXX")"
    export APPLICATIONS_DIR="${case_dir}/Applications"
    export FAKE_STATE="${case_dir}/state"
    mkdir -p "${FAKE_STATE}" "${APPLICATIONS_DIR}"
    make_app Xcode_27.3.app 27.3 27.3
    make_app Xcode_26.4.app 26.4 26.4
    export FAKE_DEFAULT_APP="${APPLICATIONS_DIR}/Xcode_27.3.app"
    echo "iOS 27.3 (x) - ID" > "${FAKE_STATE}/runtimes"
    unset DEVELOPER_DIR FAKE_CORESIM_FAIL_FIRST FAKE_DOWNLOAD_FAIL_FIRST FAKE_DOWNLOAD_INSTALLS
    export PATH="${work}/bin:${base_path}"
    export SUDO=""
    export INSTALL_RETRIES=3
    export INSTALL_RETRY_DELAY=0
    export CORESIMULATOR_WAIT_ATTEMPTS=3
    export CORESIMULATOR_WAIT_DELAY=0
    export EXPECTATIONS_FILE="${script_dir}/ios-toolchain-expectations.conf"
    unset TOOLCHAIN_COMPONENTS XCODE_MAJOR IOS_SDK_MAJOR
    out="${case_dir}/output"
    export GITHUB_OUTPUT="${out}"
    export GITHUB_ENV="${case_dir}/env"
    export GITHUB_STEP_SUMMARY="${case_dir}/summary"
    : > "${out}"
    : > "${GITHUB_ENV}"
    : > "${GITHUB_STEP_SUMMARY}"
}

run_resolver() {
    "${resolver}" > "${case_dir}/log" 2>&1
    status=$?
}

downloads() {
    if [[ -f "${FAKE_STATE}/downloads" ]]; then wc -l < "${FAKE_STATE}/downloads" | tr -d ' '; else echo 0; fi
}

base_path="${PATH}"
write_fakes

echo "== the image's default Xcode and runtime are the expected ones"
new_case
run_resolver
check "exits 0" 0 "${status}"
check "uses the default Xcode" "27.3 image" "$(output_value xcode_version) $(output_value xcode_source)"
check "reports the SDK" "27.3" "$(output_value sdk_version)"
check "uses the image runtime" "27.3 image" "$(output_value runtime_version) $(output_value runtime_source)"
check "selects no other Xcode" "no" "$([[ -f "${FAKE_STATE}/selected" ]] && echo yes || echo no)"
check "downloads nothing" 0 "$(downloads)"
check "flags no download" "false" "$(output_value toolchain_downloaded)"
check "prints the table to the log" "1" "$(grep -c '^| Xcode | 27+ | 27.3 | image |' "${case_dir}/log")"
check "writes the table to the summary" "1" "$(grep -c '^### iOS toolchain$' "${GITHUB_STEP_SUMMARY}")"
check "adds no warning" "0" "$(grep -c '^::warning::' "${case_dir}/log")"

echo "== default Xcode is older: the newest Xcode of the expected major is selected"
new_case
export FAKE_DEFAULT_APP="${APPLICATIONS_DIR}/Xcode_26.4.app"
make_app Xcode_27.4.app 27.4 27.4
echo "iOS 27.4 (x) - ID" >> "${FAKE_STATE}/runtimes"
run_resolver
check "exits 0" 0 "${status}"
check "selects 27.4, not 27.3" "${APPLICATIONS_DIR}/Xcode_27.4.app" "$(cat "${FAKE_STATE}/selected")"
check "hands it to later steps" "1" "$(grep -c "^DEVELOPER_DIR=${APPLICATIONS_DIR}/Xcode_27.4.app/Contents/Developer\$" "${GITHUB_ENV}")"
check "reports it" "27.4 image (selected)" "$(output_value xcode_version) $(output_value xcode_source)"

echo "== Xcode 27.10 sorts after 27.9"
new_case
export FAKE_DEFAULT_APP="${APPLICATIONS_DIR}/Xcode_26.4.app"
make_app Xcode_27.9.app 27.9 27.9
make_app Xcode_27.10.app 27.10 27.10
echo "iOS 27.10 (x) - ID" >> "${FAKE_STATE}/runtimes"
run_resolver
check "selects 27.10" "${APPLICATIONS_DIR}/Xcode_27.10.app" "$(cat "${FAKE_STATE}/selected")"

echo "== the image moves to a newer Xcode: the minimum still holds"
new_case
make_app Xcode_28.0.app 28.0 28.0
export FAKE_DEFAULT_APP="${APPLICATIONS_DIR}/Xcode_28.0.app"
echo "iOS 28.0 (x) - ID" > "${FAKE_STATE}/runtimes"
run_resolver
check "accepts Xcode 28 as it is" "28.0 image" "$(output_value xcode_version) $(output_value xcode_source)"
check "selects nothing" "no" "$([[ -f "${FAKE_STATE}/selected" ]] && echo yes || echo no)"

echo "== older default: the newest Xcode at or above the minimum is selected, even a newer major"
new_case
export FAKE_DEFAULT_APP="${APPLICATIONS_DIR}/Xcode_26.4.app"
make_app Xcode_28.0.app 28.0 28.0
echo "iOS 28.0 (x) - ID" >> "${FAKE_STATE}/runtimes"
run_resolver
check "selects 28.0" "${APPLICATIONS_DIR}/Xcode_28.0.app" "$(cat "${FAKE_STATE}/selected")"

echo "== the active Xcode's own version is below the minimum although its SDK is not: another Xcode is selected"
new_case
echo 26.9 > "${APPLICATIONS_DIR}/Xcode_27.3.app/version"
make_app Xcode_28.0.app 28.0 28.0
echo "iOS 28.0 (x) - ID" >> "${FAKE_STATE}/runtimes"
export XCODE_MAJOR=28 IOS_SDK_MAJOR=27
run_resolver
check "exits 0" 0 "${status}"
check "selects the Xcode that meets both minimums" "${APPLICATIONS_DIR}/Xcode_28.0.app" "$(cat "${FAKE_STATE}/selected")"

echo "== the Xcode's own version is below the minimum and nothing better is installed"
new_case
echo 26.9 > "${APPLICATIONS_DIR}/Xcode_27.3.app/version"
run_resolver
check "fails the job" 1 "${status}"

echo "== no usable Xcode is selected (the Command Line Tools): the resolver selects one, it does not stop silently"
new_case
touch "${FAKE_STATE}/no_xcode"
run_resolver
check "exits 0" 0 "${status}"
check "says it switched" "1" "$(grep -c 'Switching Xcode' "${case_dir}/log")"
check "selects the newest Xcode 27" "${APPLICATIONS_DIR}/Xcode_27.3.app" "$(cat "${FAKE_STATE}/selected")"

echo "== no Xcode of the expected major on the image"
new_case
export FAKE_DEFAULT_APP="${APPLICATIONS_DIR}/Xcode_26.4.app"
rm -rf "${APPLICATIONS_DIR}/Xcode_27.3.app"
run_resolver
check "fails the job" 1 "${status}"
check "names the runner to use" "1" "$(grep -c 'xcode-27 runner image' "${case_dir}/log")"
check "does not try to install Xcode" 0 "$(downloads)"

echo "== runtime missing on the image"
new_case
echo "iOS 26.4 (x) - ID" > "${FAKE_STATE}/runtimes"
run_resolver
check "exits 0" 0 "${status}"
check "downloads once" 1 "$(downloads)"
check "reports it downloaded" "27.3 downloaded" "$(output_value runtime_version) $(output_value runtime_source)"
check "flags the download" "true" "$(output_value toolchain_downloaded)"
check "warns in the log" "1" "$(grep -c '^::warning::A toolchain was downloaded' "${case_dir}/log")"
check "writes the download to the summary" "1" "$(grep -c 'Something was downloaded' "${GITHUB_STEP_SUMMARY}")"

echo "== a different patch of the runtime is not the runtime"
new_case
echo "iOS 27.30 (x) - ID" > "${FAKE_STATE}/runtimes"
run_resolver
check "downloads 27.3 instead of accepting 27.30" 1 "$(downloads)"

echo "== download fails twice, then succeeds"
new_case
echo "iOS 26.4 (x) - ID" > "${FAKE_STATE}/runtimes"
export FAKE_DOWNLOAD_FAIL_FIRST=2
run_resolver
check "exits 0" 0 "${status}"
check "tried three times" 3 "$(downloads)"

echo "== download keeps failing"
new_case
echo "iOS 26.4 (x) - ID" > "${FAKE_STATE}/runtimes"
export FAKE_DOWNLOAD_FAIL_FIRST=9
run_resolver
check "fails the job" 1 "${status}"
check "stops after the retries" 3 "$(downloads)"

echo "== the download is asked for the SDK's version"
new_case
echo "iOS 26.4 (x) - ID" > "${FAKE_STATE}/runtimes"
run_resolver
check "passes -buildVersion with the SDK version" "-downloadPlatform iOS -buildVersion 27.3" "$(head -n 1 "${FAKE_STATE}/downloads")"

echo "== download succeeds but installs another iOS"
new_case
echo "iOS 26.4 (x) - ID" > "${FAKE_STATE}/runtimes"
export FAKE_DOWNLOAD_INSTALLS=27.2
run_resolver
check "fails the job" 1 "${status}"

echo "== CoreSimulator comes up late"
new_case
export FAKE_CORESIM_FAIL_FIRST=2
run_resolver
check "exits 0" 0 "${status}"
echo "== CoreSimulator never comes up"
new_case
export FAKE_CORESIM_FAIL_FIRST=99
run_resolver
check "fails the job" 1 "${status}"

echo "== the environment overrides the expectations file"
new_case
export XCODE_MAJOR=26 IOS_SDK_MAJOR=26
export FAKE_DEFAULT_APP="${APPLICATIONS_DIR}/Xcode_26.4.app"
echo "iOS 26.4 (x) - ID" > "${FAKE_STATE}/runtimes"
run_resolver
check "accepts Xcode 26" "26.4" "$(output_value xcode_version)"

echo "== missing expectation"
new_case
grep -v '^XCODE_MAJOR=' "${EXPECTATIONS_FILE}" > "${case_dir}/expectations.env"
export EXPECTATIONS_FILE="${case_dir}/expectations.env"
run_resolver
check "fails the job" 1 "${status}"

echo
echo "${checks} checks, ${failures} failed"
[[ "${failures}" -eq 0 ]]
