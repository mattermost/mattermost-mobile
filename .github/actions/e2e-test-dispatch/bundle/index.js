// src/io.ts
import { randomUUID } from "crypto";
import { appendFileSync } from "fs";
var Halt = class extends Error {
  code;
  constructor(code) {
    super("halt");
    this.name = "Halt";
    this.code = code;
  }
};
function writeOutput(path, name, value) {
  if (!path) return;
  const delimiter = `ghadelimiter_${randomUUID()}`;
  appendFileSync(path, `${name}<<${delimiter}
${value}
${delimiter}
`);
}
function runnerIo(env) {
  return {
    output: (name, value) => writeOutput(env.GITHUB_OUTPUT, name, value),
    summary: (text) => {
      if (env.GITHUB_STEP_SUMMARY)
        appendFileSync(env.GITHUB_STEP_SUMMARY, text.endsWith("\n") ? text : `${text}
`);
    },
    log: (line) => console.log(line),
    error: (line) => console.error(`::error::${line}`),
    notice: (line) => console.log(`::notice::${line}`)
  };
}
var envValue = (env, key) => env[key] ?? "";

// src/build.ts
import { execFile } from "child_process";
import { createHash } from "crypto";
import { mkdir, mkdtemp, rm, writeFile } from "fs/promises";
import { tmpdir } from "os";
import { dirname, join } from "path";
import { promisify } from "util";

// src/common.ts
var LANES = [
  "detox-ios",
  "detox-ipad",
  "detox-android",
  "maestro-ios",
  "maestro-android",
  "detox-ios-sso",
  "detox-android-sso"
];
var SSO_LANES = ["detox-ios-sso", "detox-android-sso"];
function isSsoLane(name) {
  return SSO_LANES.includes(name);
}
var DEFAULT_LANES = LANES.filter((lane) => !isSsoLane(lane));
var PR_LANES = ["detox-ios", "detox-android"];
var SHA = /^[0-9a-f]{40}$/;
var PR_NUMBER = /^[1-9][0-9]{0,6}$/;
var TRUSTED = /^(?:main|release-[0-9]+\.[0-9]+)$/;
var REPO_NAME = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
var SERVER_IMAGE = /^((docker\.io|index\.docker\.io)\/)?(mattermost|mattermostdevelopment)\/mattermost-enterprise(-fips)?-edition:[A-Za-z0-9_][A-Za-z0-9_.-]{0,127}$/;
function isLane(name) {
  return LANES.includes(name);
}
function firstBadLane(raw) {
  for (const name of raw.split(",")) {
    if (!isLane(name)) return name;
  }
  return void 0;
}
var IPHONE = { platform: "ios", name: "iPhone 17 Pro", os: "iOS 26.5" };
var PIXEL = { platform: "android", avd: "detox_pixel_8", apiLevel: "35" };
var LANE_DEVICE = {
  "detox-ios": IPHONE,
  "detox-ipad": { platform: "ios", name: "iPad Pro 13-inch (M5)", os: "iOS 26.5" },
  "detox-android": PIXEL,
  "maestro-ios": IPHONE,
  "maestro-android": PIXEL,
  "detox-ios-sso": IPHONE,
  "detox-android-sso": PIXEL
};
function deviceName(lane) {
  const device = LANE_DEVICE[lane];
  if (device.platform === "ios") return device.name;
  const model = device.avd.replace(/^detox_/, "").replace(/_/g, " ");
  return `${model.replace(/\b[a-z]/g, (letter) => letter.toUpperCase())} (API ${device.apiLevel})`;
}
function laneLabel(lane) {
  return `${lane}, ${deviceName(lane)}`;
}
function laneContext(lane) {
  return `e2e-test/${lane}`;
}
function deviceInputs(lane) {
  const device = LANE_DEVICE[lane];
  if (device.platform === "ios") return { ios_device_name: device.name, ios_device_os_name: device.os };
  return { android_avd_name: device.avd, android_api_level: device.apiLevel };
}
function repoPath(repo) {
  const [owner, name] = repo.split("/");
  if (!owner || !name || repo.split("/").length !== 2)
    throw new Error("refusing to call GitHub without a repository");
  return `${encodeURIComponent(owner)}/${encodeURIComponent(name)}`;
}

// src/github.ts
var GitHubError = class extends Error {
  status;
  constructor(status, message) {
    super(message);
    this.name = "GitHubError";
    this.status = status;
  }
};
var API = "https://api.github.com";
function nextLink(header) {
  if (!header) return void 0;
  for (const part of header.split(",")) {
    const match = part.match(/<([^>]+)>;\s*rel="next"/);
    if (match) return match[1];
  }
  return void 0;
}
function timeoutMs(ms) {
  if (!Number.isFinite(ms)) throw new RangeError(`invalid timeoutMs ${ms}`);
  return Math.max(0, Math.round(ms));
}
function github(token, fetchImpl = fetch) {
  const send = async (path, init, accept) => {
    const url = path.startsWith("https://") ? path : `${API}${path}`;
    const res = await fetchImpl(url, {
      ...init,
      headers: {
        authorization: `Bearer ${token}`,
        accept,
        "content-type": "application/json",
        "user-agent": "mattermost-e2e-test-dispatch",
        ...init.headers ?? {}
      }
    });
    if (!res.ok) {
      const detail = (await res.text().catch(() => "")).slice(0, 200);
      throw new GitHubError(res.status, `GitHub ${init.method ?? "GET"} ${path}: ${res.status} ${detail}`);
    }
    return res;
  };
  return {
    async json(path, options) {
      const signal = options?.timeoutMs === void 0 ? void 0 : AbortSignal.timeout(timeoutMs(options.timeoutMs));
      return send(path, { method: "GET", signal }, "application/vnd.github+json").then(
        (res) => res.json()
      );
    },
    async text(path) {
      return send(path, { method: "GET" }, "application/vnd.github.raw").then((res) => res.text());
    },
    async pages(path) {
      const items = [];
      let next = path;
      while (next) {
        const res = await send(next, { method: "GET" }, "application/vnd.github+json");
        const body = await res.json();
        if (!Array.isArray(body)) throw new GitHubError(0, `GitHub GET ${next}: expected a list`);
        const page = body;
        items.push(...page);
        next = nextLink(res.headers.get("link"));
      }
      return items;
    },
    async post(path, body) {
      await send(path, { method: "POST", body: JSON.stringify(body) }, "application/vnd.github+json");
    }
  };
}

// src/report-url.ts
var PRODUCTION_REPORT_URL = "https://test-io.test.mattermost.com";
var STAGING_REPORT_URL = "https://staging-test-io.test.mattermost.com";
function encodeBranchPathSegment(branch) {
  return (branch || "main").replace(/^refs\/heads\//, "").replace(/^refs\/tags\//, "").replace(/\//g, "~");
}
function laneReportURL(c) {
  const base = c.useStaging ? STAGING_REPORT_URL : PRODUCTION_REPORT_URL;
  const repo = encodeURIComponent((c.repository || "").split("/").pop() || c.repository);
  const branch = encodeURIComponent(encodeBranchPathSegment(c.prNumber ? `pr-${c.prNumber}` : c.refName));
  const shortSha = (c.commitSha || "").slice(0, 7);
  const name = encodeURIComponent(c.lane);
  const attempt = encodeURIComponent(c.runAttempt || "1");
  return `${base}/reports/${repo}/${branch}/${shortSha}/${name}?gh_run_id=${encodeURIComponent(c.runId)}&gh_run_attempt=${attempt}`;
}

// builds-manifest.json
var builds_manifest_default = {
  "ios-simulator-build": ["Mattermost-simulator-*.app.zip"],
  "android-debug-build": [
    "android/app/build/outputs/apk/debug/app-debug.apk",
    "android/app/build/outputs/apk/androidTest/debug/app-debug-androidTest.apk"
  ],
  "android-release-build": ["android/app/build/outputs/apk/release/*.apk"]
};

// src/manifest.ts
var BUILD_NAME_OF = {
  ios: "ios-simulator-build",
  "android-detox": "android-debug-build",
  "android-maestro": "android-release-build"
};
function memberPatterns(target) {
  return builds_manifest_default[BUILD_NAME_OF[target]];
}
function patternRegExp(pattern) {
  const body = pattern.split("*").map((part) => part.replace(/[.+?^${}()|[\]\\/-]/g, "\\$&")).join("[^/]+");
  return new RegExp(`^${body}$`);
}
function membersProblem(target, files) {
  const patterns = memberPatterns(target).map((pattern) => ({ pattern, regExp: patternRegExp(pattern) }));
  for (const file of files) {
    if (!patterns.some(({ regExp }) => regExp.test(file))) return `${file} is not part of the ${target} build`;
  }
  for (const { pattern, regExp } of patterns) {
    const count = files.filter((file) => regExp.test(file)).length;
    if (count !== 1) return `${pattern} matches ${count} files, not one`;
  }
  return void 0;
}

// src/build.ts
var TARGETS = ["ios", "android-detox", "android-maestro"];
var BUILD_CONTEXT = {
  ios: `e2e-test/${BUILD_NAME_OF.ios}`,
  "android-detox": `e2e-test/${BUILD_NAME_OF["android-detox"]}`,
  "android-maestro": `e2e-test/${BUILD_NAME_OF["android-maestro"]}`
};
var LANE_TARGET = {
  "detox-ios": "ios",
  "detox-ipad": "ios",
  "maestro-ios": "ios",
  "detox-android": "android-detox",
  "maestro-android": "android-maestro",
  "detox-ios-sso": "ios",
  "detox-android-sso": "android-detox"
};
var BUILD_JOB = {
  ios: "build-ios-simulator",
  "android-detox": "build-android-apk",
  "android-maestro": "build-android-apk-maestro"
};
var FINGERPRINT_JOB = "Compute build fingerprint";
var BUILD_NAME = {
  ios: "iOS simulator app for detox-ios, detox-ipad, maestro-ios, detox-ios-sso",
  "android-detox": "Android Detox debug APKs for detox-android, detox-android-sso",
  "android-maestro": "Android Maestro release APK"
};
function artifactName(target, runId) {
  const prefix = {
    ios: "ios-build-simulator",
    "android-detox": "android-build-files",
    "android-maestro": "android-maestro-build-files"
  };
  return `${prefix[target]}-${runId}`;
}
var FINGERPRINT = /^[0-9a-f]{64}$/;
var RUN_ID = /^[1-9][0-9]{0,19}$/;
var BUILD_WORKFLOW = "e2e-test-app-build.yml";
var LANE_WORKFLOW = "e2e-test-ci.yml";
var FINGERPRINT_DIR = ".github/actions/compute-e2e-build-fingerprint";
function isTarget(name) {
  return TARGETS.includes(name);
}
function buildsFor(lanes2) {
  const chosen = lanes2.split(",").filter((lane) => LANES.includes(lane));
  return TARGETS.map((target) => ({ target, lanes: chosen.filter((lane) => LANE_TARGET[lane] === target) })).filter(
    (build) => build.lanes.length > 0
  );
}
function fingerprintOf(cacheVersion, tree) {
  return createHash("sha256").update(`cache-version=${cacheVersion}
${tree.replace(/\n+$/, "")}
`).digest("hex");
}
function cacheVersionOf(actionYml) {
  return actionYml.match(/^\s*CACHE_VERSION:\s*'([A-Za-z0-9._-]{1,32})'\s*$/m)?.[1];
}
function pathsFor(pathsJson, target) {
  const doc = JSON.parse(pathsJson);
  const shared = doc.fingerprintShared;
  const extra = doc.fingerprintByPlatform?.[target];
  const list = (value) => {
    if (!Array.isArray(value) || !value.every((p) => typeof p === "string" && p !== "" && !p.includes("\n")))
      throw new Error(`paths.json has no usable fingerprint paths for ${target}`);
    return value;
  };
  return [...list(shared), ...list(extra)];
}
var run = promisify(execFile);
function systemGit() {
  return {
    async lsTrees(repo, sha, pathSets) {
      const dir = await mkdtemp(join(tmpdir(), "e2e-fingerprint-"));
      const env = {
        ...process.env,
        GIT_TERMINAL_PROMPT: "0",
        GIT_CONFIG_NOSYSTEM: "1",
        GIT_CONFIG_GLOBAL: "/dev/null"
      };
      const git = (args) => run("git", ["-C", dir, ...args], { env, maxBuffer: 256 * 1024 * 1024 });
      try {
        await git(["init", "-q"]);
        await git(["remote", "add", "origin", `https://github.com/${repo}.git`]);
        await git(["fetch", "-q", "--no-tags", "--depth=1", "--filter=blob:none", "origin", sha]);
        const trees = [];
        for (const paths of pathSets) trees.push((await git(["ls-tree", "-r", sha, "--", ...paths])).stdout);
        return trees;
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    }
  };
}
async function fingerprintsFor(gh, git, repo, sha, targets) {
  const file = (name) => gh.text(`/repos/${repoPath(repo)}/contents/${FINGERPRINT_DIR}/${name}?ref=${sha}`);
  const [pathsJson, actionYml] = await Promise.all([file("paths.json"), file("action.yml")]);
  const version = cacheVersionOf(actionYml);
  if (!version) throw new Error(`no CACHE_VERSION in ${FINGERPRINT_DIR}/action.yml at ${sha}`);
  const trees = await git.lsTrees(
    repo,
    sha,
    targets.map((target) => pathsFor(pathsJson, target))
  );
  const out = {};
  targets.forEach((target, i) => {
    if (trees[i].trim()) out[target] = fingerprintOf(version, trees[i]);
  });
  return out;
}
var CACHE_SCOPE = /^(?:main|pr-[1-9][0-9]{0,6}|branch-[A-Za-z0-9._-]{1,60})$/;
var lookupJob = (target) => `lookup-${BUILD_NAME_OF[target]}`;
function lookupsFrom(needsJson) {
  let needs;
  try {
    needs = JSON.parse(needsJson || "{}");
  } catch {
    return {};
  }
  const out = {};
  for (const target of TARGETS) {
    const fingerprint2 = needs.gate?.outputs?.[`fingerprint-${target}`] ?? "";
    const job = needs[lookupJob(target)];
    if (!FINGERPRINT.test(fingerprint2) || !job || job.result === "skipped") {
      out[target] = { state: "none" };
      continue;
    }
    const o = job.outputs ?? {};
    if (job.result !== "success" || o.outcome !== "success") {
      out[target] = { state: "failed", fingerprint: fingerprint2 };
    } else if (o.hit !== "true") {
      out[target] = { state: "miss", fingerprint: fingerprint2 };
    } else {
      const scope = o.scope ?? "";
      const found = (o.key ?? "").endsWith(`/${BUILD_NAME_OF[target]}/${fingerprint2}.tar.gz`);
      out[target] = CACHE_SCOPE.test(scope) && found ? { state: "hit", fingerprint: fingerprint2, scope } : { state: "failed", fingerprint: fingerprint2 };
    }
  }
  return out;
}
async function fingerprints(env, gh, io, git = systemGit()) {
  const repo = envValue(env, "REPO");
  const sha = envValue(env, "SHA");
  const pr = envValue(env, "PR");
  const ref = envValue(env, "REF");
  const found = {};
  const done = (why) => {
    io.log(why);
    io.output("fingerprints", JSON.stringify(found));
    for (const target of TARGETS) io.output(`fingerprint-${target}`, found[target] ?? "");
  };
  if (envValue(env, "FORK") === "true") return done("a fork's build does not use the cache");
  if (!SHA.test(sha) || !REPO_NAME.test(repo) || pr && !PR_NUMBER.test(pr) || !pr && !TRUSTED.test(ref))
    return done("no usable commit, pull request or ref for the fingerprints; every build runs");
  const targets = buildsFor(envValue(env, "LANES")).map((build) => build.target);
  let computed;
  try {
    computed = await fingerprintsFor(gh, git, repo, sha, targets);
  } catch (e) {
    return done(`the fingerprints could not be computed, so every build runs: ${e.message}`);
  }
  const lines = [];
  for (const target of targets) {
    const fingerprint2 = computed[target];
    if (fingerprint2) found[target] = fingerprint2;
    lines.push(
      `- ${BUILD_NAME_OF[target]}: ${fingerprint2 ? `\`${fingerprint2.slice(0, 12)}\`` : "no fingerprint, builds"}`
    );
  }
  io.summary(`### Build fingerprints

${lines.join("\n")}
`);
  done(`fingerprints: ${Object.keys(found).join(", ") || "none"}`);
}
async function fingerprint(env, gh, io, git = systemGit()) {
  const repo = envValue(env, "REPO");
  const sha = envValue(env, "SHA");
  const target = envValue(env, "TARGET");
  if (!SHA.test(sha) || !REPO_NAME.test(repo) || !isTarget(target))
    refuse(io, "fingerprint needs a commit, repository and target");
  const fingerprints2 = await fingerprintsFor(gh, git, repo, sha, [target]);
  io.output("fingerprint", fingerprints2[target] ?? "");
  io.log(`${target} at ${sha}: ${fingerprints2[target] ?? "no fingerprint"}`);
}
function laneInputs(c, lanes2) {
  const inputs = {
    commit_sha: c.sha,
    lanes: lanes2,
    e2e_test_stack_account: c.account,
    e2e_test_stack_channel: c.channel,
    e2e_test_stack_server: c.server
  };
  if (c.pr) inputs.pr_number = c.pr;
  if (c.image) inputs.e2e_test_stack_server_image = c.image;
  return inputs;
}
function ownedStatusUrl(url, runId, attempt) {
  const parsed = new URL(url);
  parsed.searchParams.set("status_run_id", runId);
  parsed.searchParams.set("status_run_attempt", attempt);
  return parsed.href;
}
async function postStatus(gh, c, context, state, description, url) {
  await gh.post(`/repos/${repoPath(c.repo)}/statuses/${c.sha}`, {
    state,
    context,
    description: description.slice(0, 140),
    target_url: url
  });
}
async function tryPostStatus(gh, c, context, state, description, url, io) {
  try {
    await postStatus(gh, c, context, state, description, url);
  } catch (e) {
    io.error(`${context}: could not post ${state}: ${messageOf(e)}`);
  }
}
var laneDescription = (lane, text) => `Mobile E2E on e2e-test-stack (${laneLabel(lane)}): ${text}`;
var OVERRIDE_MARKER = "e2e overridden";
var DISPATCH_SILENT = "dispatch got no response, not retried";
function laneStatusUnderOverride(state, description, override) {
  if (!override || state === "success") return { state, description };
  const suffix = ` - ${OVERRIDE_MARKER}`;
  const base = description.slice(0, Math.max(0, 140 - suffix.length));
  return { state: "success", description: `${base}${suffix}`.slice(0, 140) };
}
async function hasE2EOverride(gh, c, io) {
  if (!c.pr || !PR_NUMBER.test(c.pr)) return false;
  try {
    const labels = await gh.pages(`/repos/${repoPath(c.repo)}/issues/${c.pr}/labels?per_page=100`);
    if (!Array.isArray(labels)) throw new TypeError("labels response was not a list");
    return labels.some((label) => label?.name === "E2E/Override");
  } catch {
    io.log(`could not read labels for PR #${c.pr}; posting the real lane result`);
    return false;
  }
}
function laneStatusUrl(env, c, lane) {
  return laneReportURL({
    useStaging: envValue(env, "USE_STAGING_TEST_SYSTEM_IO") === "true",
    repository: c.repo,
    commitSha: c.sha,
    runId: envValue(env, "RUN_ID"),
    runAttempt: envValue(env, "RUN_ATTEMPT") || "1",
    lane,
    refName: c.ref,
    prNumber: c.pr
  });
}
async function pullMoved(gh, c) {
  let pull;
  try {
    pull = await gh.json(`/repos/${repoPath(c.repo)}/pulls/${c.pr}`);
  } catch (e) {
    if (!(e instanceof GitHubError)) throw e;
  }
  if (!pull) return "could not be read";
  if (pull.state !== "open") return `is ${pull.state}`;
  if (pull.head?.sha !== c.sha) return `moved to ${pull.head?.sha?.slice(0, 7)}`;
  return void 0;
}
var RUN_TITLE = /· PR #([1-9][0-9]{0,6}) · ([0-9a-f]{40})(?: ·|$)/i;
async function cancelStale(gh, c, io) {
  const { repo, pr, sha } = c;
  for (const workflow of [BUILD_WORKFLOW, LANE_WORKFLOW]) {
    for (const status of ["queued", "in_progress"]) {
      let runs;
      try {
        const body = await gh.json(
          `/repos/${repoPath(repo)}/actions/workflows/${workflow}/runs?event=workflow_dispatch&status=${status}&per_page=100`
        );
        runs = body.workflow_runs ?? [];
      } catch (e) {
        if (!(e instanceof GitHubError)) throw e;
        io.log(`could not list ${status} ${workflow} runs: ${e.message}`);
        continue;
      }
      for (const r of runs) {
        const match = (r.display_title ?? "").match(RUN_TITLE);
        if (!match || match[1] !== pr || match[2].toLowerCase() === sha || r.id == null) continue;
        const moved = await pullMoved(gh, c);
        if (moved) {
          io.log(`stopped cancelling: pull request ${pr} ${moved}`);
          return moved;
        }
        try {
          await gh.post(`/repos/${repoPath(repo)}/actions/runs/${r.id}/cancel`, {});
          io.log(`cancelled ${workflow} run ${r.id} for ${match[2]}, superseded by ${sha}`);
        } catch (e) {
          if (!(e instanceof GitHubError)) throw e;
          io.log(`could not cancel ${workflow} run ${r.id}: ${e.message}`);
        }
      }
    }
  }
  return void 0;
}
var messageOf = (e) => e instanceof Error ? e.message : String(e);
async function startBuilds(env, gh, io, c, lanes2) {
  const url = envValue(env, "URL");
  const lookups = lookupsFrom(envValue(env, "NEEDS"));
  if (c.pr) {
    const moved = await pullMoved(gh, c) ?? await cancelStale(gh, c, io);
    if (moved) {
      io.notice(`not starting builds or lanes for ${c.sha}: pull request ${c.pr} ${moved}`);
      return;
    }
  }
  const failed = [];
  const write = async (context, state, description) => {
    const lane = LANES.find((name) => laneContext(name) === context);
    const target = lane ? laneStatusUrl(env, c, lane) : url;
    try {
      await postStatus(gh, c, context, state, description, target);
    } catch (e) {
      io.error(`${context}: could not post ${state}: ${messageOf(e)}`);
      failed.push(`${context} (${state} status)`);
    }
  };
  const dispatchOrSettle = async (target, buildLanes, workflow, inputs) => {
    const context = BUILD_CONTEXT[target];
    try {
      await gh.post(`/repos/${repoPath(c.repo)}/actions/workflows/${workflow}/dispatches`, {
        ref: c.ref,
        inputs
      });
      return true;
    } catch (e) {
      const why = e instanceof GitHubError ? "could not be dispatched" : DISPATCH_SILENT;
      io.error(`${context}: ${workflow} ${why}: ${messageOf(e)}`);
      failed.push(context);
      await write(context, "error", `${BUILD_NAME[target]}: ${workflow} ${why}`);
      for (const lane of buildLanes) {
        const override = await hasE2EOverride(gh, c, io);
        const adjusted = laneStatusUnderOverride(
          "error",
          laneDescription(lane, `not run: ${workflow} ${why}`),
          override
        );
        await write(laneContext(lane), adjusted.state, adjusted.description);
      }
      return false;
    }
  };
  for (const build of buildsFor(lanes2)) {
    const subset = build.lanes.join(",");
    const lookup = lookups[build.target] ?? { state: "none" };
    const context = BUILD_CONTEXT[build.target];
    if (lookup.state === "hit") {
      const hit = lookup;
      await write(
        context,
        "pending",
        `${BUILD_NAME[build.target]}: restoring from cache (${hit.scope}, ${hit.fingerprint.slice(0, 12)})`
      );
      if (await dispatchOrSettle(build.target, build.lanes, LANE_WORKFLOW, {
        ...laneInputs(c, subset),
        build_fingerprint: hit.fingerprint
      }))
        io.log(`${context}: cached; dispatched E2E Tests for ${subset}`);
      continue;
    }
    const why = { miss: ", not in the build cache", failed: ", build cache lookup failed", none: "" }[lookup.state];
    await write(context, "pending", `${BUILD_NAME[build.target]}: queued${why}`);
    for (const lane of build.lanes) {
      const override = await hasE2EOverride(gh, c, io);
      const adjusted = laneStatusUnderOverride(
        "pending",
        laneDescription(lane, `waiting for ${context}`),
        override
      );
      await write(laneContext(lane), adjusted.state, adjusted.description);
    }
    if (await dispatchOrSettle(build.target, build.lanes, BUILD_WORKFLOW, {
      ...laneInputs(c, subset),
      target: build.target
    }))
      io.log(`${context}: dispatched E2E Tests - App Build for ${subset}`);
  }
  if (failed.length > 0) {
    io.error(`not every build started or was reported: ${failed.join(", ")}`);
    throw new Halt(1);
  }
}
async function buildStart(env, gh, io) {
  const repo = envValue(env, "REPO");
  const ref = envValue(env, "REF");
  const sha = envValue(env, "SHA").toLowerCase();
  const pr = envValue(env, "PR");
  const target = envValue(env, "TARGET");
  const lanes2 = envValue(env, "LANES").replace(/\s/g, "");
  if (!REPO_NAME.test(repo)) refuse(io, "no repository");
  if (!TRUSTED.test(ref))
    refuse(io, `E2E Tests - App Build runs only from main or a release-<major>.<minor> branch, not ${ref}`);
  if (!SHA.test(sha)) refuse(io, "commit_sha must be a full 40-character commit SHA");
  if (pr && !PR_NUMBER.test(pr)) refuse(io, "pr_number must be a pull request number, or empty");
  if (!isTarget(target)) refuse(io, "target must be ios, android-detox or android-maestro");
  if (!lanes2 || firstBadLane(lanes2) !== void 0) refuse(io, "lanes must name lanes");
  const builds = buildsFor(lanes2);
  if (builds.length !== 1 || builds[0].target !== target)
    refuse(io, `lanes ${lanes2} are not all served by the ${target} build`);
  let fork = false;
  if (pr) {
    let pull;
    let commits;
    try {
      [pull, commits] = await Promise.all([
        gh.json(`/repos/${repoPath(repo)}/pulls/${pr}`),
        gh.pages(`/repos/${repoPath(repo)}/pulls/${pr}/commits?per_page=100`)
      ]);
    } catch (e) {
      if (!(e instanceof GitHubError)) throw e;
      refuse(io, `pull request ${pr} could not be read`);
    }
    if (!commits.some((commit) => commit.sha === sha))
      refuse(io, `commit ${sha} is not a commit of pull request ${pr}`);
    fork = (pull.head?.repo?.full_name ?? "") !== repo;
    if (fork) {
      if (!TRUSTED.test(pull.base?.ref ?? "")) refuse(io, `fork pull request ${pr} targets ${pull.base?.ref}`);
      if (pull.state !== "open") refuse(io, `fork pull request ${pr} is ${pull.state}`);
      if (pull.head?.sha !== sha) refuse(io, `fork pull request ${pr} head is ${pull.head?.sha}, not ${sha}`);
      if (lanes2.split(",").some((lane) => lane.startsWith("maestro-")))
        refuse(io, `fork pull request ${pr}: the Maestro lanes do not run a fork pull request`);
    }
  } else {
    let status = "";
    try {
      const body = await gh.json(
        `/repos/${repoPath(repo)}/compare/${sha}...${envValue(env, "RUN_SHA")}?per_page=1`
      );
      status = body.status ?? "";
    } catch (e) {
      if (!(e instanceof GitHubError)) throw e;
    }
    if (status !== "ahead" && status !== "identical")
      refuse(io, `commit ${sha} is not on ${ref}; set pr_number for a pull request's commit`);
  }
  const c = { repo, ref, sha, pr, account: "", channel: "", server: "", image: "" };
  await tryPostStatus(
    gh,
    c,
    BUILD_CONTEXT[target],
    "pending",
    `${BUILD_NAME[target]}: building`,
    envValue(env, "URL"),
    io
  );
  io.output("fork", String(fork));
  io.output("commit-sha", sha);
  io.log(`${BUILD_CONTEXT[target]}: pending; fork ${fork}`);
}
var minutes = (seconds2) => seconds2 < 60 ? `${Math.max(seconds2, 0)}s` : `${Math.round(seconds2 / 60)}m`;
var seconds = (from, to) => from && to ? Math.max(0, Math.round((Date.parse(to) - Date.parse(from)) / 1e3)) : void 0;
var restoredHint = (scope, fp) => {
  const hint = [CACHE_SCOPE.test(scope) ? scope : "", fp.slice(0, 12)].filter(Boolean).join(", ");
  return hint ? ` (${hint})` : "";
};
var SAVE_REASONS = {
  fork: "fork",
  "no-scope": "no cache scope for this commit",
  manifest: "files do not match the manifest"
};
function saveText(env, fingerprint2) {
  const stage2 = envValue(env, "SAVE_STAGE");
  const save = envValue(env, "SAVE_RESULT");
  if (!stage2 && !save) return void 0;
  if (envValue(env, "FORK") === "true") return "cache save skipped: fork";
  if (!TRUSTED.test(envValue(env, "REF"))) return "cache save skipped: untrusted ref";
  if (stage2 !== "success") return "cache save skipped: the build's files could not be staged";
  if (save !== "success" || envValue(env, "SAVE_OUTCOME") !== "success") return "cache save failed";
  const scope = envValue(env, "SAVE_SCOPE");
  const hint = [CACHE_SCOPE.test(scope) ? scope : "", fingerprint2.slice(0, 12)].filter(Boolean).join(", ");
  if (envValue(env, "SAVED") === "true") return `saved to cache (${hint})`;
  const reason = envValue(env, "SAVE_REASON");
  if (reason === "exists") return `already cached (${hint})`;
  const skipped = SAVE_REASONS[reason.split(":")[0]];
  return skipped ? `cache save skipped: ${skipped}` : "cache save failed";
}
function buildDescription(target, result, info) {
  const took = info.duration == null ? "" : ` in ${minutes(info.duration)}`;
  const after = info.duration == null ? "" : ` after ${minutes(info.duration)}`;
  const text = result === "success" ? info.cacheHit ? `restored from cache${took}` : `built${took}${info.save ? `, ${info.save}` : " (cache miss)"}` : result === "failure" ? `failed${info.step ? ` at ${info.step}` : ""}${after}` : result === "cancelled" ? "cancelled" : "did not run";
  return `${BUILD_NAME[target]}: ${text}`.slice(0, 140);
}
async function finalize(env, gh, io) {
  const mode = envValue(env, "MODE");
  const target = envValue(env, "TARGET");
  const runId = envValue(env, "RUN_ID");
  const attempt = envValue(env, "RUN_ATTEMPT") || "1";
  const result = envValue(env, "RESULT");
  const prefix = envValue(env, "JOB_PREFIX");
  const lanes2 = envValue(env, "LANES").replace(/\s/g, "");
  const c = {
    repo: envValue(env, "REPO"),
    ref: envValue(env, "REF"),
    sha: envValue(env, "SHA").toLowerCase(),
    pr: envValue(env, "PR"),
    account: envValue(env, "ACCOUNT"),
    channel: envValue(env, "CHANNEL"),
    server: envValue(env, "SERVER"),
    image: envValue(env, "IMAGE")
  };
  if (mode !== "dispatch" && mode !== "inline" && mode !== "restore") refuse(io, `unknown mode ${mode}`);
  if (!isTarget(target)) refuse(io, `unknown target ${target}`);
  if (!SHA.test(c.sha) || !REPO_NAME.test(c.repo) || !RUN_ID.test(runId))
    refuse(io, "finalize needs a commit, repository and run");
  if (c.pr && !PR_NUMBER.test(c.pr)) refuse(io, `refusing pull request ${c.pr}`);
  const raw = envValue(env, "FINGERPRINT");
  const fp = FINGERPRINT.test(raw) ? raw : "";
  const cacheHit = envValue(env, "CACHE_HIT") === "true";
  const plainRunUrl = `${envValue(env, "SERVER_URL") || "https://github.com"}/${c.repo}/actions/runs/${runId}`;
  const runUrl = ownedStatusUrl(plainRunUrl, runId, attempt);
  let job;
  let failed;
  if (mode !== "restore") {
    try {
      const body = await gh.json(
        `/repos/${repoPath(c.repo)}/actions/runs/${runId}/attempts/${attempt}/jobs?per_page=100`
      );
      const jobs = body.jobs ?? [];
      const named = (name) => jobs.find((j) => j.name === `${prefix} / ${name}` || !prefix && j.name === name);
      job = named(BUILD_JOB[target]);
      failed = [job, named(FINGERPRINT_JOB)].find((j) => j?.conclusion === "failure");
    } catch (e) {
      io.log(`could not read the run's jobs: ${messageOf(e)}`);
    }
  }
  const duration = seconds(job?.started_at, job?.completed_at);
  const queue = seconds(job?.created_at, job?.started_at);
  const step = failed?.steps?.find((s) => s.conclusion === "failure")?.name;
  const jobUrl = ownedStatusUrl((failed ?? job)?.html_url || plainRunUrl, runId, attempt);
  const context = BUILD_CONTEXT[target];
  const manifestPath = envValue(env, "MANIFEST");
  if (manifestPath) {
    const manifest = {
      schema: 1,
      repository: c.repo,
      workflow: envValue(env, "WORKFLOW_REF").replace(/@.*$/, ""),
      run_id: Number(runId),
      run_attempt: Number(attempt),
      mode,
      target,
      artifact: artifactName(target, runId),
      commit_sha: c.sha,
      pr_number: c.pr ? Number(c.pr) : null,
      ref: c.ref,
      fork: envValue(env, "FORK") === "true",
      result,
      fingerprint: fp || null,
      cache_hit: cacheHit,
      cache_scope: envValue(env, "CACHE_SCOPE") || null,
      build_job_url: job?.html_url ?? null,
      duration_seconds: duration ?? null,
      queue_seconds: queue ?? null,
      failed_step: step ?? null
    };
    await mkdir(dirname(manifestPath), { recursive: true });
    await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}
`);
  }
  const rows = [
    `### ${context}`,
    "",
    "| | |",
    "|---|---|",
    `| Result | ${result}${step ? ` at ${step}` : ""} |`,
    `| Commit | \`${c.sha}\`${c.pr ? ` of PR #${c.pr}` : ""} |`,
    `| Fingerprint | ${fp ? `\`${fp}\`` : "none"} |`,
    `| Cache | ${cacheHit ? `hit${envValue(env, "CACHE_SCOPE") ? ` (${envValue(env, "CACHE_SCOPE")})` : ""}` : "miss"}${mode === "dispatch" && result === "success" ? `, ${saveText(env, fp) ?? "not saved"}` : ""} |`,
    `| Build job | ${duration == null ? "n/a" : minutes(duration)}, queued ${queue == null ? "n/a" : minutes(queue)} |`
  ];
  io.summary(`${rows.join("\n")}
`);
  if (mode === "restore") {
    if (result !== "success") return;
    await postStatus(
      gh,
      c,
      context,
      "success",
      `${BUILD_NAME[target]}: restored from cache${restoredHint(envValue(env, "CACHE_SCOPE"), fp)}`,
      runUrl
    );
    io.log(`${context}: success`);
    return;
  }
  const state = result === "success" ? "success" : result === "failure" ? "failure" : "error";
  const save = result === "success" && mode === "dispatch" ? saveText(env, fp) : void 0;
  try {
    await postStatus(
      gh,
      c,
      context,
      state,
      buildDescription(target, result, { duration, cacheHit, step, save }),
      jobUrl
    );
    io.log(`${context}: ${state}`);
  } catch (e) {
    io.error(`${context}: could not post ${state}: ${messageOf(e)}`);
  }
  if (mode === "inline") return;
  const chosen = lanes2.split(",").filter(isLane);
  if (firstBadLane(lanes2) !== void 0 || buildsFor(lanes2).some((build) => build.target !== target))
    refuse(io, `lanes ${lanes2} are not all served by the ${target} build`);
  const notRun = async (text) => {
    for (const lane of chosen) {
      const override = await hasE2EOverride(gh, c, io);
      const adjusted = laneStatusUnderOverride("error", laneDescription(lane, text), override);
      await tryPostStatus(
        gh,
        c,
        laneContext(lane),
        adjusted.state,
        adjusted.description,
        laneStatusUrl(env, c, lane),
        io
      );
    }
  };
  if (result !== "success") {
    await notRun(
      `not run: ${context} ${result === "failure" ? "failed" : result === "cancelled" ? "was cancelled" : "did not run"}`
    );
    return;
  }
  if (c.pr) {
    const why = await pullMoved(gh, c);
    if (why) {
      await notRun(`not run: PR #${c.pr} ${why}`);
      io.log(`not dispatching lanes: pull request ${c.pr} ${why}`);
      return;
    }
  }
  if (!TRUSTED.test(c.ref)) refuse(io, `refusing to dispatch onto ${c.ref}`);
  if (c.account !== "prod" && c.account !== "dev") refuse(io, `refusing account ${c.account}`);
  if (c.channel !== "v1" && c.channel !== "edge") refuse(io, `refusing channel ${c.channel}`);
  if (c.server !== "master" && c.server !== "latest" && c.server !== "esr") refuse(io, `refusing server ${c.server}`);
  if (c.image && !SERVER_IMAGE.test(c.image)) refuse(io, "refusing server image");
  try {
    await gh.post(`/repos/${repoPath(c.repo)}/actions/workflows/${LANE_WORKFLOW}/dispatches`, {
      ref: c.ref,
      inputs: { ...laneInputs(c, lanes2), build_run_id: runId }
    });
  } catch (e) {
    const why = e instanceof GitHubError ? "could not be dispatched" : DISPATCH_SILENT;
    await notRun(`not run: ${LANE_WORKFLOW} ${why}`);
    refuse(io, `${LANE_WORKFLOW} ${why} for ${lanes2} with build run ${runId}: ${messageOf(e)}`);
  }
  io.log(`dispatched E2E Tests for ${lanes2} with build run ${runId}`);
}
var sleep = (ms) => new Promise((resolve2) => setTimeout(resolve2, ms));
var READ_GRACE_MS = 5e3;
async function buildSource(env, gh, io, wait = sleep, now = () => performance.now()) {
  const repo = envValue(env, "REPO");
  const sha = envValue(env, "SHA").toLowerCase();
  const pr = envValue(env, "PR");
  const ref = envValue(env, "REF");
  const runId = envValue(env, "BUILD_RUN_ID");
  const fp = envValue(env, "BUILD_FINGERPRINT");
  const waitSeconds = Number(envValue(env, "WAIT_SECONDS") || "900");
  const pollSeconds = Number(envValue(env, "POLL_SECONDS") || "15");
  let lanes2 = [];
  try {
    lanes2 = JSON.parse(envValue(env, "LANES") || "[]");
  } catch {
    refuse(io, "lanes must be a JSON array");
  }
  const builds = buildsFor(lanes2.join(","));
  const outputs = (source, target2, artifactRunId) => {
    io.output("build-source", source);
    io.output("build-target", target2);
    io.output("build-name", target2 ? BUILD_NAME_OF[target2] : "");
    io.output("artifact-run-id", artifactRunId);
    for (const t of TARGETS)
      io.output(`build-${t}`, String(source === "inline" && builds.some((b) => b.target === t)));
  };
  if (!runId && !fp) return outputs("inline", "", envValue(env, "RUN_ID"));
  if (builds.length !== 1)
    refuse(
      io,
      `build_run_id and build_fingerprint need lanes that share one build; ${lanes2.join(",")} need ${builds.map((b) => b.target).join(", ")}`
    );
  const target = builds[0].target;
  if (fp) {
    if (envValue(env, "FORK") === "true") refuse(io, "a fork pull request never uses the build cache");
    return outputs("cache", target, envValue(env, "RUN_ID"));
  }
  if (!RUN_ID.test(runId)) refuse(io, `build_run_id ${runId} is not a run id`);
  if (!SHA.test(sha) || !REPO_NAME.test(repo)) refuse(io, "build-source needs a commit and repository");
  const prefix = `E2E Tests - App Build \xB7 ${target} \xB7 ${pr ? `PR #${pr}` : ref} \xB7 `;
  const deadline = now() + waitSeconds * 1e3;
  const late = () => refuse(io, `build run ${runId} did not complete within ${waitSeconds}s; dispatch the lanes again`);
  for (; ; ) {
    let run3;
    try {
      run3 = await gh.json(`/repos/${repoPath(repo)}/actions/runs/${runId}`, {
        timeoutMs: Math.max(deadline - now(), 0) + READ_GRACE_MS
      });
    } catch (e) {
      if (now() >= deadline) late();
      if (!(e instanceof GitHubError)) throw e;
      refuse(io, `build run ${runId} could not be read: ${e.message}`);
    }
    const title = run3.display_title ?? "";
    const problems = [];
    const workflowPath = (run3.path ?? "").split("@")[0];
    if (workflowPath !== `.github/workflows/${BUILD_WORKFLOW}`) problems.push(`it is a run of ${run3.path}`);
    if ((run3.repository?.full_name ?? "") !== repo) problems.push("it is not this repository's");
    if (!title.startsWith(prefix) || title.slice(prefix.length).toLowerCase() !== sha)
      problems.push(`it is "${title}", not "${prefix}${sha}"`);
    if (run3.status === "completed" && run3.conclusion !== "success")
      problems.push(`it is completed/${run3.conclusion}`);
    if (problems.length > 0) refuse(io, `build run ${runId} cannot serve these lanes: ${problems.join("; ")}`);
    const remaining = deadline - now();
    if (remaining < -READ_GRACE_MS) late();
    if (run3.status === "completed") return outputs("run", target, runId);
    if (remaining <= 0) late();
    const pause = Math.min(pollSeconds * 1e3, remaining);
    io.log(`build run ${runId} is ${run3.status}; waiting ${Math.ceil(pause / 1e3)}s for it to complete`);
    await wait(pause);
  }
}
async function restoreFallback(env, gh, io) {
  const target = envValue(env, "TARGET");
  const lanes2 = envValue(env, "LANES").replace(/\s/g, "");
  const url = envValue(env, "URL");
  const c = {
    repo: envValue(env, "REPO"),
    ref: envValue(env, "REF"),
    sha: envValue(env, "SHA").toLowerCase(),
    pr: envValue(env, "PR"),
    account: envValue(env, "ACCOUNT"),
    channel: envValue(env, "CHANNEL"),
    server: envValue(env, "SERVER"),
    image: envValue(env, "IMAGE")
  };
  io.output("rebuilding", "false");
  if (!isTarget(target)) refuse(io, `unknown target ${target}`);
  if (!SHA.test(c.sha) || !REPO_NAME.test(c.repo)) refuse(io, "restore-fallback needs a commit and repository");
  if (c.pr && !PR_NUMBER.test(c.pr)) refuse(io, `refusing pull request ${c.pr}`);
  if (!lanes2 || firstBadLane(lanes2) !== void 0 || buildsFor(lanes2).some((build) => build.target !== target))
    refuse(io, `lanes ${lanes2} are not all served by the ${target} build`);
  if (!TRUSTED.test(c.ref)) refuse(io, `refusing to dispatch onto ${c.ref}`);
  if (c.account !== "prod" && c.account !== "dev") refuse(io, `refusing account ${c.account}`);
  if (c.channel !== "v1" && c.channel !== "edge") refuse(io, `refusing channel ${c.channel}`);
  if (c.server !== "master" && c.server !== "latest" && c.server !== "esr") refuse(io, `refusing server ${c.server}`);
  if (c.image && !SERVER_IMAGE.test(c.image)) refuse(io, "refusing server image");
  const context = BUILD_CONTEXT[target];
  const name = BUILD_NAME[target];
  const why = c.pr ? await pullMoved(gh, c) : void 0;
  if (why) {
    await postStatus(
      gh,
      c,
      context,
      "error",
      `${name}: the cached build could not be restored; PR #${c.pr} ${why}`,
      url
    );
    io.log(`not rebuilding: pull request ${c.pr} ${why}`);
    return;
  }
  await tryPostStatus(
    gh,
    c,
    context,
    "pending",
    `${name}: the cached build could not be restored; rebuilding`,
    url,
    io
  );
  for (const lane of lanes2.split(",").filter(isLane)) {
    const override = await hasE2EOverride(gh, c, io);
    const adjusted = laneStatusUnderOverride("pending", laneDescription(lane, `waiting for ${context}`), override);
    await tryPostStatus(
      gh,
      c,
      laneContext(lane),
      adjusted.state,
      adjusted.description,
      laneStatusUrl(env, c, lane),
      io
    );
  }
  try {
    await gh.post(`/repos/${repoPath(c.repo)}/actions/workflows/${BUILD_WORKFLOW}/dispatches`, {
      ref: c.ref,
      inputs: { ...laneInputs(c, lanes2), target }
    });
  } catch (e) {
    const why2 = e instanceof GitHubError ? "could not be dispatched" : DISPATCH_SILENT;
    io.error(`could not dispatch ${BUILD_WORKFLOW}: ${why2}: ${messageOf(e)}`);
    await postStatus(
      gh,
      c,
      context,
      "error",
      `${name}: the cached build could not be restored, and ${BUILD_WORKFLOW} ${why2}`,
      url
    );
    return;
  }
  io.output("rebuilding", "true");
  io.log(`${context}: the cached build could not be restored; dispatched ${BUILD_WORKFLOW} for ${lanes2}`);
}
async function buildRefused(env, gh, io) {
  const c = {
    repo: envValue(env, "REPO"),
    ref: envValue(env, "REF"),
    sha: envValue(env, "SHA").toLowerCase(),
    pr: envValue(env, "PR"),
    account: "",
    channel: "",
    server: "",
    image: ""
  };
  const target = envValue(env, "TARGET");
  if (!REPO_NAME.test(c.repo) || !SHA.test(c.sha) || !isTarget(target)) {
    io.log("no commit or build to post on");
    return;
  }
  const url = envValue(env, "URL");
  const context = BUILD_CONTEXT[target];
  await tryPostStatus(
    gh,
    c,
    context,
    "error",
    `${BUILD_NAME[target]}: did not start, its inputs were refused`,
    url,
    io
  );
  const lanes2 = envValue(env, "LANES").replace(/\s/g, "").split(",").filter(isLane);
  for (const lane of lanes2.filter((lane2) => LANE_TARGET[lane2] === target)) {
    const override = await hasE2EOverride(gh, c, io);
    const adjusted = laneStatusUnderOverride(
      "error",
      laneDescription(lane, `not run: ${context} did not start`),
      override
    );
    await tryPostStatus(
      gh,
      c,
      laneContext(lane),
      adjusted.state,
      adjusted.description,
      laneStatusUrl(env, c, lane),
      io
    );
  }
  io.log(`${context}: error; ${lanes2.length} lane(s) not run`);
}
function lanes(io) {
  io.output("contexts", JSON.stringify(Object.fromEntries(LANES.map((lane) => [lane, laneContext(lane)]))));
  io.output("devices", JSON.stringify(Object.fromEntries(LANES.map((lane) => [lane, deviceInputs(lane)]))));
  io.output("labels", JSON.stringify(Object.fromEntries(LANES.map((lane) => [lane, laneLabel(lane)]))));
  io.output(
    "builds",
    JSON.stringify(
      Object.fromEntries(
        TARGETS.map((target) => [target, { context: BUILD_CONTEXT[target], name: BUILD_NAME[target] }])
      )
    )
  );
}
function refuse(io, reason) {
  io.error(reason);
  throw new Halt(1);
}

// src/impact.ts
function globs(doc) {
  const pats = [];
  const toGlob = (entry) => {
    const text = String(entry);
    return text.endsWith("/") ? `${text}**` : text;
  };
  for (const entry of asList(doc.fingerprintShared)) pats.push(toGlob(entry));
  const byPlatform = doc.fingerprintByPlatform;
  if (byPlatform && typeof byPlatform === "object") {
    for (const entries of Object.values(byPlatform)) {
      for (const entry of asList(entries)) pats.push(toGlob(entry));
    }
  }
  for (const entry of asList(doc.triggerExtra)) pats.push(String(entry));
  const seen = /* @__PURE__ */ new Set();
  const out = [];
  for (const pat of pats) {
    if (!seen.has(pat)) {
      seen.add(pat);
      out.push(pat);
    }
  }
  return out;
}
function compileGlob(pattern) {
  let source = "^";
  for (let i = 0; i < pattern.length; i++) {
    if (pattern.startsWith("**", i)) {
      source += ".*";
      i += 1;
    } else if (pattern[i] === "*") {
      source += "[^/]*";
    } else {
      source += pattern[i].replace(/[\\^$*+?.()|[\]{}]/g, "\\$&");
    }
  }
  return new RegExp(`${source}$`);
}
function impact(pathsJson, filesTsv) {
  try {
    const matchers = globs(JSON.parse(pathsJson)).map(compileGlob);
    if (matchers.length === 0) return "error";
    for (const line of filesTsv.split("\n")) {
      for (const name of line.replace(/\n$/, "").split("	")) {
        if (name && matchers.some((matcher) => matcher.test(name))) return "hit";
      }
    }
    return "miss";
  } catch {
    return "error";
  }
}
function asList(value) {
  return Array.isArray(value) ? value : [];
}

// src/sso.ts
var SSO_PATHS = [
  "app/screens/sso/**",
  "app/screens/login/**",
  "app/routes/(unauthenticated)/sso.tsx",
  "app/routes/(unauthenticated)/login.tsx",
  "app/routes/(modals)/(add-server)/sso.ts",
  "app/routes/(modals)/(add-server)/login.ts",
  "app/routes/+native-intent.ts",
  "app/utils/deep_link/**",
  "app/utils/saml_challenge.ts",
  "app/constants/sso.ts",
  "app/actions/remote/session.ts",
  "app/client/rest/users.ts",
  "app/utils/server/**",
  "detox/e2e/test/products/sso/**",
  "detox/e2e/support/sso_*.ts",
  "detox/.detoxrc.json",
  ".github/actions/e2e-test-dispatch/**",
  ".github/actions/e2e-test-stack-keycloak/**",
  ".github/workflows/e2e-test-ci.yml",
  ".github/workflows/e2e-test-dispatch.yml",
  ".github/workflows/e2e-test-setup.yml",
  ".github/workflows/e2e-test-stack-destroy.yml",
  ".github/workflows/e2e-android-template-v2.yml",
  ".github/workflows/e2e-ios-template-v2.yml"
];
var MATCHERS = SSO_PATHS.map(compileGlob);
function touchesSso(filesTsv) {
  for (const line of filesTsv.split("\n")) {
    for (const name of line.split("	")) {
      if (name && MATCHERS.some((matcher) => matcher.test(name))) return true;
    }
  }
  return false;
}

// src/dispatch.ts
var DEFAULT_LANE_LIST = DEFAULT_LANES.join(",");
var REQUIRED = [
  "e2e-test/detox-ios",
  "e2e-test/detox-android",
  "e2e-test/detox-ipad",
  "e2e-test/maestro-ios",
  "e2e-test/maestro-android"
];
async function decide(env, gh, io) {
  const event = envValue(env, "EVENT");
  const dryRun = envValue(env, "DRY_RUN") === "true";
  const enabled = envValue(env, "ENABLED") === "true";
  const repo = envValue(env, "REPO");
  const hand = event === "workflow_dispatch";
  let sha;
  let pr;
  let lanes2;
  let account;
  let channel;
  let server;
  let image;
  if (hand) {
    sha = envValue(env, "INPUT_SHA").toLowerCase();
    pr = envValue(env, "INPUT_PR").replace(/\s/g, "");
    lanes2 = envValue(env, "INPUT_LANES").replace(/\s/g, "");
    account = (envValue(env, "INPUT_ACCOUNT") || "prod").toLowerCase();
    channel = (envValue(env, "INPUT_CHANNEL") || "v1").toLowerCase();
    server = envValue(env, "INPUT_SERVER") || "master";
    image = envValue(env, "INPUT_IMAGE");
  } else {
    sha = envValue(env, "RUN_SHA").toLowerCase();
    pr = "";
    lanes2 = DEFAULT_LANE_LIST;
    account = (envValue(env, "INPUT_ACCOUNT") || "prod").toLowerCase();
    channel = (envValue(env, "INPUT_CHANNEL") || "v1").toLowerCase();
    server = "master";
    image = "";
  }
  if (!SHA.test(sha)) return finish(io, event, dryRun, "refuse", "commit_sha must be a full 40-character SHA", true);
  if (pr && !PR_NUMBER.test(pr))
    return finish(io, event, dryRun, "refuse", "pr_number must be a pull request number, or empty", true);
  const cleaned = cleanLanes(lanes2);
  if (cleaned.error) return finish(io, event, dryRun, "refuse", cleaned.error, true);
  lanes2 = cleaned.lanes;
  if (account !== "prod" && account !== "dev")
    return finish(io, event, dryRun, "refuse", "e2e_test_stack_account must be prod or dev", true);
  if (channel !== "v1" && channel !== "edge")
    return finish(io, event, dryRun, "refuse", "e2e_test_stack_channel must be v1 or edge", true);
  if (server !== "master" && server !== "latest" && server !== "esr")
    return finish(io, event, dryRun, "refuse", "e2e_test_stack_server must be master, latest or esr", true);
  if (image && !SERVER_IMAGE.test(image))
    return finish(
      io,
      event,
      dryRun,
      "refuse",
      "the server image must be a tag of mattermost/ or mattermostdevelopment/ mattermost-enterprise-edition or mattermost-enterprise-fips-edition",
      true
    );
  const runRepo = envValue(env, "RUN_REPO");
  const runBranch = envValue(env, "RUN_BRANCH");
  const runEvent = envValue(env, "RUN_EVENT");
  let ref = "";
  let fork = false;
  if (hand && !pr) {
    ref = envValue(env, "DISPATCH_REF");
    if (!TRUSTED.test(ref))
      return finish(
        io,
        event,
        dryRun,
        "refuse",
        "a hand run without pr_number must be started from main or a release-<major>.<minor> branch",
        true
      );
  } else if (!hand && runRepo !== repo) {
    if (runEvent !== "pull_request")
      return finish(io, event, dryRun, "refuse", `ci in ${runRepo} was not a pull request`, false);
    pr = pick(await forkPullsFor(gh, repo, runRepo, runBranch, io, event, dryRun), runRepo, sha, runBranch);
    if (!pr)
      return finish(
        io,
        event,
        dryRun,
        "refuse",
        `no open fork pull request into main or a release branch has head ${sha}`,
        false
      );
    fork = true;
  } else if (!hand) {
    if (runEvent === "pull_request") {
      pr = pickFromEvent(envValue(env, "RUN_PRS"), sha, runBranch);
      if (!pr) pr = pick(await pullsFor(gh, repo, sha, io, event, dryRun), repo, sha, runBranch);
      if (!pr)
        return finish(
          io,
          event,
          dryRun,
          "refuse",
          `no open pull request into main or a release branch has head ${sha}`,
          false
        );
    } else {
      ref = runBranch;
      if (!TRUSTED.test(ref))
        return finish(
          io,
          event,
          dryRun,
          "refuse",
          `ci completed on ${ref}, which is not main or a release-<major>.<minor> branch`,
          false
        );
    }
  }
  let changedFiles = "";
  if (pr) {
    let pull;
    try {
      pull = await gh.json(`/repos/${repoPath(repo)}/pulls/${pr}`);
    } catch (e) {
      if (!(e instanceof GitHubError)) throw e;
      return finish(io, event, dryRun, "refuse", `could not read pull request ${pr}`, hand);
    }
    const headRepo = pull.head?.repo?.full_name ?? "";
    const base = pull.base?.ref ?? "";
    if (headRepo !== repo) fork = true;
    if (!TRUSTED.test(base))
      return finish(
        io,
        event,
        dryRun,
        "refuse",
        `pull request ${pr} targets ${base}, not main or a release-<major>.<minor> branch`,
        hand
      );
    if (pull.state !== "open")
      return finish(io, event, dryRun, "refuse", `pull request ${pr} is ${pull.state}`, hand);
    if (pull.head?.sha !== sha)
      return finish(
        io,
        event,
        dryRun,
        "refuse",
        `pull request ${pr} head is ${pull.head?.sha}, not ${sha}`,
        hand
      );
    ref = base;
    changedFiles = pull.changed_files == null ? "" : String(pull.changed_files);
  }
  const prLanes = !hand && pr !== "";
  if (prLanes) lanes2 = PR_LANES.join(",");
  if (fork) {
    lanes2 = lanes2.split(",").filter((lane) => !lane.startsWith("maestro-") && !isSsoLane(lane)).join(",");
    if (!lanes2)
      return finish(
        io,
        event,
        dryRun,
        "refuse",
        `pull request ${pr} is from a fork, which runs only the Detox lanes`,
        hand
      );
  }
  if (hand) {
    const body = await gh.json(
      `/repos/${repoPath(repo)}/actions/workflows/ci.yml/runs?head_sha=${sha}&per_page=1`
    );
    const run3 = body.workflow_runs?.[0];
    if (!run3) return finish(io, event, dryRun, "refuse", `commit ${sha} has no ci run`, true);
    const status = run3.status == null ? "null" : String(run3.status);
    const conclusion = run3.conclusion == null ? "" : String(run3.conclusion);
    if (status !== "completed" || conclusion !== "success")
      return finish(io, event, dryRun, "refuse", `ci for ${sha} is ${status}/${conclusion}, not success`, true);
  }
  let decision = "dispatch";
  let reason;
  let sso = false;
  let postSkip = false;
  if (fork) {
    reason = `pull request ${pr} is from a fork; running ${lanes2}`;
  } else if (pr) {
    const filtered = await filterPullRequest(gh, repo, pr, envValue(env, "PATHS"), changedFiles);
    decision = filtered.decision;
    reason = filtered.reason;
    const ssoTouched = !hand && (filtered.files === void 0 ? decision === "dispatch" : touchesSso(filtered.files));
    let skipStands = decision === "skip";
    if (skipStands) {
      const blocker = await skipBlocker(gh, repo, pr, sha);
      if (blocker) {
        decision = "dispatch";
        reason = blocker;
        skipStands = false;
      } else if (ssoTouched) {
        postSkip = true;
        lanes2 = "detox-android-sso";
        sso = true;
      }
    }
    if (!skipStands && ssoTouched) {
      lanes2 = addLanes(lanes2, ["detox-android-sso"]);
      sso = true;
    }
  } else {
    reason = `ci passed on ${ref}`;
    if (!hand && await pushTouchesSso(gh, repo, ref, sha)) {
      lanes2 = addLanes(lanes2, ["detox-ios-sso", "detox-android-sso"]);
      sso = true;
    }
  }
  if (sso) reason = `${reason}; it touches SSO, so the SSO lanes run`;
  const start2 = (decision === "dispatch" || postSkip) && !dryRun;
  const post = (decision === "skip" || postSkip) && enabled && !dryRun && pr !== "";
  io.output("decision", decision);
  io.output("reason", reason);
  io.output("start", String(start2));
  io.output("post", String(post));
  io.output("ref", ref);
  io.output("sha", sha);
  io.output("pr", pr);
  io.output("lanes", lanes2);
  io.output("unrun-lanes", prLanes ? DEFAULT_LANES.filter((lane) => !lanes2.split(",").includes(lane)).join(",") : "");
  io.output("account", account);
  io.output("channel", channel);
  io.output("server", server);
  io.output("server-image", image);
  io.output("fork", String(fork));
  io.log(`${decision}: ${reason}`);
  const lines = ["### E2E Tests Dispatch", "", `- Decision: \`${decision}\``, `- ${reason}`];
  if (pr) lines.push(`- Pull request: ${pr}`);
  lines.push(`- Ref: \`${ref}\``, `- Commit: \`${sha}\``);
  if (dryRun) lines.push("- Dry run: nothing dispatched");
  io.summary(`${lines.join("\n")}
`);
}
async function start(env, gh, io) {
  const ref = envValue(env, "REF");
  const sha = envValue(env, "SHA");
  const pr = envValue(env, "PR");
  const lanes2 = envValue(env, "LANES");
  const account = envValue(env, "ACCOUNT");
  const channel = envValue(env, "CHANNEL");
  const server = envValue(env, "SERVER");
  const image = envValue(env, "IMAGE");
  const repo = envValue(env, "GH_REPO");
  if (!TRUSTED.test(ref)) return refuseStart(io, `refusing to dispatch onto ${ref}`);
  if (!SHA.test(sha)) return refuseStart(io, `refusing to dispatch commit ${sha}`);
  if (!REPO_NAME.test(repo)) return refuseStart(io, "refusing to dispatch without a repository");
  if (pr && !PR_NUMBER.test(pr)) return refuseStart(io, `refusing to dispatch pull request ${pr}`);
  if (account !== "prod" && account !== "dev") return refuseStart(io, `refusing account ${account}`);
  if (channel !== "v1" && channel !== "edge") return refuseStart(io, `refusing channel ${channel}`);
  if (server !== "master" && server !== "latest" && server !== "esr")
    return refuseStart(io, `refusing server ${server}`);
  const bad = firstBadLane(lanes2);
  if (bad !== void 0) return refuseStart(io, `refusing lane ${bad}`);
  if (image && !SERVER_IMAGE.test(image)) return refuseStart(io, "refusing server image");
  if (envValue(env, "BUILD_DISPATCH") === "true")
    return startBuilds(env, gh, io, { repo, ref, sha, pr, account, channel, server, image }, lanes2);
  const inputs = {
    commit_sha: sha,
    lanes: lanes2,
    e2e_test_stack_account: account,
    e2e_test_stack_channel: channel,
    e2e_test_stack_server: server
  };
  if (pr) inputs.pr_number = pr;
  if (image) inputs.e2e_test_stack_server_image = image;
  await gh.post(`/repos/${repoPath(repo)}/actions/workflows/e2e-test-ci.yml/dispatches`, { ref, inputs });
  io.log(`Dispatched E2E Tests on ${ref} for ${sha}`);
}
async function statuses(env, gh, io) {
  const pr = envValue(env, "PR");
  const sha = envValue(env, "SHA");
  const reason = envValue(env, "REASON");
  const repo = envValue(env, "REPO");
  const url = envValue(env, "URL");
  const only = envValue(env, "ONLY_LANES");
  if (!pr) {
    io.log("no pull request, so no required status to settle");
    return;
  }
  if (!SHA.test(sha)) return refuseStart(io, `refusing to post a status for ${sha}`);
  let contexts = REQUIRED;
  let description = reason.includes("E2E/Override") ? "E2E tests skipped \u2014 E2E/Override" : "E2E tests skipped \u2014 no app-impacting changes";
  if (only) {
    const bad = firstBadLane(only);
    if (bad !== void 0) return refuseStart(io, `refusing lane ${bad}`);
    contexts = only.split(",").filter(isLane).map(laneContext);
    description = "E2E lane not run on pull requests \u2014 runs on main and release branches";
  }
  for (const context of contexts) {
    await gh.post(`/repos/${repoPath(repo)}/statuses/${sha}`, {
      state: "success",
      context,
      description,
      target_url: url
    });
    io.log(`${context}: success (${description})`);
  }
}
function refuseStart(io, reason) {
  io.error(reason);
  throw new Halt(1);
}
function finish(io, event, dryRun, decision, reason, fail2) {
  io.output("decision", decision);
  io.output("reason", reason);
  io.log(`${decision}: ${reason}`);
  const lines = ["### E2E Tests Dispatch", "", `- Decision: \`${decision}\``, `- ${reason}`];
  if (dryRun) lines.push("- Dry run: nothing dispatched");
  io.summary(`${lines.join("\n")}
`);
  if (fail2 && event === "workflow_dispatch") {
    io.error(reason);
    throw new Halt(1);
  }
  io.notice(reason);
  throw new Halt(0);
}
async function pullsFor(gh, repo, sha, io, event, dryRun) {
  try {
    const pulls = await gh.json(`/repos/${repoPath(repo)}/commits/${sha}/pulls`);
    if (!Array.isArray(pulls)) throw new GitHubError(0, "pulls response was not a list");
    return pulls;
  } catch (e) {
    if (!(e instanceof GitHubError)) throw e;
    finish(io, event, dryRun, "refuse", `could not list pull requests for ${sha}`, false);
  }
}
var REPO_FULL_NAME = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
async function forkPullsFor(gh, repo, runRepo, runBranch, io, event, dryRun) {
  if (!REPO_FULL_NAME.test(runRepo) || !runBranch) return [];
  const owner = runRepo.split("/")[0];
  try {
    const head = encodeURIComponent(`${owner}:${runBranch}`);
    const pulls = await gh.json(`/repos/${repoPath(repo)}/pulls?state=open&head=${head}&per_page=100`);
    if (!Array.isArray(pulls)) throw new GitHubError(0, "pulls response was not a list");
    return pulls;
  } catch (e) {
    if (!(e instanceof GitHubError)) throw e;
    finish(io, event, dryRun, "refuse", `could not list pull requests of ${runRepo} ${runBranch}`, false);
  }
}
function pick(pulls, repo, sha, branch) {
  const matches = pulls.filter(
    (pull) => pull.state === "open" && pull.head?.sha === sha && pull.head?.ref === branch && (pull.head?.repo?.full_name ?? "") === repo && TRUSTED.test(pull.base?.ref ?? "")
  ).sort((a, b) => (a.number ?? 0) - (b.number ?? 0));
  const number = matches[0]?.number;
  return number == null ? "" : String(number);
}
function pickFromEvent(raw, sha, branch) {
  if (!raw) return "";
  const pulls = JSON.parse(raw);
  if (!Array.isArray(pulls)) return "";
  for (const pull of pulls) {
    if (pull?.head?.sha === sha && pull.head?.ref === branch && pull.number != null) return String(pull.number);
  }
  return "";
}
async function filterPullRequest(gh, repo, pr, pathsJson, changedFiles) {
  let names;
  try {
    const labels = await gh.pages(`/repos/${repoPath(repo)}/issues/${pr}/labels?per_page=100`);
    names = labels.map((label) => label.name ?? "");
  } catch {
    return { decision: "dispatch", reason: `labels of pull request ${pr} could not be read; running E2E` };
  }
  if (names.includes("E2E/Override"))
    return { decision: "skip", reason: `E2E/Override is set on pull request ${pr}` };
  if (!pathsJson.trim()) return { decision: "dispatch", reason: "the path list is empty; running E2E" };
  let files;
  try {
    files = await gh.pages(`/repos/${repoPath(repo)}/pulls/${pr}/files?per_page=100`);
  } catch {
    return { decision: "dispatch", reason: `the file list of pull request ${pr} could not be read; running E2E` };
  }
  const listed = files.length;
  if (!/^[0-9]+$/.test(changedFiles) || listed >= 3e3 || listed !== Number(changedFiles)) {
    if (listed >= 3e3)
      return {
        decision: "dispatch",
        reason: `the file list of pull request ${pr} reached the 3000-file API limit; running E2E`
      };
    if (/^[0-9]+$/.test(changedFiles))
      return {
        decision: "dispatch",
        reason: `the file list of pull request ${pr} lists ${listed} of ${changedFiles} changed files; running E2E`
      };
    return {
      decision: "dispatch",
      reason: `the file list of pull request ${pr} could not be checked against its changed files; running E2E`
    };
  }
  const tsv = files.map((file) => `${file.filename ?? ""}	${file.previous_filename ?? ""}`).join("\n");
  const result = impact(pathsJson, tsv);
  if (result === "miss")
    return { decision: "skip", reason: `pull request ${pr} has no app-impacting files`, files: tsv };
  if (result === "hit")
    return { decision: "dispatch", reason: `pull request ${pr} changes app-impacting files`, files: tsv };
  return { decision: "dispatch", reason: "the impact filter failed; running E2E", files: tsv };
}
function addLanes(lanes2, extra) {
  const chosen = lanes2.split(",");
  for (const lane of extra) if (!chosen.includes(lane)) chosen.push(lane);
  return chosen.join(",");
}
var COMMIT_FILE_LIMIT = 300;
async function pushBefore(gh, repo, branch, sha) {
  try {
    const events = await gh.json(`/repos/${repoPath(repo)}/events?per_page=100`);
    if (!Array.isArray(events)) return void 0;
    for (const event of events) {
      if (event?.type !== "PushEvent" || event.payload?.head !== sha || event.payload.ref !== `refs/heads/${branch}`)
        continue;
      const before = (event.payload.before ?? "").toLowerCase();
      if (/^0+$/.test(before)) return "";
      return SHA.test(before) ? before : void 0;
    }
  } catch {
  }
  return void 0;
}
async function pushTouchesSso(gh, repo, branch, sha) {
  try {
    const before = await pushBefore(gh, repo, branch, sha);
    if (!before) return true;
    const url = `/repos/${repoPath(repo)}/compare/${before}...${sha}?per_page=${COMMIT_FILE_LIMIT}`;
    const commit = await gh.json(url);
    const files = commit.files;
    if (!Array.isArray(files) || files.length >= COMMIT_FILE_LIMIT) return true;
    return touchesSso(files.map((file) => `${file.filename ?? ""}	${file.previous_filename ?? ""}`).join("\n"));
  } catch {
    return true;
  }
}
async function skipBlocker(gh, repo, pr, sha) {
  let pulls;
  try {
    pulls = await gh.pages(`/repos/${repoPath(repo)}/commits/${sha}/pulls?per_page=100`);
  } catch {
    return `the pull requests of ${sha} could not be read; running E2E`;
  }
  const heads = pulls.filter((pull) => pull.state === "open" && pull.head?.sha === sha && pull.number != null).map((pull) => String(pull.number));
  if (!heads.includes(pr)) return `pull request ${pr} moved off ${sha} while its files were read; running E2E`;
  const others = heads.filter((number) => number !== pr);
  if (others.length > 0) return `${sha} is also the head of pull request ${others.join(", ")}; running E2E`;
  return void 0;
}
function cleanLanes(raw) {
  const seen = /* @__PURE__ */ new Set();
  const lanes2 = [];
  for (const name of raw.split(",")) {
    if (!name) continue;
    if (!isLane(name)) return { lanes: "", error: `unknown lane ${name}` };
    if (!seen.has(name)) {
      seen.add(name);
      lanes2.push(name);
    }
  }
  if (lanes2.length === 0) return { lanes: "", error: "lanes names no lane" };
  return { lanes: lanes2.join(",") };
}

// src/stage.ts
import { copyFile, lstat, mkdir as mkdir2, readdir, rm as rm2 } from "fs/promises";
import { basename, dirname as dirname2, isAbsolute, join as join2, relative, resolve, sep } from "path";
async function filesUnder(dir, rel = "") {
  const out = [];
  for (const entry of await readdir(join2(dir, rel))) {
    const path = join2(rel, entry);
    const info = await lstat(join2(dir, path));
    if (info.isDirectory()) out.push(...await filesUnder(dir, path));
    else if (info.isFile()) out.push(path);
    else throw new Error(`${path} is not a regular file`);
  }
  return out;
}
var within = (dir, path) => {
  const rel = relative(resolve(dir), resolve(path));
  return rel === "" || rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
};
async function stage(env, io) {
  const target = envValue(env, "TARGET");
  const src = envValue(env, "SRC");
  const dest = envValue(env, "DEST");
  const workspace = envValue(env, "GITHUB_WORKSPACE");
  if (!isTarget(target)) refuse(io, `stage needs a target, not ${target}`);
  if (!isAbsolute(src) || !isAbsolute(dest) || workspace && within(workspace, dest))
    refuse(io, "stage reads an absolute SRC and writes only an absolute DEST outside the workspace");
  await mkdir2(dest, { recursive: true });
  if ((await readdir(dest)).length > 0) refuse(io, `${dest} is not empty`);
  let files;
  try {
    files = await filesUnder(src);
  } catch (e) {
    return refuse(io, `the build's artifact cannot be staged: ${e.message}`);
  }
  const members = memberPatterns(target).map((pattern) => ({
    pattern,
    name: patternRegExp(basename(pattern))
  })).map((m) => ({ ...m, matches: files.filter((file) => m.name.test(basename(file))) }));
  for (const file of files) {
    if (!members.some((m) => m.name.test(basename(file)))) refuse(io, `${file} is not part of the ${target} build`);
  }
  for (const m of members) {
    if (m.matches.length !== 1) refuse(io, `${m.pattern} matches ${m.matches.length} files, not one`);
  }
  const staged = members.map((m) => join2(dirname2(m.pattern), basename(m.matches[0])));
  const problem = membersProblem(target, staged);
  if (problem) refuse(io, problem);
  try {
    for (const [i, m] of members.entries()) {
      await mkdir2(join2(dest, dirname2(staged[i])), { recursive: true });
      await copyFile(join2(src, m.matches[0]), join2(dest, staged[i]));
    }
  } catch (e) {
    await rm2(dest, { recursive: true, force: true });
    return refuse(io, `the build's files could not be staged: ${e.message}`);
  }
  io.output("dest", dest);
  io.log(`staged ${staged.length} file(s) of the ${target} build: ${staged.join(", ")}`);
}

// src/run.ts
var ActionError = class extends Error {
};
ActionError.prototype.name = "ActionError";
async function run2(name, env) {
  const io = runnerIo(env);
  const gh = github(envValue(env, "GH_TOKEN"));
  switch (name) {
    case "decide":
      return decide(env, gh, io);
    case "start":
      return start(env, gh, io);
    case "statuses":
      return statuses(env, gh, io);
    case "fingerprints":
      return fingerprints(env, gh, io);
    case "fingerprint":
      return fingerprint(env, gh, io);
    case "build-start":
      return buildStart(env, gh, io);
    case "finalize":
      return finalize(env, gh, io);
    case "build-refused":
      return buildRefused(env, gh, io);
    case "lanes":
      return lanes(io);
    case "build-source":
      return buildSource(env, gh, io);
    case "restore-fallback":
      return restoreFallback(env, gh, io);
    case "stage":
      return stage(env, io);
    default:
      throw new ActionError(
        `no action ${JSON.stringify(name ?? "")}; the bundle runs decide, start, statuses, fingerprints, fingerprint, build-start, finalize, build-refused, lanes, build-source, restore-fallback, stage`
      );
  }
}

// src/index.ts
function fail(e) {
  if (e instanceof Halt) {
    process.exitCode = e.code;
    return;
  }
  const message = e instanceof ActionError || e instanceof Error ? e.message : String(e);
  console.error(`::error::${message.replaceAll("%", "%25").replaceAll("\r", "%0D").replaceAll("\n", "%0A")}`);
  process.exitCode = 1;
}
run2(process.argv[2], process.env).catch(fail);
