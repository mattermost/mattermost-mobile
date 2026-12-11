// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

/* eslint-disable no-console */

// Picks a fixed-size subset of the Detox specs for a pull request run, so a PR lane fits its time budget.
// The subset depends only on the PR number and on each spec's path, so every push to the same PR runs the same
// specs, and a spec added or removed on the branch changes at most one pick. Prints the specs, relative to the detox directory and separated by spaces, which is the format of
// dispatch-begin's detox-specs input.
//
//   node utils/select-pr-specs.js --config ios.sim.debug --pr 9272 --count 20

const {spawnSync} = require('node:child_process');
const crypto = require('node:crypto');
const path = require('node:path');

const {parseArgs} = require('./cli-args');

const SPEC_SUFFIX = '.e2e.ts';

/**
 * Picks `count` specs, the same ones for the same PR number. Each spec is ranked by a hash of the PR number and its
 * path, so adding or removing a spec changes at most one pick, and the input order never matters.
 * @param {string[]} specs
 * @param {number} prNumber
 * @param {number} count
 * @returns {string[]} Returns the chosen specs, sorted.
 */
function selectSpecs(specs, prNumber, count) {
    const rank = (spec) => crypto.createHash('sha256').update(`${prNumber}:${spec}`).digest('hex');
    return [...new Set(specs)].
        map((spec) => ({spec, rank: rank(spec)})).
        sort((a, b) => (a.rank < b.rank ? -1 : 1)).
        slice(0, count).
        map(({spec}) => spec).
        sort();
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
    const chosen = selectSpecs(specs, prNumber, count);
    console.error(`selected ${chosen.length} of ${specs.length} specs for PR ${prNumber}`);
    console.log(chosen.join(' '));
}

if (require.main === module) {
    main();
}

module.exports = {selectSpecs};
