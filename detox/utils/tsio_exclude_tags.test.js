// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

/* eslint-disable no-process-env */

// CI config unit tests: run with `node --test detox/utils/tsio_exclude_tags.test.js`.

const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const {describe, it} = require('node:test');

const REPO_ROOT = path.join(__dirname, '..', '..');
const MAESTRO_DIR = path.join(REPO_ROOT, 'detox', 'maestro');
const EXCLUDE_TAGS = require('../maestro/config/tsio_exclude_tags.json');

// The flows the v1 lane runs from their own steps, each on the server config it needs.
const CONFIG_GATED = {
    ios: ['attach_logs_disabled_when_download_logs_off.yml', 'report_problem_link_mode.yml'],
    android: ['attach_logs_disabled_when_download_logs_off.yml', 'report_problem_link_mode.yml', 'report_problem_mail_mode.yml'],
};

function flowTags(file) {
    const block = (/^tags:[ \t]*\n((?:[ \t]+-[ \t]*.+\n?)+)/m).exec(fs.readFileSync(file, 'utf8'));
    return block ? [...block[1].matchAll(/^[ \t]+-[ \t]*['"]?([^'"\n]+?)['"]?[ \t]*$/gm)].map((m) => m[1].trim()) : [];
}

// What test-system-io-dispatch-begin's maestro discovery queues for maestro-dir detox/maestro and maestro-flow-path
// flows: every .yml under it but helper (_*) and picker (*_picker.yml) flows and those sharing an excluded tag.
function testSystemIoFlows(excludeTags) {
    const out = [];
    const walk = (dir) => {
        for (const entry of fs.readdirSync(dir, {withFileTypes: true})) {
            const full = path.join(dir, entry.name);
            if (entry.isDirectory()) {
                walk(full);
            } else if ((/\.ya?ml$/).test(entry.name) && !(/^_/).test(entry.name) && !(/_picker\.ya?ml$/).test(entry.name) &&
                !flowTags(full).some((tag) => excludeTags.includes(tag))) {
                out.push(path.relative(REPO_ROOT, full));
            }
        }
    };
    walk(path.join(MAESTRO_DIR, 'flows'));
    return out.sort();
}

// The flows run_ci_batches.sh's batches run on the platform, by its own should_skip_flow.
function batchFlows(platform) {
    const script = `
        set -euo pipefail
        runner=detox/maestro/scripts/run_ci_batches.sh
        eval "$(sed -n -e '/^EXCLUDE_TAGS_FILE=/p' -e '/^load_exclude_tags() {$/,/^}$/p' -e '/^should_skip_flow() {$/,/^}$/p' "$runner")"
        EXCLUDE_TAGS_STR=$(load_exclude_tags)
        for dir in $(sed -n 's/^DEFAULT_FLOW_PATH="\\(.*\\)"$/\\1/p' "$runner"); do
          for flow in $(find "$dir" -maxdepth 1 -name '*.yml' | sort); do
            should_skip_flow "$flow" || echo "$flow"
          done
        done
    `;
    const out = execFileSync('bash', ['-c', script], {cwd: REPO_ROOT, env: {...process.env, REPO_ROOT, PLATFORM: platform}, encoding: 'utf8'});
    return out.trim().split('\n');
}

describe('tsio_exclude_tags.json', () => {
    for (const platform of ['ios', 'android']) {
        it(`should leave Test System IO the ${platform} batch flows and config-gated flows, and nothing else`, () => {
            const expected = [...batchFlows(platform), ...CONFIG_GATED[platform].map((flow) => `detox/maestro/flows/account/${flow}`)].sort();

            assert.deepEqual(testSystemIoFlows(EXCLUDE_TAGS[platform]), expected);
        });
    }
});
