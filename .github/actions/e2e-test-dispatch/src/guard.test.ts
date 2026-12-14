import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { DEFAULT_LANES, LANES, SSO_LANES } from "./common.ts";
import { BUILD_NAME_OF, memberPatterns } from "./manifest.ts";

/**
 * Guards the new E2E pipeline's files against what #10394 removed and the shared-cache plan forbids: an artifact of a
 * whole android/app/build, an always() && hashFiles() guard on an upload or save, any AWS key. It also holds each
 * build's upload to the files builds-manifest.json names, and the build cache's trust model: only
 * e2e-test-stack-cache.yml talks to the cache, jobs that call it hold id-token and no secret, and an archive is
 * unpacked in a job with no id-token.
 */
const ACTION = fileURLToPath(new URL("..", import.meta.url));
const WORKFLOWS = join(ACTION, "..", "..", "workflows");
const NEW_WORKFLOWS = [
    "e2e-test-dispatch.yml",
    "e2e-test-setup.yml",
    "e2e-test-ci.yml",
    "e2e-test-build.yml",
    "e2e-test-app-build.yml",
    "e2e-test-stack-cache.yml",
];
const CACHE_WORKFLOW = "e2e-test-stack-cache.yml";

interface Step {
    text: string;
    name: string;
    uses: string;
}

/** The steps of every `steps:` list in a workflow or composite action, as blocks of text. */
function stepsOf(text: string): Step[] {
    const lines = text.split("\n");
    const steps: Step[] = [];
    const indentOf = (line: string) => line.length - line.trimStart().length;
    for (let i = 0; i < lines.length; i++) {
        if (!/^\s*steps:\s*$/.test(lines[i])) continue;
        const parent = indentOf(lines[i]);
        let itemIndent = -1;
        let current: string[] = [];
        const flush = () => {
            if (current.length === 0) return;
            const block = current.join("\n");
            steps.push({
                text: block,
                name: /^\s*(?:- )?name:\s*(.+?)\s*$/m.exec(block)?.[1] ?? "",
                uses: /^\s*(?:- )?uses:\s*(\S+)/m.exec(block)?.[1] ?? "",
            });
            current = [];
        };
        for (let j = i + 1; j < lines.length; j++) {
            const line = lines[j];
            if (line.trim() === "" || line.trim().startsWith("#")) {
                if (current.length > 0) current.push(line);
                continue;
            }
            if (indentOf(line) <= parent && !line.trimStart().startsWith("- ")) break;
            if (itemIndent < 0) itemIndent = indentOf(line);
            if (indentOf(line) === itemIndent && line.trimStart().startsWith("- ")) flush();
            current.push(line);
        }
        flush();
    }
    return steps;
}

/** The lines of a step's `path:` input: one value, or a block of them. */
function pathsOf(step: Step): string[] {
    const lines = step.text.split("\n");
    const at = lines.findIndex((line) => /^\s*path:/.test(line));
    if (at < 0) return [];
    const unquote = (value: string) => value.trim().replace(/^(['"])(.*)\1$/, "$2");
    const inline = lines[at].replace(/^\s*path:\s*/, "");
    if (!/^[|>][+-]?$/.test(inline.trim())) return [unquote(inline)];
    const indent = lines[at].length - lines[at].trimStart().length;
    const out: string[] = [];
    for (const line of lines.slice(at + 1)) {
        if (line.trim() === "") continue;
        if (line.length - line.trimStart().length <= indent) break;
        out.push(unquote(line));
    }
    return out;
}

const isUpload = (step: Step) => /^actions\/upload-artifact@/.test(step.uses);
const isUploadOrSave = (step: Step) =>
    isUpload(step) || /^actions\/cache@/.test(step.uses) || /s3-build-cache/.test(step.uses);

const WHOLE_BUILD = /(?:^|\/)android\/app\/build(?:\/(?:\*{1,2}(?:\/\*)?)?)?$/;

/** What a file of the pipeline must not hold, whatever it uploads. */
export function forbiddenProblems(file: string, text: string): string[] {
    const problems: string[] = [];
    if (/MM_MOBILE_E2E_BUILD_CACHE_READ|MM_MOBILE_DETOX_AWS/.test(text))
        problems.push(`${file}: references the build cache's AWS secrets`);
    if (
        /configure-aws-credentials|aws-access-key-id|AWS_ACCESS_KEY_ID|AWS_SECRET_ACCESS_KEY|BUILD_CACHE_BUCKET/i.test(
            text,
        )
    )
        problems.push(`${file}: holds an AWS access key or the old build cache bucket`);
    if (/^\s*pull_request_target:/m.test(text)) problems.push(`${file}: runs on pull_request_target`);
    if (/cache-path:\s*['"]?android\/app\/build\/?['"]?\s*$/m.test(text))
        problems.push(`${file}: passes cache-path: 'android/app/build'`);
    for (const step of stepsOf(text)) {
        const label = `${file}: step "${step.name || step.uses}"`;
        if (isUpload(step) && pathsOf(step).some((path) => WHOLE_BUILD.test(path)))
            problems.push(`${label} uploads the whole android/app/build`);
        if (isUploadOrSave(step) && /always\(\)\s*&&\s*hashFiles\(/.test(step.text))
            problems.push(`${label} is guarded by always() && hashFiles(`);
    }
    return problems;
}

/** The path as the lanes see it: no runner.temp prefix of a restore, and ** between android/app/build and outputs kept out. */
const normalize = (path: string) =>
    path
        .replace(/^\$\{\{ runner\.temp \}\}\/e2e-build\//, "")
        .replace("android/app/build/**/outputs/", "android/app/build/outputs/");

const sorted = (list: readonly string[]) => [...list].sort();

/** What each build's artifact and Detox verify step must name: the manifest's members, exactly. */
export function manifestProblems(file: string, text: string): string[] {
    const problems: string[] = [];
    const artifacts = [
        { prefix: "ios-build-simulator-", target: "ios" },
        { prefix: "android-build-files-", target: "android-detox" },
        { prefix: "android-maestro-build-files-", target: "android-maestro" },
    ] as const;
    for (const step of stepsOf(text)) {
        const label = `${file}: step "${step.name || step.uses}"`;
        if (isUpload(step)) {
            const artifact = artifacts.find(({ prefix }) => step.text.includes(`name: ${prefix}`));
            if (!artifact) continue;
            const want = memberPatterns(artifact.target);
            const got = pathsOf(step).map(normalize);
            if (JSON.stringify(sorted(got)) !== JSON.stringify(sorted(want)))
                problems.push(
                    `${label} uploads ${JSON.stringify(got)}, not ${BUILD_NAME_OF[artifact.target]}'s ${JSON.stringify(want)}`,
                );
            if (!/^\s*if-no-files-found:\s*error\s*$/m.test(step.text))
                problems.push(`${label} lacks if-no-files-found: error`);
            if (/always\(\)|hashFiles\(/.test(step.text))
                problems.push(`${label} is conditional on files; it must fail when one is missing`);
        }
        if (/^Verify Detox APKs$/.test(step.name)) {
            const want = memberPatterns("android-detox");
            const got = step.text.match(/android\/app\/build\/outputs\/apk\/[^\s\\"';]+/g) ?? [];
            if (JSON.stringify(sorted(got)) !== JSON.stringify(sorted(want)))
                problems.push(`${label} checks ${JSON.stringify(got)}, not ${JSON.stringify(want)}`);
        }
    }
    return problems;
}

const CACHE_ACTION = /mattermost-test-automation-toolkit\/actions\/e2e-test-stack\/cache@[0-9a-f]{40}\b/;

/** The jobs of a workflow: each key two spaces in under jobs:, with its block of text. */
function jobsOf(text: string): { id: string; text: string }[] {
    const lines = text.split("\n");
    const start = lines.findIndex((line) => /^jobs:\s*$/.test(line));
    if (start < 0) return [];
    const jobs: { id: string; lines: string[] }[] = [];
    for (const line of lines.slice(start + 1)) {
        if (/^\S/.test(line)) break;
        const id = /^ {2}([A-Za-z0-9_-]+):\s*$/.exec(line)?.[1];
        if (id) jobs.push({ id, lines: [] });
        jobs.at(-1)?.lines.push(line);
    }
    return jobs.map((job) => ({ id: job.id, text: job.lines.join("\n") }));
}

/**
 * The cache role trusts only e2e-test-stack-cache.yml. Outside it, a job reaches the cache only by calling it, with
 * id-token and contents: read and no secret; the cache action runs only for unpack, in a job with no id-token.
 */
export function cacheTrustProblems(file: string, text: string): string[] {
    const problems: string[] = [];
    const isCacheWorkflow = file === CACHE_WORKFLOW;
    for (const job of jobsOf(text)) {
        const label = `${file}: job "${job.id}"`;
        if (/^\s*uses:\s*\.\/\.github\/workflows\/e2e-test-stack-cache\.yml\s*$/m.test(job.text)) {
            if (!/^\s*id-token:\s*write\s*$/m.test(job.text))
                problems.push(`${label} calls the cache without id-token: write`);
            if (!/^\s*contents:\s*read\s*$/m.test(job.text))
                problems.push(`${label} calls the cache without contents: read`);
            if (/^\s*secrets:/m.test(job.text)) problems.push(`${label} passes secrets to the cache workflow`);
            if (/^\s*(?:strategy|steps):/m.test(job.text))
                problems.push(`${label} is not a plain call of the cache workflow`);
        }
        if (!isCacheWorkflow && CACHE_ACTION.test(job.text)) {
            for (const step of stepsOf(job.text).filter((step) => CACHE_ACTION.test(step.uses))) {
                if (!/^\s*mode:\s*unpack\s*$/m.test(step.text))
                    problems.push(`${label} runs the cache action outside the cache workflow, other than to unpack`);
            }
            if (/^\s*id-token:/m.test(job.text)) problems.push(`${label} unpacks a build with id-token`);
        }
    }
    return problems;
}

/** The files of the new pipeline, relative to the repository's .github. */
function pipelineFiles(): string[] {
    const files = [
        ...NEW_WORKFLOWS,
        ...readdirSync(WORKFLOWS).filter((name) => /^e2e-.*-template-v2\.yml$/.test(name)),
    ].map((name) => join(WORKFLOWS, name));
    const walk = (dir: string) => {
        for (const entry of readdirSync(dir, { withFileTypes: true })) {
            const path = join(dir, entry.name);
            if (entry.isDirectory()) {
                if (entry.name !== "node_modules") walk(path);
            } else if (!/\.test\.ts$/.test(entry.name) && entry.name !== "package-lock.json") files.push(path);
        }
    };
    walk(ACTION);
    return files;
}

const read = (path: string) => readFileSync(path, "utf8");
const name = (path: string) => relative(join(ACTION, "..", ".."), path);

test("the new pipeline's files hold nothing the guard forbids", () => {
    const files = pipelineFiles();
    assert.ok(files.length > 20);
    assert.deepEqual(
        files.flatMap((path) => forbiddenProblems(name(path), read(path))),
        [],
    );
});

test("only the cache workflow's own jobs reach the cache, and a build is unpacked with no id-token", () => {
    const files = pipelineFiles().filter((path) => path.endsWith(".yml"));
    const problems = files.flatMap((path) => cacheTrustProblems(name(path).replace(/^workflows\//, ""), read(path)));
    assert.deepEqual(problems, []);
    const calls = files.filter((path) => /uses:\s*\.\/\.github\/workflows\/e2e-test-stack-cache\.yml/.test(read(path)));
    assert.deepEqual(calls.map((path) => name(path)).sort(), [
        "workflows/e2e-test-app-build.yml",
        "workflows/e2e-test-ci.yml",
        "workflows/e2e-test-dispatch.yml",
    ]);
    const wrapper = read(join(WORKFLOWS, CACHE_WORKFLOW));
    assert.match(wrapper, /caller-key: mobile\b/);
    assert.match(wrapper, /role\/e2e-test-stack-ci-mobile\$/);
    assert.match(wrapper, /\.github\/actions\/e2e-test-dispatch\/builds-manifest\.json/);
    assert.equal(/secrets\./.test(wrapper), false);
});

test("the cache trust guard fails a stray use of the cache and a build unpacked with id-token", () => {
    const action = "mattermost/mattermost-test-automation-toolkit/actions/e2e-test-stack/cache@" + "a".repeat(40);
    const job = (permissions: string, body: string) => `jobs:\n  j:\n    permissions:\n${permissions}\n${body}\n`;
    const call = "    uses: ./.github/workflows/e2e-test-stack-cache.yml\n    with:\n      mode: lookup";
    assert.deepEqual(cacheTrustProblems("a.yml", job("      contents: read\n      id-token: write", call)), []);
    assert.match(cacheTrustProblems("a.yml", job("      contents: read", call)).join("\n"), /without id-token/);
    assert.match(cacheTrustProblems("a.yml", job("      id-token: write", call)).join("\n"), /without contents: read/);
    assert.match(
        cacheTrustProblems(
            "a.yml",
            job("      contents: read\n      id-token: write", `${call}\n    secrets: inherit`),
        ).join("\n"),
        /passes secrets/,
    );
    const step = (mode: string) => `    steps:\n      - uses: ${action} # x\n        with:\n          mode: ${mode}`;
    assert.deepEqual(cacheTrustProblems("a.yml", job("      contents: read", step("unpack"))), []);
    assert.match(
        cacheTrustProblems("a.yml", job("      contents: read", step("save"))).join("\n"),
        /other than to unpack/,
    );
    assert.match(
        cacheTrustProblems("a.yml", job("      contents: read\n      id-token: write", step("unpack"))).join("\n"),
        /unpacks a build with id-token/,
    );
    assert.deepEqual(cacheTrustProblems(CACHE_WORKFLOW, job("      id-token: write", step("save"))), []);
});

test("the new pipeline's build uploads and Detox verify step name exactly the manifest's files", () => {
    const problems = NEW_WORKFLOWS.flatMap((file) => manifestProblems(file, read(join(WORKFLOWS, file))));
    assert.deepEqual(problems, []);
    const build = stepsOf(read(join(WORKFLOWS, "e2e-test-build.yml")));
    const restore = stepsOf(read(join(WORKFLOWS, "e2e-test-ci.yml")));
    for (const steps of [build, restore]) {
        for (const prefix of ["ios-build-simulator-", "android-build-files-", "android-maestro-build-files-"])
            assert.equal(steps.filter((step) => isUpload(step) && step.text.includes(`name: ${prefix}`)).length, 1);
    }
    assert.equal(build.filter((step) => step.name === "Verify Detox APKs").length, 1);
});

const upload = (
    path: string,
    extra = "          if-no-files-found: error\n",
    name = "android-build-files-${{ github.run_id }}",
) =>
    `jobs:\n  build:\n    steps:\n      - name: Upload\n        uses: actions/upload-artifact@043fb46d1a93c77aae656e7c1c64a875d1fc6a0a # v7.0.1\n        with:\n          name: ${name}\n          path: ${path}\n${extra}`;
const DEBUG = "android/app/build/**/outputs/apk/debug/app-debug.apk";
const TEST = "android/app/build/**/outputs/apk/androidTest/debug/app-debug-androidTest.apk";

test("the guard fails on each forbidden pattern", () => {
    const cases: [string, string, RegExp][] = [
        ["a glob of the whole build", upload('"android/app/build/**/*"'), /uploads the whole android\/app\/build/],
        ["the build directory", upload("android/app/build/"), /uploads the whole android\/app\/build/],
        [
            "a restore's whole build",
            upload('"${{ runner.temp }}/e2e-build/android/app/build/**/*"'),
            /uploads the whole android\/app\/build/,
        ],
        [
            "a block path of the whole build",
            upload("|\n            android/app/build/**\n"),
            /uploads the whole android\/app\/build/,
        ],
        [
            "cache-path",
            "        with:\n          cache-path: 'android/app/build'\n          mode: save\n",
            /passes cache-path: 'android\/app\/build'/,
        ],
        [
            "always() && hashFiles( on an upload",
            upload("x.zip", "").replace(
                "        with:",
                "        if: always() && hashFiles('x.zip') != ''\n        with:",
            ),
            /always\(\) && hashFiles\(/,
        ],
        [
            "always() && hashFiles( on a save",
            "jobs:\n  b:\n    steps:\n      - name: Save\n        if: >-\n          always() &&\n          hashFiles('a') != ''\n        uses: ./.github/actions/s3-build-cache\n",
            /always\(\) && hashFiles\(/,
        ],
        [
            "the read key",
            "      aws-access-key-id: ${{ secrets.MM_MOBILE_E2E_BUILD_CACHE_READ_AWS_ACCESS_KEY_ID }}\n",
            /AWS secrets/,
        ],
        ["the write key", "      K: ${{ secrets.MM_MOBILE_DETOX_AWS_SECRET_ACCESS_KEY }}\n", /AWS secrets/],
        ["an AWS credentials step", "      - uses: aws-actions/configure-aws-credentials@x\n", /AWS access key/],
        ["the old bucket variable", "      BUILD_CACHE_BUCKET: x\n", /AWS access key/],
        ["pull_request_target", "on:\n  pull_request_target:\n", /pull_request_target/],
    ];
    for (const [what, text, want] of cases) assert.match(forbiddenProblems("fixture.yml", text).join("\n"), want, what);
});

test("the guard passes the manifest's uploads and fails any other", () => {
    const ok = upload(`|\n            ${DEBUG}\n            ${TEST}\n`);
    assert.deepEqual(forbiddenProblems("fixture.yml", ok), []);
    assert.deepEqual(manifestProblems("fixture.yml", ok), []);
    const restore = upload(
        `|\n            \${{ runner.temp }}/e2e-build/${DEBUG}\n            \${{ runner.temp }}/e2e-build/${TEST}\n`,
    );
    assert.deepEqual(manifestProblems("fixture.yml", restore), []);

    const missing = manifestProblems("fixture.yml", upload(`|\n            ${DEBUG}\n`));
    assert.match(missing.join("\n"), /android-debug-build/);
    const extra = manifestProblems(
        "fixture.yml",
        upload(
            `|\n            ${DEBUG}\n            ${TEST}\n            android/app/build/**/outputs/apk/debug/other.apk\n`,
        ),
    );
    assert.match(extra.join("\n"), /other\.apk/);
    assert.match(
        manifestProblems("fixture.yml", upload(`|\n            ${DEBUG}\n            ${TEST}\n`, "")).join("\n"),
        /if-no-files-found/,
    );
    const guarded = upload(`|\n            ${DEBUG}\n            ${TEST}\n`).replace(
        "        with:",
        "        if: hashFiles('a') != ''\n        with:",
    );
    assert.match(manifestProblems("fixture.yml", guarded).join("\n"), /conditional on files/);

    const ios = (path: string) => upload(path, undefined, "ios-build-simulator-${{ github.run_id }}");
    assert.deepEqual(manifestProblems("fixture.yml", ios("Mattermost-simulator-*.app.zip")), []);
    assert.match(manifestProblems("fixture.yml", ios("Mattermost-simulator-*")).join("\n"), /ios-simulator-build/);
    const maestro = (path: string) => upload(path, undefined, "android-maestro-build-files-${{ github.run_id }}");
    assert.deepEqual(manifestProblems("fixture.yml", maestro("android/app/build/outputs/apk/release/*.apk")), []);
    assert.match(
        manifestProblems("fixture.yml", maestro("android/app/build/outputs/apk/release/")).join("\n"),
        /android-release-build/,
    );
});

test("the guard fails a Detox verify step that names other files", () => {
    const verify = (apks: string[]) =>
        `jobs:\n  b:\n    steps:\n      - name: Verify Detox APKs\n        run: |\n          for apk in ${apks.join(" ")}; do\n            [ -f "$apk" ] || exit 1\n          done\n`;
    const real = memberPatterns("android-detox");
    assert.deepEqual(manifestProblems("fixture.yml", verify([...real])), []);
    assert.match(manifestProblems("fixture.yml", verify([real[0]])).join("\n"), /checks/);
    assert.match(
        manifestProblems("fixture.yml", verify([...real, "android/app/build/outputs/apk/debug/x.apk"])).join("\n"),
        /checks/,
    );
});

/** An expression of a composite action that reads a context the runner does not give it. */
const UNAVAILABLE_IN_ACTIONS = /\$\{\{[^}]*\b(?:vars|secrets)\s*[.[]/;

function actionManifests(dir: string): string[] {
    return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
        const path = join(dir, entry.name);
        if (entry.isDirectory()) return entry.name === "node_modules" ? [] : actionManifests(path);
        return entry.name === "action.yml" || entry.name === "action.yaml" ? [path] : [];
    });
}

test("no composite action reads vars or secrets, which only a workflow can: it takes them as inputs", () => {
    const manifests = actionManifests(join(ACTION, ".."));
    assert.ok(manifests.length > 10);
    assert.ok(manifests.some((path) => path.endsWith("action.yaml")));
    assert.deepEqual(manifests.filter((path) => UNAVAILABLE_IN_ACTIONS.test(read(path))).map(name), []);
    assert.match("X: ${{ vars['E2E_X'] }}", UNAVAILABLE_IN_ACTIONS);
});

test("lane status jobs pass staging under the env name report-url-cli reads", () => {
    const cli = read(join(ACTION, "src", "report-url-cli.ts"));
    assert.match(cli, /process\.env\.USE_STAGING_TEST_SYSTEM_IO === "true"/);
    for (const workflow of ["e2e-test-ci.yml", "e2e-test-setup.yml"]) {
        const text = read(join(WORKFLOWS, workflow));
        assert.match(text, /USE_STAGING_TEST_SYSTEM_IO:\s+\$\{\{\s*vars\.E2E_USE_STAGING_TEST_SYSTEM_IO\s*\}\}/);
        assert.doesNotMatch(text, /USE_STAGING:/);
    }
});

test("every lane is wired through setup, E2E Tests and destroy, and the SSO lanes run their Detox configuration with Keycloak", () => {
    const setup = read(join(WORKFLOWS, "e2e-test-setup.yml"));
    const ci = read(join(WORKFLOWS, "e2e-test-ci.yml"));
    const destroy = read(join(WORKFLOWS, "e2e-test-stack-destroy.yml"));
    for (const lane of LANES) {
        assert.match(setup, new RegExp(`(?:^|\\|)\\s*${lane}\\s*[|)]`, "m"), `${lane} is not a lane setup accepts`);
        assert.match(ci, new RegExp(`^  ${lane}:$`, "m"), `${lane} has no job in e2e-test-ci.yml`);
        assert.match(
            ci,
            new RegExp(`^      lane: ${lane}$`, "m"),
            `${lane}'s job calls its template under another name`,
        );
        assert.match(destroy, new RegExp(`ci/destroy-${lane}$`, "m"), `${lane}'s batch is not destroyed on cancel`);
    }
    for (const [lane, config] of [
        ["detox-ios-sso", "ios.sim.sso.debug"],
        ["detox-android-sso", "android.emu.sso.debug"],
    ]) {
        const job = new RegExp(`^  ${lane}:\\n(?:(?!^  \\S).*\\n)*`, "m").exec(ci)?.[0] ?? "";
        assert.match(job, new RegExp(`detox_config: "${config}"`), `${lane} does not run ${config}`);
        assert.match(job, /services: "keycloak,openldap"/, `${lane} has no Keycloak and OpenLDAP`);
    }
});

test("the SSO lanes are never required checks: not in the dispatcher's required list, the label manager or triage's defaults", () => {
    const required = [
        read(join(ACTION, "src", "dispatch.ts")),
        read(join(WORKFLOWS, "e2e-label-manager.yml")),
        read(join(ACTION, "..", "e2e-triage", "action.yml")),
    ];
    for (const text of required) assert.doesNotMatch(text, /e2e-test\/detox-(ios|android)-sso/);
    assert.deepEqual(
        SSO_LANES.filter((lane) => (DEFAULT_LANES as readonly string[]).includes(lane)),
        [],
        "an automatic run must not start an SSO lane before its paths say so",
    );
});
