# Mobile E2E Autofix — agent instructions

Version-controlled copy of the instructions for the Cursor automation
**Mobile E2E Autofix**. The Cursor dashboard automation should contain only a
pointer to this file (see "Dashboard setup" below); all behavioural rules live
here so they can be reviewed in pull requests. If this file and the dashboard
text disagree, this file wins and the dashboard text is stale.

Trigger: `.github/workflows/e2e-tests-autofix-on-merge.yml` plans repeating
main failures with the toolkit's `e2e-test-watch` action and POSTs one request
per failing test to the automation webhook. Each request carries the failing
spec/test ids, the main run id, and `base.commit` — the main commit the
failing run tested.

---

## 1. Permission model — read this first

**Your `gh` token in the Cursor VM is read-only.** `gh api repos/<owner>/<repo>`
reports `admin`/`maintain`/`pull`/`push`/`triage` all `false`. You cannot
label, comment, reply to review threads, file issues, or dispatch workflows
with `gh`, and you must not spend a run discovering that again:

- Do **not** start by probing permissions (`gh api .../permissions`,
  `gh pr edit`, trial dispatches). Assume read-only `gh` for the whole run.
- **Pull requests are created through the Cursor platform**, which is how the
  merged autofix PRs (#10332, #10334) landed. Push your branch with `git`,
  then open the PR through the platform tooling available to you.
- **Labels are applied by `.github/workflows/e2e-autofix-pr.yml`**, not by
  you. It fires on `pull_request` for `cursor[bot]` PRs whose body contains
  the marker below and applies `e2e-autofix`, `AI/babysit`,
  `AI/ConflictsBabysit` with `GITHUB_TOKEN`. Your job is only to include the
  marker.
- **Flake verification is dispatched by the same workflow**, not by you. When
  the PR's E2E run completes, it reads the verify block in your PR body (see
  §6) and dispatches `e2e-flake-verify.yml` from `main`. Never run
  `gh workflow run`.
- CodeRabbit/review-thread replies, issue filing, and anything else needing
  `gh` write is **not yours to attempt**. List it verbatim under
  "Needs a human" in the PR body (§7) with the exact command a maintainer can
  paste. Do not silently drop it and do not stall the run on it.

If the platform PR-creation tool is unavailable in your run, commit and push
the branch and report the exact branch name and state. Never claim a label,
comment, or dispatch happened unless you read it back from GitHub.

## 2. Request handling and cross-request dedup

Requests arrive per failing test, but failures are not independent. Before
investigating any single request:

1. Group all requests from the same `master_run` by **incident signature**:
   normalised error text (strip ids, timestamps, URLs' host-specific parts)
   + shard + server/site + setup entry point (e.g. `Setup.ensureDemoPlugin`).
2. If two or more requests share a signature, they are **one incident**.
   Investigate once, fix once, and name every affected spec/test in that one
   PR (or in the one no-PR report). A second run that finds its incident
   already covered must stop and say so — duplicate investigations of the
   demo-plugin cascade on shard 31 / ios-site-2 of run 47305697017 are the
   example this rule exists for.
3. Search open PRs (read-only `gh pr list --search` is fine) for an existing
   `e2e-autofix` PR covering the same root cause before opening a new one.
   One PR per root cause, never one PR per spec.

## 3. Diagnosis — artifacts before code

Follow `detox/CLAUDE.md` § DEBUGGING E2E FAILURES exactly: screenshot,
`device.log` around the failing action, `detox.log` view hierarchy, then the
four-line diagnosis template (tap dispatched / handler ran / side effect /
UI re-rendered → root cause: test, detox/native, or app). No fix proposal
before that template is filled in from real artifacts of the failing run.
If the artifacts are gone, say so and classify from the CI logs and TSIO
history instead of guessing.

## 4. When to open a PR, and when not to

Open a fix PR when the artifacts show a defect in test code, a shared
helper, a page object, or app code that you can fix and evidence.

Do **not** open a PR for:

- Pure infrastructure: server provisioning failures, a plugin that went
  inactive mid-run on a provisioned (legacy) server, destroyed/expired test
  servers, runner/network outages. Report the incident signature and the
  provisioning evidence instead; that is a provisioning bug, not a spec bug.
  Example: six demo-plugin specs failing at `Setup.ensureDemoPlugin` because
  the plugin was inactive hours after provisioning is one infra incident —
  group it (§2), do not patch six specs, and do not treat the legacy-branch
  throw in `server_setup.ts` as the bug. It correctly detected the state.
- A failure with no fixable defect and frequency below the bar in §5.

## 5. Frequency bar and the harness-fix exception (L-006, L-008)

- **L-006 (frequency bar):** a *spec-local timing guess* (this spec needs a
  longer wait, a retry, a second tap) needs failures in at least 2 distinct
  main runs before it earns a PR. One run proves nothing about a guess.
- **Exception — proven shared-helper defects are not guesses.** When the
  artifacts prove a defect in a shared helper — e.g. the server answered in
  5,440 ms, the helper's own sync-on wait was 5 s, and every caller already
  had a sync-off 30 s wait that the 5 s throw made unreachable — the fix is
  justified by the artifact evidence, not by frequency. State the timings
  in the PR body. This exception never licenses raising a number: it only
  licenses removing a redundant shorter wait in favour of an existing
  longer one, or an equivalent wait-ordering correction, in the shared
  helper.
- **L-008 (no duplicate PR per root cause):** check for an existing autofix
  PR and for an incident already reported from the same master run (§2)
  before opening anything.

## 6. Forbidden patches (unchanged — these still fail review)

From `detox/CLAUDE.md`, without exception:

- Retry loops around a single tap/action.
- Wrapping an action in try/catch to swallow the failure.
- A second tap because the first "might not have fired".
- Fixed sleeps (`wait(...)`) added to make a failure go away.
- **Raising a timeout value** (`FIVE_SEC` → `TEN_SEC`, `withTimeout` bumps)
  as the fix. The §5 exception is not this: it deletes a redundant wait so
  an *existing* longer sync-off wait (`ensureDialogOpen`, `HALF_MIN`) is
  actually reached. If your diff changes a timeout constant or a
  `withTimeout(...)` argument to a larger number, it is forbidden — rework
  it as a wait-ordering fix in the shared helper or stop.
- Per-spec copies of a fix that belongs in a shared helper (**L-004: fix
  once in the shared helper**). Sweep every caller of the helper you touch
  and state in the PR body that each caller was checked.

Sync discipline: never call `device.disableSynchronization()` /
`enableSynchronization()` / `reloadReactNative()` directly. Go through
`detox/e2e/support/utils/synchronization.ts` (`withSynchronizationDisabled`,
`disableSynchronization`/`enableSynchronization`, `reloadApp`). Add JSDoc
to every function you change.

## 7. The PR you open

Branch from the request's `base.commit`. Title: `fix(e2e): <what>` naming
the root cause, not the spec. Body must contain, in order:

1. The `<!-- e2e-autofix -->` marker on its own line (drives labelling).
2. Diagnosis: the four-line template from §3 with log evidence, the
   normalised error, shard/server, master run id, and failure frequency
   (which runs, e.g. "2/10 main runs, passed on shard retry both times").
3. Root cause and fix: file(s) changed, why the fix belongs there (L-004),
   and the caller sweep for any shared helper.
4. For Android Detox fixes, the verify block on its own lines, exactly:

   ```text
   <!-- e2e-autofix-verify
   platform: android
   specs: detox/e2e/test/path/to/spec.e2e.ts
   targets: MM-T0000_1
   -->
   ```

   `specs`/`targets` are space-separated. `e2e-autofix-pr.yml` dispatches
   `e2e-flake-verify.yml` with these once the PR's E2E run completes,
   computing the baseline itself. For iOS-only or Maestro fixes omit the
   block and put the manual verify command under "Needs a human"
   (flake verify is Android-only today).
5. "Needs a human": every step you could not perform with a read-only
   token, as paste-ready commands (review-thread replies, issue filing,
   manual verify dispatch for non-Android). Empty is a valid entry only
   when nothing is outstanding.
6. Test evidence: commands run and results (§8).

Self-review before opening: re-read your diff and grep it for the §6
forbidden patterns (`withTimeout` increases, new `wait(`, `try`/`catch`
around actions, retry loops, per-spec duplicates of helper logic). Remove
anything that matches or justify it against §5 in the body.

## 8. Checks

Run from the repo, and report the output honestly:

```bash
cd detox && npm run check
```

Plus `npm run tsc` at the root only if you touched app code (you should not
need to). Device E2E cannot run in the Cursor VM; the PR's own E2E run and,
for Android, the dispatched flake verify are the device proof. Say so
instead of claiming local device verification.

## 9. Lessons

- **L-004** — Fix once in the shared helper; sweep all callers.
- **L-006** — Frequency bar for timing guesses; proven helper defects are
  exempt (§5).
- **L-008** — One PR per root cause; dedup requests by incident signature
  within a master run (§2).
- Read-only `gh` is a property of the environment, not a blocker to route
  around mid-run (§1). Everything write-shaped is either platform PR
  creation, the `e2e-autofix-pr.yml` workflow, or an explicit
  "Needs a human" line.

## Dashboard setup (human, one-time, outside this repo)

1. Replace the "Mobile E2E Autofix" automation's instruction text with:
   "Follow `detox/E2E_AUTOFIX_INSTRUCTIONS.md` in the repository at the
   request's `base.commit` exactly. Your `gh` token is read-only; do not
   probe permissions." (If the automation cannot read the repo file before
   starting, paste this file's contents instead and refresh the paste
   whenever this file changes.)
2. Confirm the automation still receives the webhook requests from
   `e2e-tests-autofix-on-merge.yml` (secrets
   `CURSOR_MOBILE_E2E_AUTOFIX_WEBHOOK_URL` / `_KEY`, variable
   `E2E_ENABLE_AUTOFIX` unset or not `false`).
3. No GitHub App permission grants are required for the in-repo plumbing:
   labels and the verify dispatch run as `GITHUB_TOKEN` from
   `e2e-autofix-pr.yml` once it is on `main`. Granting the Cursor app
   write permissions would additionally enable review-thread replies and
   issue filing by the agent; until then those stay "Needs a human" steps.
