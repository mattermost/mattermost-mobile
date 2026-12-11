// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

/* eslint-disable no-console */

// Picks a fixed-size subset of the Detox specs for a pull request run, so a PR lane fits its time budget.
// The subset depends only on the PR number and on the spec list, so every push to the same PR runs the same
// specs. Prints the specs, relative to the detox directory and separated by spaces, which is the format of
// dispatch-begin's detox-specs input.
//
//   node utils/select-pr-specs.js --config ios.sim.debug --pr 9272 --count 20

const {spawnSync} = require('node:child_process');
const path = require('node:path');

const {parseArgs} = require('./cli-args');

const SPEC_SUFFIX = '.e2e.ts';

/**
 * mulberry32: a small seeded PRNG, so the shuffle is the same on every runner and Node version.
 * @param {number} seed
 * @returns {() => number} Returns a float in [0, 1).
 */
function seededRandom(seed) {
    let state = seed >>> 0;
    return () => {
        state = (state + 0x6D2B79F5) >>> 0;
        let t = state;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

/**
 * Picks `count` specs, the same ones for the same PR number and spec list.
 * @param {string[]} specs
 * @param {number} prNumber
 * @param {number} count
 * @returns {string[]} Returns the chosen specs, sorted.
 */
function selectSpecs(specs, prNumber, count) {
    const pool = [...new Set(specs)].sort();
    const random = seededRandom(prNumber);

    // Fisher-Yates over the sorted list, so the input order never matters.
    for (let i = pool.length - 1; i > 0; i--) {
        const j = Math.floor(random() * (i + 1));
        [pool[i], pool[j]] = [pool[j], pool[i]];
    }
    return pool.slice(0, count).sort();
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

module.exports = {selectSpecs, seededRandom};
