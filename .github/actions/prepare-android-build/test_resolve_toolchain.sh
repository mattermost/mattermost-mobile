#!/usr/bin/env bash
#
# Tests for resolve_toolchain.sh against a fake Android SDK and a fake sdkmanager.
# Run: toolchain/test_resolve_toolchain.sh

set -uo pipefail

script_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
resolver="${script_dir}/resolve_toolchain.sh"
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

# A fake sdkmanager: installs the package into the fake SDK, failing the first FAKE_FAIL_FIRST calls
# (and leaving a partial directory behind, like a truncated download).
write_fake_sdkmanager() {
    cat > "${work}/sdkmanager" <<'EOF'
#!/usr/bin/env bash
set -eu
package="${*: -1}"
calls_file="${FAKE_CALLS_FILE}"
echo "${package}" >> "${calls_file}"
calls="$(wc -l < "${calls_file}" | tr -d ' ')"
case "${package}" in
    ndk\;*) target="${ANDROID_HOME}/ndk/${package#ndk;}" ;;
    build-tools\;*) target="${ANDROID_HOME}/build-tools/${package#build-tools;}" ;;
    platforms\;*) target="${ANDROID_HOME}/platforms/${package#platforms;}" ;;
    *) exit 2 ;;
esac
if [[ "${calls}" -le "${FAKE_FAIL_FIRST:-0}" ]]; then
    mkdir -p "${target}"
    touch "${target}/partial"
    exit 1
fi
mkdir -p "${target}"
EOF
    chmod +x "${work}/sdkmanager"
}

# A fake Gradle wrapper: fails its first FAKE_GRADLEW_FAIL_FIRST runs, prints "Downloading" unless the wrapper's
# distribution directory was seeded, then the version.
write_fake_gradlew() {
    cat > "${work}/gradlew" <<'FAKE'
#!/usr/bin/env bash
set -eu
if [[ -n "${FAKE_GRADLEW_FAIL_FIRST:-}" ]]; then
    runs_file="${FAKE_GRADLEW_RUNS_FILE}"
    echo run >> "${runs_file}"
    if [[ "$(wc -l < "${runs_file}" | tr -d ' ')" -le "${FAKE_GRADLEW_FAIL_FIRST}" ]]; then
        if [[ -n "${FAKE_GRADLEW_DOWNLOAD_BEFORE_FAILING:-}" ]]; then
            echo "Downloading https://services.gradle.org/distributions/gradle-9.9.4-all.zip"
        fi
        echo "Exception in thread main: connection reset" >&2
        exit 1
    fi
fi
seeded="$(ls "${GRADLE_USER_HOME}"/wrapper/dists/gradle-9.9.4-all/*/gradle-9.9.4-all.zip.ok 2>/dev/null | head -n 1 || true)"
if [[ -z "${seeded}" ]]; then
    echo "Downloading https://services.gradle.org/distributions/gradle-9.9.4-all.zip"
fi
echo "Gradle 9.9.4"
FAKE
    chmod +x "${work}/gradlew"
}

# The Java major the expectations file asks for; the cases put their JDK where the resolver looks for it.
java_major="$(sed -n 's/^JAVA_MAJOR=//p' "${script_dir}/toolchain-expectations.conf")"
java_var="JAVA_HOME_${java_major}_X64"

# new_case: a fresh SDK with the expected toolchains on it, and clean outputs.
new_case() {
    case_dir="$(mktemp -d "${work}/case.XXXXXX")"
    export ANDROID_HOME="${case_dir}/sdk"
    mkdir -p "${ANDROID_HOME}/ndk/27.3.13750724" "${ANDROID_HOME}/build-tools/36.1.0" \
        "${ANDROID_HOME}/build-tools/36.0.0" "${ANDROID_HOME}/platforms/android-36" "${case_dir}/jdk"
    # Hosted images export JAVA_HOME_<major>_X64 for every JDK they ship; only the case's own may be set.
    unset JAVA_HOME_8_X64 JAVA_HOME_11_X64 JAVA_HOME_17_X64 JAVA_HOME_21_X64 JAVA_HOME_25_X64
    export "${java_var}=${case_dir}/jdk"
    export SDKMANAGER="${work}/sdkmanager"
    export FAKE_CALLS_FILE="${case_dir}/sdkmanager_calls"
    : > "${FAKE_CALLS_FILE}"
    unset FAKE_FAIL_FIRST NDK_MAJOR NDK_FALLBACK BUILD_TOOLS_VERSION BUILD_TOOLS_FALLBACK PLATFORM_API JAVA_MAJOR
    # Node 26 cached on the runner and wanted by .nvmrc; Gradle 9.9.4 on the image and in the wrapper.
    export RUNNER_TOOL_CACHE="${case_dir}/toolcache"
    mkdir -p "${RUNNER_TOOL_CACHE}/node/26.15.0" "${RUNNER_TOOL_CACHE}/Ruby/3.4.13"
    export RUBY_VERSION_FILE="${case_dir}/ruby-version"
    echo 3.4.9 > "${RUBY_VERSION_FILE}"
    unset REWRITE_VERSION_FILES
    export NVMRC_FILE="${case_dir}/nvmrc"
    echo 26 > "${NVMRC_FILE}"
    export GRADLE_PROJECT_DIR="${case_dir}/android"
    mkdir -p "${GRADLE_PROJECT_DIR}/gradle/wrapper"
    echo 'distributionUrl=https\://services.gradle.org/distributions/gradle-9.9.4-all.zip' > "${GRADLE_PROJECT_DIR}/gradle/wrapper/gradle-wrapper.properties"
    cp "${work}/gradlew" "${GRADLE_PROJECT_DIR}/gradlew"
    export GRADLE_USER_HOME="${case_dir}/gradle_home"
    export GRADLE_HOME="${case_dir}/image/gradle-9.9.4"
    mkdir -p "${GRADLE_HOME}/lib" "${GRADLE_HOME}/bin"
    : > "${GRADLE_HOME}/bin/gradle"
    chmod +x "${GRADLE_HOME}/bin/gradle"
    export FAKE_GRADLEW_RUNS_FILE="${case_dir}/gradlew_runs"
    unset FAKE_GRADLEW_FAIL_FIRST FAKE_GRADLEW_DOWNLOAD_BEFORE_FAILING
    # Gradle is not in the default components; the cases that exercise it ask for it.
    export TOOLCHAIN_COMPONENTS="ndk build-tools platform java node ruby gradle"
    export INSTALL_RETRY_DELAY=0
    export INSTALL_RETRIES=3
    export EXPECTATIONS_FILE="${script_dir}/toolchain-expectations.conf"
    out="${case_dir}/output"
    export GITHUB_OUTPUT="${out}"
    export GITHUB_ENV="${case_dir}/env"
    export GITHUB_PATH="${case_dir}/path"
    export GITHUB_STEP_SUMMARY="${case_dir}/summary"
    : > "${out}"
    : > "${GITHUB_ENV}"
    : > "${GITHUB_PATH}"
    : > "${GITHUB_STEP_SUMMARY}"
}

run_resolver() {
    "${resolver}" > "${case_dir}/log" 2>&1
    status=$?
}

calls() {
    wc -l < "${FAKE_CALLS_FILE}" | tr -d ' '
}

write_fake_sdkmanager
write_fake_gradlew

echo "== everything on the image"
new_case
run_resolver
check "exits 0" 0 "${status}"
check "uses the image NDK" "27.3.13750724 image" "$(output_value ndk_version) $(output_value ndk_source)"
check "uses the image build-tools 36.1.x, not 36.0.0" "36.1.0 image" "$(output_value build_tools_version) $(output_value build_tools_source)"
check "uses the image platform" "image" "$(output_value platform_source)"
check "prints the table to the log" "1" "$(grep -c '^| NDK | 27.x | 27.3.13750724 | image |' "${case_dir}/log")"
check "uses the image Java" "image" "$(output_value java_source)"
check "uses the image Ruby, of the same minor as the pin" "image" "$(output_value ruby_source)"
check "leaves .ruby-version as it was" "3.4.9" "$(cat "${RUBY_VERSION_FILE}")"
check "downloads nothing" 0 "$(calls)"
check "flags no download" "false" "$(output_value toolchain_downloaded)"
check "hands the NDK to Gradle" "1" "$(grep -c '^ORG_GRADLE_PROJECT_ndkVersion=27.3.13750724$' "${GITHUB_ENV}")"
check "hands the build-tools to Gradle" "1" "$(grep -c '^ORG_GRADLE_PROJECT_buildToolsVersion=36.1.0$' "${GITHUB_ENV}")"
check "selects the image JDK" "1" "$(grep -c "^JAVA_HOME=${!java_var}\$" "${GITHUB_ENV}")"

echo "== highest NDK of the expected major wins"
new_case
mkdir -p "${ANDROID_HOME}/ndk/27.1.12297006" "${ANDROID_HOME}/ndk/27.10.1" "${ANDROID_HOME}/ndk/28.0.1"
run_resolver
check "picks 27.10.1" "27.10.1" "$(output_value ndk_version)"

echo "== NDK major missing on the image"
new_case
rm -rf "${ANDROID_HOME}/ndk/27.3.13750724"
mkdir -p "${ANDROID_HOME}/ndk/29.0.14206865"
run_resolver
check "exits 0" 0 "${status}"
check "installs the fallback" "ndk;27.3.13750724" "$(head -n 1 "${FAKE_CALLS_FILE}")"
check "uses the fallback and says it was downloaded" "27.3.13750724 downloaded" "$(output_value ndk_version) $(output_value ndk_source)"
check "flags the download" "true" "$(output_value toolchain_downloaded)"
check "warns in the log" "1" "$(grep -c '^::warning::A toolchain was downloaded' "${case_dir}/log")"
check "writes the download to the summary" "1" "$(grep -c 'Something was downloaded' "${GITHUB_STEP_SUMMARY}")"

echo "== build-tools minor missing on the image"
new_case
rm -rf "${ANDROID_HOME}/build-tools/36.1.0"
run_resolver
check "installs 36.1.0 and does not accept 36.0.0" "build-tools;36.1.0" "$(head -n 1 "${FAKE_CALLS_FILE}")"
check "reports build-tools downloaded" "36.1.0 downloaded" "$(output_value build_tools_version) $(output_value build_tools_source)"

echo "== platform missing on the image"
new_case
rm -rf "${ANDROID_HOME}/platforms/android-36"
run_resolver
check "installs the platform" "platforms;android-36" "$(head -n 1 "${FAKE_CALLS_FILE}")"

echo "== install fails twice, then succeeds"
new_case
rm -rf "${ANDROID_HOME}/ndk/27.3.13750724"
export FAKE_FAIL_FIRST=2
run_resolver
check "exits 0" 0 "${status}"
check "tries three times" 3 "$(calls)"
check "removes the partial download" "no" "$([[ -e "${ANDROID_HOME}/ndk/27.3.13750724/partial" ]] && echo yes || echo no)"
check "ends up downloaded" "downloaded" "$(output_value ndk_source)"

echo "== install always fails"
new_case
rm -rf "${ANDROID_HOME}/ndk/27.3.13750724"
export FAKE_FAIL_FIRST=99
run_resolver
check "fails the job" 1 "${status}"
check "tries every attempt" 3 "$(calls)"
check "says why" "1" "$(grep -c 'could not install ndk;27.3.13750724 after 3 attempts' "${case_dir}/log")"

echo "== no JDK of the expected major"
new_case
unset "${java_var}"
run_resolver
check "asks for setup-java" "downloaded" "$(output_value java_source)"
check "names the Java major to install" "${java_major}" "$(output_value java_major)"
check "flags the download" "true" "$(output_value toolchain_downloaded)"

echo "== Java major comes from the expectations"
new_case
export JAVA_MAJOR=99
run_resolver
check "asks for setup-java for the expected major, not the default" "downloaded 99" "$(output_value java_source) $(output_value java_major)"

echo "== Gradle is left out by default"
new_case
unset TOOLCHAIN_COMPONENTS
export FAKE_GRADLEW_FAIL_FIRST=99
run_resolver
check "does not run the wrapper, so a failing one does not matter" "0" "${status}"
check "reports no Gradle source" "" "$(output_value gradle_source)"
unset FAKE_GRADLEW_FAIL_FIRST

echo "== Gradle on the image is the wrapper's version"
new_case
run_resolver
check "seeds the wrapper and does not download" "image 9.9.4" "$(output_value gradle_source) $(output_value gradle_version)"
check "links the image's Gradle into the wrapper's distribution" "1" "$(find "${GRADLE_USER_HOME}/wrapper/dists/gradle-9.9.4-all" -maxdepth 2 -name 'gradle-9.9.4' -type l | wc -l | tr -d ' ')"
check "uses the wrapper's hash directory" "80b3y5cru5pzbhqdexk67x7r9" "$(basename "$(dirname "$(find "${GRADLE_USER_HOME}/wrapper/dists/gradle-9.9.4-all" -name '*.ok')")")"

echo "== Gradle on the image is another version"
new_case
mv "${GRADLE_HOME}" "${case_dir}/image/gradle-9.9.3"
export GRADLE_HOME="${case_dir}/image/gradle-9.9.3"
run_resolver
check "does not seed, so the wrapper downloads" "downloaded" "$(output_value gradle_source)"
check "flags the download" "true" "$(output_value toolchain_downloaded)"

echo "== Gradle wrapper fails twice, then starts"
new_case
export FAKE_GRADLEW_FAIL_FIRST=2
run_resolver
check "retries and succeeds" "0 image" "${status} $(output_value gradle_source)"

echo "== Gradle wrapper downloads, fails, and the retry reuses the download"
new_case
export FAKE_GRADLEW_FAIL_FIRST=1
export FAKE_GRADLEW_DOWNLOAD_BEFORE_FAILING=1
run_resolver
check "still reports the download" "0 downloaded true" "${status} $(output_value gradle_source) $(output_value toolchain_downloaded)"

echo "== Gradle wrapper never starts"
new_case
export FAKE_GRADLEW_FAIL_FIRST=99
run_resolver
check "fails the job" 1 "${status}"

echo "== Ruby"
new_case
echo 3.5.1 > "${RUBY_VERSION_FILE}"
run_resolver
check "minor not cached is downloaded and flagged" "downloaded true" "$(output_value ruby_source) $(output_value toolchain_downloaded)"
new_case
echo ruby-3.4.9 > "${RUBY_VERSION_FILE}"
run_resolver
check "accepts the ruby- prefix" "image" "$(output_value ruby_source)"
new_case
echo jruby-9.4.0 > "${RUBY_VERSION_FILE}"
run_resolver
check "an implementation that is not Ruby is not checked or flagged" "unchecked false" "$(output_value ruby_source) $(output_value toolchain_downloaded)"
new_case
rm -f "${RUBY_VERSION_FILE}"
run_resolver
check "a missing file is not checked or flagged" "unchecked false" "$(output_value ruby_source) $(output_value toolchain_downloaded)"

echo "== Rewriting the version files"
new_case
export REWRITE_VERSION_FILES=1
echo 26.15.0 > "${NVMRC_FILE}"
run_resolver
check ".ruby-version names the cached version of its minor" "3.4.13" "$(cat "${RUBY_VERSION_FILE}")"
check ".nvmrc becomes its major" "26" "$(cat "${NVMRC_FILE}")"
check "both come from the image" "image image" "$(output_value node_source) $(output_value ruby_source)"
new_case
export REWRITE_VERSION_FILES=1
echo 'lts/*' > "${NVMRC_FILE}"
run_resolver
check "a Node alias is left as it was" "lts/*" "$(cat "${NVMRC_FILE}")"

echo "== Rewriting keeps the exact pin when the tool-cache lacks the version"
new_case
export REWRITE_VERSION_FILES=1
echo 3.5.1 > "${RUBY_VERSION_FILE}"
echo 28.1.0 > "${NVMRC_FILE}"
run_resolver
check ".ruby-version keeps its patch" "3.5.1" "$(cat "${RUBY_VERSION_FILE}")"
check ".nvmrc keeps its patch" "28.1.0" "$(cat "${NVMRC_FILE}")"
check "both are flagged as downloads" "downloaded downloaded true" "$(output_value ruby_source) $(output_value node_source) $(output_value toolchain_downloaded)"

echo "== Node"
new_case
run_resolver
check "major cached on the runner" "image" "$(output_value node_source)"
new_case
echo 28 > "${NVMRC_FILE}"
run_resolver
check "major not cached is downloaded and flagged" "downloaded true" "$(output_value node_source) $(output_value toolchain_downloaded)"
new_case
echo 26.15.0 > "${NVMRC_FILE}"
run_resolver
check "exact version cached" "image" "$(output_value node_source)"
new_case
echo 26.14.0 > "${NVMRC_FILE}"
run_resolver
check "exact version not cached is downloaded" "downloaded" "$(output_value node_source)"
new_case
echo 'lts/*' > "${NVMRC_FILE}"
run_resolver
check "an alias is not checked and not flagged" "unchecked false" "$(output_value node_source) $(output_value toolchain_downloaded)"

echo "== only Node and Java (a job that runs a prebuilt app)"
new_case
unset ANDROID_HOME
rm -rf "${GRADLE_PROJECT_DIR}"
grep -vE '^(NDK|BUILD_TOOLS|PLATFORM)' "${EXPECTATIONS_FILE}" > "${case_dir}/expectations.conf"
export EXPECTATIONS_FILE="${case_dir}/expectations.conf"
export TOOLCHAIN_COMPONENTS="node java"
run_resolver
check "needs no Android SDK, Gradle or their expectations" "0" "${status}"
check "resolves Node and Java from the image" "image image" "$(output_value node_source) $(output_value java_source)"
check "does not resolve the SDK or Gradle" "" "$(output_value ndk_source)$(output_value gradle_source)"
unset TOOLCHAIN_COMPONENTS

echo "== a wanted component's expectation is still required"
new_case
grep -v '^JAVA_MAJOR=' "${EXPECTATIONS_FILE}" > "${case_dir}/expectations.conf"
export EXPECTATIONS_FILE="${case_dir}/expectations.conf"
export TOOLCHAIN_COMPONENTS="node java"
run_resolver
check "fails without JAVA_MAJOR" 1 "${status}"
unset TOOLCHAIN_COMPONENTS

echo "== environment overrides the expectations file"
new_case
export NDK_MAJOR=99
export NDK_FALLBACK=27.1.12297006
run_resolver
check "installs the overridden fallback" "ndk;27.1.12297006" "$(head -n 1 "${FAKE_CALLS_FILE}")"

echo "== summary title"
new_case
SUMMARY_TITLE="Node and Ruby" TOOLCHAIN_COMPONENTS="node ruby" run_resolver
check "titles the summary as asked" "1" "$(grep -c '^### Node and Ruby$' "${GITHUB_STEP_SUMMARY}")"
run_resolver
check "titles it Android toolchain by default" "1" "$(grep -c '^### Android toolchain$' "${GITHUB_STEP_SUMMARY}")"

echo "== missing expectation"
new_case
grep -v '^NDK_MAJOR=' "${EXPECTATIONS_FILE}" > "${case_dir}/expectations.env"
export EXPECTATIONS_FILE="${case_dir}/expectations.env"
run_resolver
check "fails the job" 1 "${status}"

echo
echo "${checks} checks, ${failures} failed"
[[ "${failures}" -eq 0 ]]
