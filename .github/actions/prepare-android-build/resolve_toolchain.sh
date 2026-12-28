#!/usr/bin/env bash
#
# Resolve the Android toolchain on a CI runner.
#
# Prefer what the runner image already ships: any NDK <NDK_MAJOR>.x, any build-tools
# <BUILD_TOOLS_VERSION>.x, platform android-<PLATFORM_API> and JAVA_HOME_<JAVA_MAJOR>_X64. Only when the
# image lacks one of them is the fallback installed (sdkmanager, with retries), and that is flagged in the
# job summary, a warning annotation and the step outputs so someone can review the expected versions.
#
# Node, Ruby and Gradle are read from the files the build already reads (.nvmrc, .ruby-version and
# gradle-wrapper.properties), so there is no second copy of their versions. Node is checked against the runner's tool-cache, which setup-node
# uses, so a major in .nvmrc (26) resolves to the cached 26.x while an exact version only does when that exact
# version is cached. Gradle: when the image's Gradle is the wrapper's version, the wrapper's distribution
# directory is seeded with it, and ./gradlew --version then shows whether the wrapper still had to download.
#
# Environment:
#   TOOLCHAIN_COMPONENTS what to resolve, default "ndk build-tools platform java node ruby" (gradle is expected to
#                        download and is only resolved when asked for); a job that only runs a
#                        prebuilt app asks for "node java". The expectations a component needs are the only ones required.
#   SUMMARY_TITLE        heading of the job summary table, default "Android toolchain" (the iOS action resolves node and ruby
#                        here and calls it "Node and Ruby")
#   EXPECTATIONS_FILE    expectations file, default toolchain-expectations.conf beside this script; values already
#                        set in the environment win over the file
#   ANDROID_HOME         Android SDK root (ANDROID_SDK_ROOT is the fallback)
#   SDKMANAGER           sdkmanager to install with, default $ANDROID_HOME/cmdline-tools/latest/bin/sdkmanager
#   NVMRC_FILE           Node version file, default .nvmrc
#   RUBY_VERSION_FILE    Ruby version file, default .ruby-version
#   REWRITE_VERSION_FILES  when set, .nvmrc is rewritten to its Node major and .ruby-version to the cached Ruby version of
#                        its minor, where the tool-cache has it, so setup-node and setup-ruby use the image's cached
#                        version instead of downloading the exact patch; where it does not, the pin stays and that exact
#                        version is downloaded
#   RUNNER_TOOL_CACHE    the runner's tool-cache, default /opt/hostedtoolcache
#   GRADLE_PROJECT_DIR   directory with gradlew, default android
#   GRADLE_USER_HOME     where the wrapper keeps distributions, default ~/.gradle
#   INSTALL_RETRIES      install attempts per component, default 3
#   INSTALL_RETRY_DELAY  seconds between attempts, default 5
#   GITHUB_ENV, GITHUB_OUTPUT, GITHUB_PATH, GITHUB_STEP_SUMMARY  written when set

set -euo pipefail

EXPECTATIONS_FILE="${EXPECTATIONS_FILE:-$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/toolchain-expectations.conf}"
NVMRC_FILE="${NVMRC_FILE:-.nvmrc}"
RUBY_VERSION_FILE="${RUBY_VERSION_FILE:-.ruby-version}"
REWRITE_VERSION_FILES="${REWRITE_VERSION_FILES:-}"
GRADLE_PROJECT_DIR="${GRADLE_PROJECT_DIR:-android}"
SUMMARY_TITLE="${SUMMARY_TITLE:-Android toolchain}"
INSTALL_RETRIES="${INSTALL_RETRIES:-3}"
INSTALL_RETRY_DELAY="${INSTALL_RETRY_DELAY:-5}"

COMPONENTS="${TOOLCHAIN_COMPONENTS:-ndk build-tools platform java node ruby}"
REQUIRED_KEYS=""

summary_rows=""
downloaded=false

want() {
    [[ " ${COMPONENTS} " == *" $1 "* ]]
}

# The expectations the wanted components need.
require_keys() {
    want java && REQUIRED_KEYS="${REQUIRED_KEYS} JAVA_MAJOR"
    want ndk && REQUIRED_KEYS="${REQUIRED_KEYS} NDK_MAJOR NDK_FALLBACK"
    want build-tools && REQUIRED_KEYS="${REQUIRED_KEYS} BUILD_TOOLS_VERSION BUILD_TOOLS_FALLBACK"
    want platform && REQUIRED_KEYS="${REQUIRED_KEYS} PLATFORM_API"
    return 0
}

fail() {
    echo "::error::resolve_toolchain: $*" >&2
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

# The highest directory under $1 whose name starts with "$2.", empty when there is none.
find_installed() {
    local dir="$1" prefix="$2" best="" candidate name

    [[ -d "${dir}" ]] || return 0
    for candidate in "${dir}/${prefix}".*/; do
        [[ -d "${candidate}" ]] || continue
        name="$(basename "${candidate}")"
        if [[ -z "${best}" ]] || [[ "$(printf '%s\n%s\n' "${best}" "${name}" | sort -V | tail -n 1)" == "${name}" ]]; then
            best="${name}"
        fi
    done
    printf '%s' "${best}"
}

# Install an SDK package with retries. $1 is the sdkmanager package, $2 the directory it installs to
# (checked after each attempt and removed, with sdkmanager's temp files, before the next one).
install_component() {
    local package="$1" target="$2" attempt

    for ((attempt = 1; attempt <= INSTALL_RETRIES; attempt++)); do
        echo "::group::sdkmanager install ${package} (attempt ${attempt}/${INSTALL_RETRIES})"
        if "${SDKMANAGER}" --sdk_root="${ANDROID_HOME}" --install "${package}" < /dev/null && [[ -d "${target}" ]]; then
            echo "::endgroup::"
            return 0
        fi
        echo "::endgroup::"
        echo "Install of ${package} failed on attempt ${attempt}" >&2
        if [[ -n "${target}" && "${target}" == "${ANDROID_HOME}"/* ]]; then
            rm -rf "${target}"
        fi
        rm -rf "${ANDROID_HOME}/.temp"
        if ((attempt < INSTALL_RETRIES)); then
            sleep "${INSTALL_RETRY_DELAY}"
        fi
    done
    fail "could not install ${package} after ${INSTALL_RETRIES} attempts"
}

resolve_ndk() {
    local found

    found="$(find_installed "${ANDROID_HOME}/ndk" "${NDK_MAJOR}")"
    if [[ -n "${found}" ]]; then
        ndk_version="${found}"
        ndk_source="image"
    else
        install_component "ndk;${NDK_FALLBACK}" "${ANDROID_HOME}/ndk/${NDK_FALLBACK}"
        ndk_version="${NDK_FALLBACK}"
        ndk_source="downloaded"
        downloaded=true
    fi
    emit_env ORG_GRADLE_PROJECT_ndkVersion "${ndk_version}"
    emit_output ndk_version "${ndk_version}"
    emit_output ndk_source "${ndk_source}"
    add_row "NDK" "${NDK_MAJOR}.x" "${ndk_version}" "${ndk_source}"
}

resolve_build_tools() {
    local found

    # shellcheck disable=SC2153 # BUILD_TOOLS_VERSION is exported by load_expectations
    found="$(find_installed "${ANDROID_HOME}/build-tools" "${BUILD_TOOLS_VERSION}")"
    if [[ -n "${found}" ]]; then
        build_tools_version="${found}"
        build_tools_source="image"
    else
        install_component "build-tools;${BUILD_TOOLS_FALLBACK}" "${ANDROID_HOME}/build-tools/${BUILD_TOOLS_FALLBACK}"
        build_tools_version="${BUILD_TOOLS_FALLBACK}"
        build_tools_source="downloaded"
        downloaded=true
    fi
    emit_env ORG_GRADLE_PROJECT_buildToolsVersion "${build_tools_version}"
    emit_output build_tools_version "${build_tools_version}"
    emit_output build_tools_source "${build_tools_source}"
    add_row "Build-tools" "${BUILD_TOOLS_VERSION}.x" "${build_tools_version}" "${build_tools_source}"
}

resolve_platform() {
    local platform_dir="${ANDROID_HOME}/platforms/android-${PLATFORM_API}"

    if [[ -d "${platform_dir}" ]]; then
        platform_source="image"
    else
        install_component "platforms;android-${PLATFORM_API}" "${platform_dir}"
        platform_source="downloaded"
        downloaded=true
    fi
    emit_output platform_source "${platform_source}"
    add_row "Platform" "android-${PLATFORM_API}" "android-${PLATFORM_API}" "${platform_source}"
}

# Java cannot be installed from here: when the image has no JDK of the expected major, the caller falls
# back to actions/setup-java on java_source != image.
resolve_java() {
    local java_var="JAVA_HOME_${JAVA_MAJOR}_X64" java_home

    java_home="${!java_var:-}"
    if [[ -n "${java_home}" && -d "${java_home}" ]]; then
        java_source="image"
        # For this process too, which runs the Gradle wrapper below.
        export JAVA_HOME="${java_home}"
        export PATH="${java_home}/bin:${PATH}"
        emit_env JAVA_HOME "${java_home}"
        if [[ -n "${GITHUB_PATH:-}" ]]; then
            echo "${java_home}/bin" >> "${GITHUB_PATH}"
        fi
        add_row "Java" "${JAVA_MAJOR}" "${java_home##*/}" "image"
    else
        java_source="downloaded"
        downloaded=true
        add_row "Java" "${JAVA_MAJOR}" "none on the image, setup-java installs it" "downloaded"
    fi
    emit_output java_source "${java_source}"
    emit_output java_major "${JAVA_MAJOR}"
}

# Node: setup-node takes its version from NVMRC_FILE and finds it in the tool-cache when it is there.
resolve_node() {
    local wanted cache found major

    [[ -f "${NVMRC_FILE}" ]] || { node_source="unchecked"; add_row "Node" "no ${NVMRC_FILE}" "-" "unchecked"; emit_output node_source "${node_source}"; return 0; }
    cache="${RUNNER_TOOL_CACHE:-/opt/hostedtoolcache}/node"
    if [[ -n "${REWRITE_VERSION_FILES}" ]]; then
        # An exact pin (24.15.0) becomes its major, but only when the tool-cache has that major: otherwise the pin stays
        # and setup-node downloads exactly it. A specification that is not a version (lts/*) is left alone.
        major="$(sed -nE 's/^[[:space:]]*v?([0-9]+).*/\1/p' "${NVMRC_FILE}" | head -n 1)"
        if [[ -n "${major}" && -n "$(find_installed "${cache}" "${major}")" ]]; then
            echo "${major}" > "${NVMRC_FILE}"
        fi
    fi
    wanted="$(tr -d '[:space:]' < "${NVMRC_FILE}")"
    wanted="${wanted#v}"

    if [[ "${wanted}" =~ ^[0-9]+$ ]]; then
        found="$(find_installed "${cache}" "${wanted}")"
    elif [[ "${wanted}" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ && -d "${cache}/${wanted}" ]]; then
        found="${wanted}"
    elif [[ "${wanted}" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
        found=""
    else
        node_source="unchecked"
        add_row "Node" "${wanted}" "-" "unchecked"
        emit_output node_source "${node_source}"
        return 0
    fi

    if [[ -n "${found}" ]]; then
        node_source="image"
        add_row "Node" "${wanted}" "${found}" "image"
    else
        node_source="downloaded"
        downloaded=true
        add_row "Node" "${wanted}" "not in the tool-cache, setup-node downloads it" "downloaded"
    fi
    emit_output node_source "${node_source}"
}

# Ruby: setup-ruby takes its version from .ruby-version. Matched by minor, because the commit pins a patch (3.4.9) and the
# image's tool-cache has another of the same minor (3.4.13). The file then names that cached version in full: setup-ruby
# resolves a minor (3.4) to the newest release in its own manifest, which the cache may not have, but reuses an exact
# cached version.
resolve_ruby() {
    local wanted cache found minor

    [[ -f "${RUBY_VERSION_FILE}" ]] || { ruby_source="unchecked"; add_row "Ruby" "no ${RUBY_VERSION_FILE}" "-" "unchecked"; emit_output ruby_source "${ruby_source}"; return 0; }
    wanted="$(tr -d '[:space:]' < "${RUBY_VERSION_FILE}")"
    minor="$(sed -nE 's/^(ruby-)?v?([0-9]+\.[0-9]+).*/\2/p' <<< "${wanted}" | head -n 1)"
    if [[ -z "${minor}" ]]; then
        ruby_source="unchecked"
        add_row "Ruby" "${wanted}" "-" "unchecked"
        emit_output ruby_source "${ruby_source}"
        return 0
    fi
    cache="${RUNNER_TOOL_CACHE:-/opt/hostedtoolcache}/Ruby"
    found="$(find_installed "${cache}" "${minor}")"
    if [[ -n "${found}" ]]; then
        # Only a cached minor changes the file, to the cached version: on a miss the exact pin stays and setup-ruby
        # downloads exactly it.
        if [[ -n "${REWRITE_VERSION_FILES}" ]]; then
            echo "${found}" > "${RUBY_VERSION_FILE}"
        fi
        ruby_source="image"
        add_row "Ruby" "${minor}.x" "${found}" "image"
    else
        ruby_source="downloaded"
        downloaded=true
        add_row "Ruby" "${minor}.x" "not in the tool-cache, setup-ruby downloads it" "downloaded"
    fi
    emit_output ruby_source "${ruby_source}"
}

# The wrapper's Gradle version, from distributionUrl, empty when it cannot be read.
wrapper_gradle_version() {
    local properties="${GRADLE_PROJECT_DIR}/gradle/wrapper/gradle-wrapper.properties"

    [[ -f "${properties}" ]] || return 0
    sed -nE 's#^distributionUrl=.*/gradle-([0-9][0-9.]*)-(bin|all)\.zip$#\1#p' "${properties}" | head -n 1
}

# The directory the wrapper unpacks a distribution into: dists/<zip name>/<base36 md5 of the URL>.
wrapper_dist_dir() {
    local properties="${GRADLE_PROJECT_DIR}/gradle/wrapper/gradle-wrapper.properties" url name hash

    url="$(sed -n 's#^distributionUrl=##p' "${properties}" | head -n 1 | sed 's#\\##g')"
    name="$(basename "${url}" .zip)"
    hash="$(python3 -c 'import hashlib,sys
n = int(hashlib.md5(sys.argv[1].encode()).hexdigest(), 16)
digits = "0123456789abcdefghijklmnopqrstuvwxyz"
out = ""
while n:
    n, r = divmod(n, 36)
    out = digits[r] + out
print(out)' "${url}")"
    printf '%s/wrapper/dists/%s/%s' "${GRADLE_USER_HOME:-${HOME}/.gradle}" "${name}" "${hash}"
}

# The image's Gradle installation directory, empty when the image has none.
image_gradle_home() {
    local gradle_bin

    if [[ -n "${GRADLE_HOME:-}" && -x "${GRADLE_HOME}/bin/gradle" ]]; then
        printf '%s' "${GRADLE_HOME}"
    elif gradle_bin="$(command -v gradle 2>/dev/null)" && [[ -n "${gradle_bin}" ]]; then
        gradle_bin="$(readlink -f "${gradle_bin}")"
        printf '%s' "${gradle_bin%/bin/gradle}"
    fi
}

# Gradle: seed the wrapper's distribution with the image's copy when the versions agree, then run the wrapper
# (with retries) and see whether it still downloaded.
resolve_gradle() {
    local version home home_version dist_dir name attempt output all_output=""

    version="$(wrapper_gradle_version)"
    if [[ -z "${version}" ]]; then
        gradle_source="unchecked"
        add_row "Gradle" "no wrapper found" "-" "unchecked"
        emit_output gradle_source "${gradle_source}"
        return 0
    fi

    home="$(image_gradle_home)"
    if [[ -n "${home}" && -d "${home}/lib" ]]; then
        home_version="${home##*/gradle-}"
        if [[ "${home_version}" == "${version}" ]]; then
            dist_dir="$(wrapper_dist_dir)"
            name="$(basename "$(dirname "${dist_dir}")")"
            if [[ ! -e "${dist_dir}/${name}.zip.ok" ]]; then
                mkdir -p "${dist_dir}"
                ln -sfn "${home}" "${dist_dir}/gradle-${version}"
                : > "${dist_dir}/${name}.zip.lck"
                : > "${dist_dir}/${name}.zip.ok"
            fi
        fi
    fi

    for ((attempt = 1; attempt <= INSTALL_RETRIES; attempt++)); do
        # An attempt that downloaded and then failed leaves the distribution for the next one to reuse, so a
        # download is looked for in every attempt's output, not only the last.
        if output="$(cd "${GRADLE_PROJECT_DIR}" && ./gradlew --version 2>&1)"; then
            all_output="${all_output}${output}"$'\n'
            break
        fi
        all_output="${all_output}${output}"$'\n'
        echo "./gradlew --version failed on attempt ${attempt}: ${output}" >&2
        if ((attempt == INSTALL_RETRIES)); then
            fail "the Gradle wrapper could not start after ${INSTALL_RETRIES} attempts"
        fi
        sleep "${INSTALL_RETRY_DELAY}"
    done

    if grep -q '^Downloading ' <<< "${all_output}"; then
        gradle_source="downloaded"
        downloaded=true
    else
        gradle_source="image"
    fi
    emit_output gradle_version "${version}"
    emit_output gradle_source "${gradle_source}"
    add_row "Gradle" "${version} (wrapper)" "${version}" "${gradle_source}"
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
        echo "### ${SUMMARY_TITLE}"
        echo
        echo "| Toolchain | Expected | Used | Source |"
        echo "|---|---|---|---|"
        printf '%s' "${summary_rows}"
        echo
        if [[ "${downloaded}" == "true" ]]; then
            echo "> **Something was downloaded** because the image does not ship the expected version. Review whether the expected version should be bumped, and test accordingly."
        fi
    } >> "${GITHUB_STEP_SUMMARY}"
}

main() {
    require_keys
    load_expectations

    if want ndk || want build-tools || want platform; then
        ANDROID_HOME="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-}}"
        [[ -n "${ANDROID_HOME}" && -d "${ANDROID_HOME}" ]] || fail "ANDROID_HOME is not set to an existing directory"
        SDKMANAGER="${SDKMANAGER:-${ANDROID_HOME}/cmdline-tools/latest/bin/sdkmanager}"
    fi

    want ndk && resolve_ndk
    want build-tools && resolve_build_tools
    want platform && resolve_platform
    want java && resolve_java
    want node && resolve_node
    want ruby && resolve_ruby
    want gradle && resolve_gradle

    if [[ "${downloaded}" == "true" ]]; then
        echo "::warning::A toolchain was downloaded because the runner image does not ship the expected version. Review whether to bump the expected version, and test accordingly."
    fi

    emit_output toolchain_downloaded "${downloaded}"
    write_log_table
    write_summary

    echo "Toolchain resolved: ${COMPONENTS}"
}

main "$@"
