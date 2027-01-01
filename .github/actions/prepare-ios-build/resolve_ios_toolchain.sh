#!/usr/bin/env bash
#
# Resolve the iOS toolchain on a CI runner.
#
# Prefer what the runner image already ships: an Xcode of at least the expected major (the image's default, else the newest
# /Applications/Xcode_<major>.*.app) and the iOS Simulator runtime of the active SDK's version. The expectations are
# minimums, so an image that moves to a newer Xcode still builds. Xcode cannot be installed during a job, so an image
# without one fails the build with the runner to use. Only the simulator runtime is downloaded
# (xcodebuild -downloadPlatform, with retries), and that is flagged in the job summary, a warning annotation and the
# step outputs so someone can review the expected versions.
#
# Node and Ruby follow the same rule and are resolved by ../prepare-android-build/resolve_toolchain.sh
# (TOOLCHAIN_COMPONENTS="node ruby"), which the action runs first.
#
# Environment:
#   TOOLCHAIN_COMPONENTS what to resolve, default "xcode runtime"
#   EXPECTATIONS_FILE    expectations file, default ios-toolchain-expectations.conf beside this script; values already
#                        set in the environment win over the file
#   APPLICATIONS_DIR     where the image keeps its Xcodes, default /Applications
#   SUDO                 command that runs xcode-select with privileges, default sudo ("" to run it directly)
#   INSTALL_RETRIES      runtime download attempts, default 3
#   INSTALL_RETRY_DELAY  seconds between attempts, default 30
#   CORESIMULATOR_WAIT_ATTEMPTS, CORESIMULATOR_WAIT_DELAY  how long to wait for CoreSimulator, default 12 x 5 s
#   GITHUB_ENV, GITHUB_OUTPUT, GITHUB_STEP_SUMMARY  written when set

set -euo pipefail

EXPECTATIONS_FILE="${EXPECTATIONS_FILE:-$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/ios-toolchain-expectations.conf}"
APPLICATIONS_DIR="${APPLICATIONS_DIR:-/Applications}"
SUDO="${SUDO-sudo}"
INSTALL_RETRIES="${INSTALL_RETRIES:-3}"
INSTALL_RETRY_DELAY="${INSTALL_RETRY_DELAY:-30}"
CORESIMULATOR_WAIT_ATTEMPTS="${CORESIMULATOR_WAIT_ATTEMPTS:-12}"
CORESIMULATOR_WAIT_DELAY="${CORESIMULATOR_WAIT_DELAY:-5}"

COMPONENTS="${TOOLCHAIN_COMPONENTS:-xcode runtime}"
REQUIRED_KEYS=""

summary_rows=""
downloaded=false
sdk_version=""

want() {
    [[ " ${COMPONENTS} " == *" $1 "* ]]
}

# The expectations the wanted components need.
require_keys() {
    want xcode && REQUIRED_KEYS="${REQUIRED_KEYS} XCODE_MAJOR IOS_SDK_MAJOR"
    return 0
}

fail() {
    echo "::error::resolve_ios_toolchain: $*" >&2
    exit 1
}

load_expectations() {
    local line key value required

    [[ -f "${EXPECTATIONS_FILE}" ]] || fail "expectations file ${EXPECTATIONS_FILE} not found"

    while IFS= read -r line || [[ -n "${line}" ]]; do
        line="${line%%#*}"
        line="${line//[[:space:]]/}"
        [[ -n "${line}" ]] || continue
        key="${line%%=*}"
        value="${line#*=}"
        [[ "${key}" =~ ^[A-Z0-9_]+$ ]] || continue
        # The environment wins, so a run can override one expectation.
        if [[ -z "${!key+x}" ]]; then
            export "${key}=${value}"
        fi
    done < "${EXPECTATIONS_FILE}"

    for required in ${REQUIRED_KEYS}; do
        [[ -n "${!required:-}" ]] || fail "${required} is not set in ${EXPECTATIONS_FILE}"
    done
}

emit_output() {
    if [[ -n "${GITHUB_OUTPUT:-}" ]]; then
        echo "$1=$2" >> "${GITHUB_OUTPUT}"
    fi
}

emit_env() {
    if [[ -n "${GITHUB_ENV:-}" ]]; then
        echo "$1=$2" >> "${GITHUB_ENV}"
    fi
}

add_row() {
    # toolchain, expected, used, source
    summary_rows="${summary_rows}| $1 | $2 | $3 | $4 |"$'\n'
}

active_sdk_version() {
    xcrun --sdk iphonesimulator --show-sdk-version 2> /dev/null || true
}

# Succeeds when the major of version $1 is a number of at least $2.
major_at_least() {
    local major="${1%%.*}"

    [[ "${major}" =~ ^[0-9]+$ ]] || return 1
    ((major >= $2))
}

# The newest Xcode_<version>.app under APPLICATIONS_DIR whose major is at least $1, empty when there is none.
newest_installed_xcode() {
    local minimum="$1" app name

    for app in "${APPLICATIONS_DIR}"/Xcode_*.app; do
        [[ -d "${app}" ]] || continue
        name="${app##*/Xcode_}"
        name="${name%.app}"
        [[ "${name}" =~ ^[0-9]+(\.[0-9]+)*$ ]] || continue
        ((${name%%.*} >= minimum)) || continue
        printf '%s\t%s\n' "${name}" "${app}"
    done | sort -V -k1,1 | tail -n 1 | cut -f2
}

# The Xcode the build uses: the active one when its SDK and its own version have at least the expected major, else the
# newest one the image has of at least that major, selected for this and the later steps. Xcode itself is never downloaded.
resolve_xcode() {
    local current current_xcode app source xcode_version

    current="$(active_sdk_version)"
    # "|| true": with no usable Xcode selected, xcodebuild fails and set -e would end the script before it can select one.
    current_xcode="$(xcodebuild -version 2> /dev/null | sed -n '1s/^Xcode //p' || true)"
    # Kept only when both its SDK and its own version meet the minimums.
    if major_at_least "${current}" "${IOS_SDK_MAJOR}" && major_at_least "${current_xcode}" "${XCODE_MAJOR}"; then
        source="image"
    else
        app="$(newest_installed_xcode "${XCODE_MAJOR}")"
        if [[ -z "${app}" ]]; then
            fail "no Xcode ${XCODE_MAJOR} or newer is installed (the active Xcode is '${current_xcode:-none}', its iOS SDK '${current:-none}'); run this job on the xcode-${XCODE_MAJOR} runner image"
        fi
        echo "Switching Xcode from the default (${current_xcode:-none}, iOS SDK ${current:-none}) to ${app##*/}"
        ${SUDO:+${SUDO} }xcode-select -s "${app}/Contents/Developer"
        export DEVELOPER_DIR="${app}/Contents/Developer"
        emit_env DEVELOPER_DIR "${DEVELOPER_DIR}"
        source="image (selected)"
    fi

    sdk_version="$(active_sdk_version)"
    major_at_least "${sdk_version}" "${IOS_SDK_MAJOR}" || fail "the active Xcode's iOS SDK is '${sdk_version:-none}', expected ${IOS_SDK_MAJOR} or newer"

    xcode_version="$(xcodebuild -version 2> /dev/null | sed -n '1s/^Xcode //p' || true)"
    major_at_least "${xcode_version}" "${XCODE_MAJOR}" || fail "the active Xcode is '${xcode_version:-unknown}', expected ${XCODE_MAJOR} or newer"
    emit_output xcode_version "${xcode_version}"
    emit_output sdk_version "${sdk_version}"
    emit_output xcode_source "${source}"
    add_row "Xcode" "${XCODE_MAJOR}+" "${xcode_version}" "${source}"
    add_row "iOS SDK" "${IOS_SDK_MAJOR}+" "${sdk_version}" "${source}"
}

runtime_installed() {
    local runtimes
    # Captured first: with pipefail, grep -q closing the pipe early can fail xcrun and hide a runtime that is there.
    runtimes="$(xcrun simctl list runtimes 2> /dev/null)" || return 1
    # The trailing "( |$)" tells "iOS 27.3" from "iOS 27.30".
    grep -qE "iOS ${sdk_version//./\\.}( |$)" <<< "${runtimes}"
}

# The simulator runtime of the active SDK's version: the image's when it has it, else downloaded with retries.
resolve_runtime() {
    local attempt source

    [[ -n "${sdk_version}" ]] || sdk_version="$(active_sdk_version)"
    [[ -n "${sdk_version}" ]] || fail "cannot read the active iOS SDK version"

    # Fresh runners can start the job before CoreSimulator is up.
    for ((attempt = 1; attempt <= CORESIMULATOR_WAIT_ATTEMPTS; attempt++)); do
        if xcrun simctl list runtimes > /dev/null 2>&1; then
            break
        fi
        echo "Waiting for CoreSimulator... (${attempt}/${CORESIMULATOR_WAIT_ATTEMPTS})"
        sleep "${CORESIMULATOR_WAIT_DELAY}"
    done
    xcrun simctl list runtimes > /dev/null 2>&1 || fail "CoreSimulator did not become ready"

    if runtime_installed; then
        source="image"
    else
        echo "The iOS ${sdk_version} Simulator runtime is not installed. Installed:"
        xcrun simctl list runtimes 2> /dev/null | grep -E "^iOS " || echo "(none)"
        source=""
        for ((attempt = 1; attempt <= INSTALL_RETRIES; attempt++)); do
            echo "::group::xcodebuild -downloadPlatform iOS (attempt ${attempt}/${INSTALL_RETRIES})"
            # The version is asked for: without it the download follows Xcode's bundled SDK, which can lag. It is still
            # checked afterwards instead of failing later with "Ineligible destinations".
            if xcodebuild -downloadPlatform iOS -buildVersion "${sdk_version}" < /dev/null && runtime_installed; then
                echo "::endgroup::"
                source="downloaded"
                break
            fi
            echo "::endgroup::"
            echo "Download of the iOS ${sdk_version} runtime failed on attempt ${attempt}" >&2
            if ((attempt < INSTALL_RETRIES)); then
                sleep "${INSTALL_RETRY_DELAY}"
            fi
        done
        [[ -n "${source}" ]] || fail "the iOS ${sdk_version} Simulator runtime is not installed and could not be downloaded after ${INSTALL_RETRIES} attempts"
        downloaded=true
    fi
    emit_output runtime_version "${sdk_version}"
    emit_output runtime_source "${source}"
    add_row "iOS Simulator runtime" "${sdk_version}" "${sdk_version}" "${source}"
}

# The same table as the job summary, in the log, where the summary is not readable from the API or a log search.
write_log_table() {
    echo "::group::Toolchain summary"
    echo "| Toolchain | Expected | Used | Source |"
    printf '%s' "${summary_rows}"
    echo "::endgroup::"
}

write_summary() {
    [[ -n "${GITHUB_STEP_SUMMARY:-}" ]] || return 0
    {
        echo "### iOS toolchain"
        echo
        echo "| Toolchain | Expected | Used | Source |"
        echo "|---|---|---|---|"
        printf '%s' "${summary_rows}"
        echo
        if [[ "${downloaded}" == "true" ]]; then
            echo "> **Something was downloaded** because the image does not ship it. Review whether the expected version should be bumped, and test accordingly."
        fi
    } >> "${GITHUB_STEP_SUMMARY}"
}

main() {
    require_keys
    load_expectations

    want xcode && resolve_xcode
    want runtime && resolve_runtime

    if [[ "${downloaded}" == "true" ]]; then
        echo "::warning::A toolchain was downloaded because the runner image does not ship it. Review whether to bump the expected version, and test accordingly."
    fi

    emit_output toolchain_downloaded "${downloaded}"
    write_log_table
    write_summary

    echo "Toolchain resolved: ${COMPONENTS}"
}

main "$@"
