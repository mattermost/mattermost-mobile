import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { BUILD_NAME_OF, memberPatterns } from "./manifest.ts";

/**
 * Guards the new E2E pipeline's files against what #10394 removed and the shared-cache plan forbids: an artifact of a
 * whole android/app/build, an always() && hashFiles() guard on an upload or save, the build cache's AWS keys. It also
 * holds each build's upload to the files builds-manifest.json names.
 */
const ACTION = fileURLToPath(new URL("..", import.meta.url));
const WORKFLOWS = join(ACTION, "..", "..", "workflows");
const NEW_WORKFLOWS = [
    "e2e-test-dispatch.yml",
    "e2e-test-setup.yml",
    "e2e-test-ci.yml",
    "e2e-test-build.yml",
    "e2e-test-app-build.yml",
];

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
