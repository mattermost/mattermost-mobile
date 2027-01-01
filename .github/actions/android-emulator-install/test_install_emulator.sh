#!/usr/bin/env bash
#
# Tests for install_emulator.sh against a fake Android SDK and a fake sdkmanager.
# Run: toolchain/test_install_emulator.sh

set -uo pipefail

script_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
script="${script_dir}/install_emulator.sh"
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

# A fake sdkmanager: installs the packages it is given into the fake SDK, failing the first FAKE_FAIL_FIRST installs, and
# answers --licenses like the real one.
cat > "${work}/sdkmanager" <<'FAKE'
#!/usr/bin/env bash
set -eu
if [[ "$1" == "--licenses" ]]; then
    if [[ -n "${FAKE_LICENSES_PENDING:-}" ]]; then
        echo "Review licenses that have not been accepted (y/N)?"
    else
        echo "All SDK package licenses accepted."
    fi
    exit 0
fi
shift # --install
echo "$*" >> "${FAKE_CALLS_FILE}"
calls="$(wc -l < "${FAKE_CALLS_FILE}" | tr -d ' ')"
if [[ "${calls}" -le "${FAKE_FAIL_FIRST:-0}" ]]; then
    exit 1
fi
for package in "$@"; do
    case "${package}" in
        platform-tools) mkdir -p "${ANDROID_HOME}/platform-tools" ;;
        emulator) mkdir -p "${ANDROID_HOME}/emulator" ;;
        platforms\;*) mkdir -p "${ANDROID_HOME}/platforms/${package#platforms;}" ;;
        system-images\;*) IFS=';' read -r _ level flavour abi <<< "${package}"; mkdir -p "${ANDROID_HOME}/system-images/${level}/${flavour}/${abi}" ;;
    esac
done
FAKE
chmod +x "${work}/sdkmanager"

# new_case: an SDK like the runner image's: platform-tools and the platform, no emulator, no system image.
new_case() {
    case_dir="$(mktemp -d "${work}/case.XXXXXX")"
    export ANDROID_HOME="${case_dir}/sdk"
    mkdir -p "${ANDROID_HOME}/platform-tools" "${ANDROID_HOME}/platforms/android-36"
    export SDKMANAGER="${work}/sdkmanager"
    export FAKE_CALLS_FILE="${case_dir}/calls"
    : > "${FAKE_CALLS_FILE}"
    unset FAKE_FAIL_FIRST FAKE_LICENSES_PENDING
    export API_LEVEL=36
    export INSTALL_RETRY_DELAY=0
    export INSTALL_RETRIES=3
    export HOME="${case_dir}/home"
    mkdir -p "${HOME}"
    export GITHUB_STEP_SUMMARY="${case_dir}/summary"
    : > "${GITHUB_STEP_SUMMARY}"
}

run() {
    "${script}" "$@" > "${case_dir}/log" 2>&1
    status=$?
}

calls() {
    wc -l < "${FAKE_CALLS_FILE}" | tr -d ' '
}

echo "== image has platform-tools and the platform only"
new_case
run install
check "exits 0" 0 "${status}"
check "installs only the emulator and the system image" "emulator system-images;android-36;google_apis;x86_64" "$(cat "${FAKE_CALLS_FILE}")"
check "has the emulator and the image afterwards" "yes yes" "$([[ -d "${ANDROID_HOME}/emulator" ]] && echo yes) $([[ -d "${ANDROID_HOME}/system-images/android-36/google_apis/x86_64" ]] && echo yes)"
check "lists the components in the summary" "1 1" "$(grep -c '^| emulator | installed |' "${GITHUB_STEP_SUMMARY}") $(grep -c '^| platform-tools | in the image' "${GITHUB_STEP_SUMMARY}")"

echo "== everything present"
new_case
mkdir -p "${ANDROID_HOME}/emulator" "${ANDROID_HOME}/system-images/android-36/google_apis/x86_64"
run install
check "installs nothing" 0 "$(calls)"

echo "== a system image of another flavour does not count"
new_case
mkdir -p "${ANDROID_HOME}/emulator" "${ANDROID_HOME}/system-images/android-36/default/x86_64"
run install
check "installs the google_apis image" "system-images;android-36;google_apis;x86_64" "$(cat "${FAKE_CALLS_FILE}")"

echo "== install fails twice, then succeeds"
new_case
export FAKE_FAIL_FIRST=2
run install
check "retries" "0 3" "${status} $(calls)"

echo "== install always fails"
new_case
export FAKE_FAIL_FIRST=99
run install
check "fails the step" "1 3" "${status} $(calls)"

echo "== licenses"
new_case
run licenses
check "accepted" 0 "${status}"
export FAKE_LICENSES_PENDING=1
run licenses
check "not fully accepted fails" 1 "${status}"

echo "== API level"
new_case
export API_LEVEL="36; rm -rf /"
run install
check "rejects a level that is not a number" "1 0" "${status} $(calls)"

echo
echo "${checks} checks, ${failures} failed"
[[ "${failures}" -eq 0 ]]
