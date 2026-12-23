#!/usr/bin/env bash
# Select the Xcode that matches the simulator OS under test, from the Xcodes installed on a GitHub macOS runner
# image (/Applications/Xcode_*.app). The image's default Xcode is not always the one that ships the runtime.
#
# Usage:  bash detox/scripts/select_xcode.sh ["iOS 27.2"]
# Input:  the OS as the first argument, else $DEVICE_OS_VERSION, else ios.simulator's os in detox/.detoxrc.json
# Match:  an Xcode whose iPhone Simulator SDK is exactly that version, else the newest Xcode with the same major
#         version (an iOS 18.6 runtime has no 18.6 SDK, but Xcode 16.4's 18.5 SDK drives it)
# Env:    XCODE_SELECT_DRY_RUN=1 prints the choice and changes nothing

set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
want="${1:-${DEVICE_OS_VERSION:-}}"
if [[ -z "$want" ]]; then
    want="$(jq -er '.devices["ios.simulator"].device.os' "$REPO_ROOT/detox/.detoxrc.json")"
fi
version="${want#iOS }"
major="${version%%.*}"
if [[ ! "$version" =~ ^[0-9]+(\.[0-9]+)*$ ]]; then
    echo "select_xcode: cannot read an iOS version from \"$want\"" >&2
    exit 1
fi

exact=""
same_major=""
# Newest Xcode first, so the first match of each kind is the newest.
while IFS= read -r app; do
    sdks="$(DEVELOPER_DIR="$app/Contents/Developer" xcodebuild -showsdks 2>/dev/null |
        grep -o 'iphonesimulator[0-9.]*' | sed 's/iphonesimulator//' || true)"
    [[ -n "$sdks" ]] || continue
    if [[ -z "$exact" ]] && grep -qx "$version" <<<"$sdks"; then
        exact="$app"
    fi
    if [[ -z "$same_major" ]] && grep -qE "^${major}\\." <<<"$sdks"; then
        same_major="$app"
    fi
done < <(ls -d /Applications/Xcode_*.app /Applications/Xcode.app 2>/dev/null | sort -rV)

chosen="${exact:-$same_major}"
if [[ -z "$chosen" ]]; then
    echo "select_xcode: no installed Xcode has an iPhone Simulator SDK for $want. Installed:" >&2
    ls -d /Applications/Xcode*.app >&2 || true
    exit 1
fi

echo "select_xcode: $want -> $chosen"
if [[ "${XCODE_SELECT_DRY_RUN:-}" == "1" ]]; then
    exit 0
fi
sudo xcode-select -s "$chosen/Contents/Developer"
xcodebuild -version
