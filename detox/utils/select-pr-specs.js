// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

/* eslint-disable no-console */

// Picks a fixed-size subset of the Detox specs for a pull request run, so a PR lane fits its time budget.
// The subset depends only on the PR number and on each spec's path, so every push to the same PR runs the same
// specs, and a spec added or removed on the branch changes at most one pick. Prints the specs, relative to the detox directory and separated by spaces, which is the format of
// dispatch-begin's detox-specs input.
//
// Specs the pull request adds (--required, newline-separated paths) are always included, up to the count, so new
// coverage is never dropped from its own PR run. The rest of the count is filled by the hash ranking.
//
//   node utils/select-pr-specs.js --config ios.sim.debug --pr 9272 --count 20 [--required "$ADDED_SPECS"]

const {spawnSync} = require('node:child_process');
const crypto = require('node:crypto');
const path = require('node:path');

const {parseArgs} = require('./cli-args');

const SPEC_SUFFIX = '.e2e.ts';

/**
 * Picks `count` specs, the same ones for the same PR number. Each spec is ranked by a hash of the PR number and its
 * path, so adding or removing a spec changes at most one pick, and the input order never matters. Required specs come
 * first, ranked the same way if there are more than `count`, and the ranking fills what is left.
 * @param {string[]} specs
 * @param {number} prNumber
 * @param {number} count
 * @param {string[]} [required] Specs to include; any that are not in `specs` are ignored.
 * @returns {string[]} Returns the chosen specs, sorted.
 */
function selectSpecs(specs, prNumber, count, required = []) {
    const rank = (spec) => crypto.createHash('sha256').update(`${prNumber}:${spec}`).digest('hex');
    const ranked = [...new Set(specs)].
        map((spec) => ({spec, rank: rank(spec), required: required.includes(spec)})).
        sort((a, b) => {
            if (a.required !== b.required) {
                return a.required ? -1 : 1;
            }
            if (a.rank === b.rank) {
                return 0;
            }
            return a.rank < b.rank ? -1 : 1;
        });
    return ranked.
        slice(0, count).
        map(({spec}) => spec).
        sort();
}

/**
 * Turns repository-relative paths, one per line, into paths relative to the detox directory.
 * @param {string} text
 * @returns {string[]}
 */
function parseRequired(text) {
    return text.
        split('\n').
        map((line) => line.trim().replace(/^detox\//, '')).
        filter((line) => line.endsWith(SPEC_SUFFIX));
}

/**
 * Lists the specs a Detox configuration runs, relative to the detox directory.
 * @param {string} config
 * @param {string} detoxDir
 * @returns {string[]}
 */
function listSpecs(config, detoxDir) {
    const result = spawnSync('npx', ['detox', 'test', '-c', config, '--listTests'], {cwd: detoxDir, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024});
    if (result.status !== 0) {
        throw new Error(`detox --listTests failed with status ${result.status}: ${result.stderr}`);
    }
    return result.stdout.
        split('\n').
        map((line) => line.trim()).
        filter((line) => line.endsWith(SPEC_SUFFIX)).
        map((line) => (path.isAbsolute(line) ? path.relative(detoxDir, line) : line));
}

function main() {
    const args = parseArgs(process.argv);
    const prNumber = Number(args.pr);
    const count = Number(args.count);
    if (!args.config || !Number.isInteger(prNumber) || prNumber < 1 || !Number.isInteger(count) || count < 1) {
        console.error('usage: select-pr-specs.js --config <detox config> --pr <number> --count <number>');
        process.exit(2);
    }

    const specs = listSpecs(args.config, path.resolve(args.dir || '.'));
    if (specs.length === 0) {
        console.error(`no specs listed for ${args.config}`);
        process.exit(1);
    }
    const required = parseRequired(args.required && args.required !== 'true' ? args.required : '').filter((spec) => specs.includes(spec));
    const chosen = selectSpecs(specs, prNumber, count, required);
    console.error(`selected ${chosen.length} of ${specs.length} specs for PR ${prNumber}, ${Math.min(required.length, count)} of them added by the PR`);
    console.log(chosen.join(' '));
}

if (require.main === module) {
    main();
}

module.exports = {selectSpecs, parseRequired};
