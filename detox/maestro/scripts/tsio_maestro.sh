#!/usr/bin/env bash
# Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
# See LICENSE.txt for license information.
#
# The `maestro` a Mobile v2 Maestro worker's Test System IO dispatch-run invokes (e2e-maestro-template-v2.yml).
#
# dispatch-run (framework maestro) leases one flow at a time and runs, from detox/maestro,
#   maestro test [--device ID] [--platform P] --env K=V... --format junit --output XML --test-output-dir DIR \
#     [--debug-output DIR] --flatten-debug-output FLOW
# then reports XML's results and the screenshots under DIR. Test System IO has no per-flow hook, so the workflow puts a
# `maestro` that runs `tsio_maestro.sh "$@"` first on PATH, and per flow this script, as `tsio_maestro.sh test ...`:
#   1. confirms a config restore an earlier flow on this worker left pending (a flow killed at dispatch-run's
#      maestro-timeout-ms never restores); while it is unconfirmed, the flow does not run
#   2. resets the app: on iOS reinstalls it (reset_ios_app.sh), so the flows skip clearState's racy reinstall
#   3. patches the server config a config-gated flow needs (config_for_flow) and waits until the client config serves
#      it, with CONFIG_CONFIRM_TIMED_OUT_WRITE=1 so a timed-out patch cannot land after the restore
#   4. runs the real Maestro with dispatch-run's arguments, adding only --debug-output beside XML when
#      dispatch-run does not pass it
#   5. restores that config, also with CONFIG_CONFIRM_TIMED_OUT_WRITE=1 so a timed-out save cannot land after the next
#      flow's patch; the pending marker stays until a restore is confirmed
#   6. replaces the seeded secrets in everything Maestro wrote, before dispatch-run reads or uploads it; when it
#      cannot, it removes the flow's output, so Test System IO reports the flow interrupted
# A flow that does not run leaves no JUnit, which Test System IO reports as interrupted; the reason is in the job log.
# Each worker owns its server, so a flow's config only has to be restored before that worker's next flow.
#
# Usage:
#   tsio_maestro.sh env --platform ios|android
#       dispatch-run's maestro-env, KEY=VALUE per line: the seed's values and the CI settings the flows read
#   tsio_maestro.sh test <maestro test arguments, as above>
#   tsio_maestro.sh restore
#       Confirms a pending restore, for the worker's last step; fails while one is unconfirmed.
#
# Environment:
#   MAESTRO_TSIO_STATE_DIR — holds the pending-restore marker across invocations (default $RUNNER_TEMP/maestro-tsio)
#   MAESTRO_TEST_ENV_FILE  — the seed's env file (default detox/maestro/.maestro-test-env.sh)
#   MAESTRO_BIN            — the real Maestro (default ~/.maestro/bin/maestro)
#   MAESTRO_APP_ID         — default com.mattermost.rnbeta

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/../../.." && pwd)"
ACCOUNT_FLOWS=detox/maestro/flows/account
STATE_DIR="${MAESTRO_TSIO_STATE_DIR:-${RUNNER_TEMP:-${TMPDIR:-/tmp}}/maestro-tsio}"
MARKER="$STATE_DIR/pending-restore"
ENV_FILE="${MAESTRO_TEST_ENV_FILE:-$REPO_ROOT/detox/maestro/.maestro-test-env.sh}"
MAESTRO_BIN="${MAESTRO_BIN:-$HOME/.maestro/bin/maestro}"
MAESTRO_APP_ID="${MAESTRO_APP_ID:-com.mattermost.rnbeta}"
REDACTED_SECRETS="ADMIN_TOKEN TEST_USER_PASSWORD SYNC_TOKEN"
# The simulator and emulator timezone the workflow sets for flows/timezone.
SIMULATOR_TIMEZONE=America/New_York

usage() {
  echo "usage: $0 env --platform ios|android | test <maestro test arguments> | restore" >&2
  exit 2
}

# Sets CFG_KEY, CFG_VALUE and CFG_PATCH (what the flow needs, and the client config value that proves it is in force)
# and CFG_RESTORE_VALUE and CFG_RESTORE_PATCH (the baseline). Fails for a flow that needs no config of its own.
config_for_flow() {
  local flow=$1 platform=$2
  CFG_PRE_FLOW=""
  case "$flow" in
    "$ACCOUNT_FLOWS/attach_logs_disabled_when_download_logs_off.yml")
      # The flow sets the same value in its own onFlowStart (fixtures/set_allow_download_logs.js); this confirms the
      # client config serves it, since an installation that owns the key answers 200 and keeps its own value.
      CFG_KEY=AllowDownloadLogs
      CFG_VALUE="false"
      CFG_PATCH='{"SupportSettings":{"AllowDownloadLogs":false}}'
      CFG_RESTORE_VALUE=true
      CFG_RESTORE_PATCH='{"SupportSettings":{"AllowDownloadLogs":true}}'
      ;;
    "$ACCOUNT_FLOWS/report_problem_action.yml")
      # iOS only, as on the v1 lane: the default paid-tier path opens the native mail composer, which cannot open on
      # iOS simulators (no Mail accounts); the link variant opens the report URL in the browser instead.
      [[ "$platform" == ios ]] || return 1
      CFG_KEY=ReportAProblemType
      CFG_VALUE="link"
      CFG_PATCH='{"SupportSettings":{"ReportAProblemType":"link"}}'
      CFG_RESTORE_VALUE=default
      CFG_RESTORE_PATCH='{"SupportSettings":{"ReportAProblemType":"default"}}'
      ;;
    "$ACCOUNT_FLOWS/report_problem_link_mode.yml")
      CFG_KEY=ReportAProblemType
      CFG_VALUE="link"
      CFG_PATCH='{"SupportSettings":{"ReportAProblemType":"link","ReportAProblemLink":"https://mattermost.com/pl/report_a_problem_licensed"}}'
      CFG_RESTORE_VALUE=default
      CFG_RESTORE_PATCH='{"SupportSettings":{"ReportAProblemType":"default"}}'
      ;;
    "$ACCOUNT_FLOWS/report_problem_mail_mode.yml")
      # The server rejects ReportAProblemType=email without a valid ReportAProblemMail (model/config.go IsValid).
      CFG_KEY=ReportAProblemType
      CFG_VALUE="email"
      CFG_PATCH='{"SupportSettings":{"ReportAProblemType":"email","ReportAProblemMail":"e2e-report-a-problem@example.com"}}'
      CFG_RESTORE_VALUE=default
      CFG_RESTORE_PATCH='{"SupportSettings":{"ReportAProblemType":"default"}}'
      # A cleared Gmail opens on its first-run onboarding, which the flow expects.
      CFG_PRE_FLOW=clear_gmail
      ;;
    *) return 1 ;;
  esac
}

clear_gmail() {
  echo "==> Clearing Gmail so the flow hits its first-run onboarding"
  adb shell pm clear com.google.android.gm || true
}

load_env() {
  [[ -f "$ENV_FILE" ]] || return 1
  set -a
  # shellcheck disable=SC1090 # written by fixtures/seed.ts on this worker
  source "$ENV_FILE"
  set +a
}

# ---- env -----------------------------------------------------------------------------------------------------------

# The --env run_ci_batches.sh passes a batch, but MAESTRO_APP_RESET_BY_RUNNER, which `test` adds once it has reset the
# app.
print_env() {
  [[ "${1:-}" == --platform && ( "${2:-}" == ios || "${2:-}" == android ) ]] || usage
  load_env || { echo "::error::${ENV_FILE} is missing: run fixtures/seed.ts first" >&2; exit 1; }
  # shellcheck source=detox/maestro/lib/timezone_region.sh
  source "$REPO_ROOT/detox/maestro/lib/timezone_region.sh"
  local name
  for name in SITE_1_URL TEST_USER_EMAIL TEST_USER_PASSWORD TEST_CHANNEL_NAME TEST_CHANNEL_ID TEST_TEAM_NAME ADMIN_TOKEN SYNC_TOKEN; do
    printf '%s=%s\n' "$name" "${!name:-}"
  done
  printf '%s=%s\n' MAESTRO_APP_ID "$MAESTRO_APP_ID" MAESTRO_CI true SIMULATOR_TIMEZONE "$SIMULATOR_TIMEZONE" \
    EXPECTED_TIMEZONE_REGION "$(timezone_region_from_iana "$SIMULATOR_TIMEZONE")"
}

# ---- test ----------------------------------------------------------------------------------------------------------

# Confirms the marker's restore. Exit 3 from apply_client_config_value.sh means the installation owns the key, so
# there is nothing to restore; exit 4 means a restore timed out and no later patch completed, so its save may still
# land after the next patch.
restore_pending() {
  [[ -f "$MARKER" ]] || return 0
  local key value patch rc=0
  {
    IFS= read -r key
    IFS= read -r value
    IFS= read -r patch
  } < "$MARKER"
  CONFIG_CONFIRM_TIMED_OUT_WRITE=1 bash "$SCRIPT_DIR/apply_client_config_value.sh" \
    "$SITE_1_URL" "$ADMIN_TOKEN" "$patch" "$key" "$value" > /dev/null || rc=$?
  case "$rc" in
    0) echo "==> Restored ${key}=${value}" ;;
    3) echo "==> ${key} is owned by this installation; nothing to restore" ;;
    4)
      echo "::error::${key}=${value} is unconfirmed: the restore timed out and its save may still land"
      return 1
      ;;
    *)
      echo "::error::${key}=${value} could not be restored"
      return 1
      ;;
  esac
  rm -f "$MARKER"
}

# What run_ci_batches.sh does before each batch: a fresh iOS install, and on Android no browser or app left running.
reset_app() {
  if [[ "$PLATFORM" == ios && -n "$DEVICE" ]]; then
    echo "==> Reinstalling $MAESTRO_APP_ID for a clean state"
    bash "$SCRIPT_DIR/reset_ios_app.sh" "$DEVICE" "$MAESTRO_APP_ID" || return 1
    EXTRA_ARGS+=(--env MAESTRO_APP_RESET_BY_RUNNER=true)
  elif [[ "$PLATFORM" == android ]] && command -v adb > /dev/null 2>&1; then
    adb shell am force-stop com.android.chrome 2> /dev/null || true
    adb shell am force-stop "$MAESTRO_APP_ID" 2> /dev/null || true
    adb reverse tcp:8081 tcp:8081 2> /dev/null || true
  fi
  return 0
}

# What the workflow's redaction does to build/ before its upload, here before dispatch-run reads or uploads anything.
# A value under 8 characters is refused: replacing a short common string would corrupt unrelated files.
redact_outputs() {
  local name value list status files file
  for name in $REDACTED_SECRETS; do
    value="${!name:-}"
    [[ -n "$value" ]] || continue
    if ((${#value} < 8)); then
      echo "::error::${name} is shorter than 8 characters, too short to redact safely"
      return 1
    fi
    list=$(mktemp)
    status=0
    grep -rlF --null -e "$value" "${OUTPUTS[@]}" > "$list" 2> /dev/null || status=$?
    if ((status > 1)); then
      rm -f "$list"
      echo "::error::could not scan this flow's output for ${name}"
      return 1
    fi
    files=()
    while IFS= read -r -d '' file; do files+=("$file"); done < "$list"
    rm -f "$list"
    if ((${#files[@]})); then
      REDACT_VALUE="$value" perl -pi -e 's/\Q$ENV{REDACT_VALUE}\E/[REDACTED]/g' "${files[@]}"
    fi
    status=0
    grep -rqF -e "$value" "${OUTPUTS[@]}" 2> /dev/null || status=$?
    if ((status != 1)); then
      echo "::error::${name} is still in this flow's output after redaction"
      return 1
    fi
  done
}

run_test() {
  local args=("$@") out="" dir="" debug_dir="" flow="" i
  DEVICE=""
  PLATFORM=""
  for ((i = 0; i < ${#args[@]}; i++)); do
    case "${args[$i]}" in
      --device) DEVICE="${args[$((i + 1))]:-}"; i=$((i + 1)) ;;
      --platform) PLATFORM="${args[$((i + 1))]:-}"; i=$((i + 1)) ;;
      --output) out="${args[$((i + 1))]:-}"; i=$((i + 1)) ;;
      --test-output-dir) dir="${args[$((i + 1))]:-}"; i=$((i + 1)) ;;
      --debug-output) debug_dir="${args[$((i + 1))]:-}"; i=$((i + 1)) ;;
      --env | --format) i=$((i + 1)) ;;
      -*) ;;
      *) flow="${args[$i]}" ;;
    esac
  done
  if [[ -z "$out" || -z "$dir" || -z "$flow" || "${args[$((${#args[@]} - 1))]}" != "$flow" ]]; then
    echo "::error::expected dispatch-run's maestro arguments, ending in one flow; got: ${args[*]}" >&2
    exit 2
  fi
  case "$PLATFORM" in
    ios | android) ;;
    *) echo "::error::--platform must be ios or android; got '${PLATFORM}'" >&2; exit 2 ;;
  esac
  local repo_flow
  repo_flow="$(cd "$(dirname "$flow")" && pwd)/$(basename "$flow")"
  repo_flow="${repo_flow#"$REPO_ROOT"/}"
  local debug_args=()
  if [[ -z "$debug_dir" ]]; then
    debug_dir="$(dirname "$out")/debug"
    debug_args=(--debug-output "$debug_dir")
  fi
  OUTPUTS=("$(dirname "$out")")
  [[ "$dir" == "${OUTPUTS[0]}/"* ]] || OUTPUTS+=("$dir")
  [[ "$debug_dir" == "${OUTPUTS[0]}/"* ]] || OUTPUTS+=("$debug_dir")
  mkdir -p "$STATE_DIR" "$debug_dir"

  load_env || { echo "::error::Not run: ${ENV_FILE} is missing, so the seed never ran on this worker"; exit 1; }
  if ! restore_pending; then
    echo "::error::Not run: an earlier flow on this worker left its config unrestored, and the restore is still unconfirmed, so ${repo_flow} would not run on the baseline"
    exit 1
  fi

  EXTRA_ARGS=()
  if ! reset_app; then
    echo "::error::Not run: could not reset $MAESTRO_APP_ID for ${repo_flow}"
    exit 1
  fi

  local gated=false rc=0 patch_rc=0
  if config_for_flow "$repo_flow" "$PLATFORM"; then
    gated=true
    printf '%s\n%s\n%s\n' "$CFG_KEY" "$CFG_RESTORE_VALUE" "$CFG_RESTORE_PATCH" > "$MARKER"
    echo "==> Patching SupportSettings.${CFG_KEY}=${CFG_VALUE} on ${SITE_1_URL} for ${repo_flow}"
    CONFIG_CONFIRM_TIMED_OUT_WRITE=1 bash "$SCRIPT_DIR/apply_client_config_value.sh" \
      "$SITE_1_URL" "$ADMIN_TOKEN" "$CFG_PATCH" "$CFG_KEY" "$CFG_VALUE" || patch_rc=$?
    if ((patch_rc == 3)); then
      echo "::error::Not run: ${CFG_KEY}=${CFG_VALUE} is not writable on this server (set by environment variable)"
    elif ((patch_rc == 4)); then
      echo "::error::Not run: ${CFG_KEY}=${CFG_VALUE} is unconfirmed: the patch timed out and its save may still land"
    elif ((patch_rc != 0)); then
      echo "::error::Not run: ${CFG_KEY}=${CFG_VALUE} never reached the client config"
    fi
    if ((patch_rc == 0)) && [[ -n "$CFG_PRE_FLOW" ]]; then
      "$CFG_PRE_FLOW"
    fi
  fi

  if ((patch_rc == 0)); then
    "$MAESTRO_BIN" test "${args[@]:0:${#args[@]}-1}" "${EXTRA_ARGS[@]+"${EXTRA_ARGS[@]}"}" "${debug_args[@]+"${debug_args[@]}"}" "$flow" || rc=$?
  else
    rc=1
  fi

  if [[ "$gated" == true ]]; then
    # The marker stays when this fails, so the next flow confirms the restore before it runs.
    restore_pending || rc=1
  fi

  if ! redact_outputs; then
    echo "::error::Results withheld: a seeded secret could not be redacted from ${repo_flow}'s output"
    rm -rf "${OUTPUTS[@]}"
    rc=1
  fi
  exit "$rc"
}

run_restore() {
  [[ -f "$MARKER" ]] || { echo "==> No config restore pending"; return 0; }
  load_env || { echo "::error::a config restore is pending but ${ENV_FILE} is missing"; return 1; }
  restore_pending
}

case "${1:-}" in
  env) shift; print_env "$@" ;;
  test) shift; run_test "$@" ;;
  restore) shift; run_restore ;;
  *) usage ;;
esac
