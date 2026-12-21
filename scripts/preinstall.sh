#!/usr/bin/env bash

# Says what CI uses and warns when this machine's toolchain is older; it never blocks the install. Skipped in CI, where
# the runner is what CI uses.
if [[ "${CI:-}" != "true" ]]; then
    "$(dirname "${BASH_SOURCE[0]}")/check_toolchain.sh" || true
fi

function cocoapods() {
    echo "Installing Cocoapods"
    npm run ios-gems &> /dev/null || exit 1
}

if [[ "$OSTYPE" == "darwin"* ]]; then
  if !(gem list bundler -i --version 2.5.11) > /dev/null 2>&1; then
    echo "Installing Bundler"
    gem install bundler --version 2.5.11  || exit 1
  fi

  if !(gem list cocoapods -i --version 1.16.1) > /dev/null 2>&1; then
    cocoapods
  fi
fi