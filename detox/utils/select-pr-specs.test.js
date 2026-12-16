// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

// CI util unit tests: run with `node --test detox/utils/select-pr-specs.test.js`.

const assert = require('node:assert/strict');
const {describe, it} = require('node:test');

const {selectSpecs, parseRequired} = require('./select-pr-specs');

const SPECS = Array.from({length: 100}, (_, i) => `e2e/test/products/channels/spec_${String(i).padStart(3, '0')}.e2e.ts`);

describe('selectSpecs', () => {
    it('should pick the requested number of distinct specs from the list', () => {
        const chosen = selectSpecs(SPECS, 9272, 20);
        assert.equal(chosen.length, 20);
        assert.equal(new Set(chosen).size, 20);
        assert.ok(chosen.every((spec) => SPECS.includes(spec)));
    });

    it('should pick the same specs for the same PR number whatever the input order', () => {
        const first = selectSpecs(SPECS, 9272, 20);
        const second = selectSpecs([...SPECS].reverse(), 9272, 20);
        assert.deepEqual(second, first);
    });

    it('should pick different specs for different PR numbers', () => {
        assert.notDeepEqual(selectSpecs(SPECS, 9272, 20), selectSpecs(SPECS, 9273, 20));
    });

    it('should change at most one pick when a spec is added to the list', () => {
        const before = selectSpecs(SPECS, 9272, 20);
        const after = selectSpecs([...SPECS, 'e2e/test/products/channels/new_spec.e2e.ts'], 9272, 20);
        assert.ok(before.filter((spec) => !after.includes(spec)).length <= 1);
    });

    it('should always include the specs the PR adds and fill the rest from the ranking', () => {
        const added = ['e2e/test/products/channels/spec_098.e2e.ts', 'e2e/test/products/channels/spec_099.e2e.ts'];
        const chosen = selectSpecs(SPECS, 9272, 20, added);
        assert.equal(chosen.length, 20);
        assert.ok(added.every((spec) => chosen.includes(spec)));
    });

    it('should cap the pick at the count when the PR adds more specs than that', () => {
        const added = SPECS.slice(0, 30);
        const chosen = selectSpecs(SPECS, 9272, 20, added);
        assert.equal(chosen.length, 20);
        assert.ok(chosen.every((spec) => added.includes(spec)));
        assert.deepEqual(selectSpecs(SPECS, 9272, 20, [...added].reverse()), chosen);
    });

    it('should ignore required specs that are not in the list', () => {
        const chosen = selectSpecs(SPECS, 9272, 20, ['e2e/test/products/channels/other.android.e2e.ts']);
        assert.deepEqual(chosen, selectSpecs(SPECS, 9272, 20));
    });

    it('should return every spec when asked for more than exist', () => {
        const chosen = selectSpecs(SPECS.slice(0, 5), 1, 20);
        assert.equal(chosen.length, 5);
    });
});

describe('parseRequired', () => {
    it('should keep only spec files and make them relative to the detox directory', () => {
        const text = 'detox/e2e/test/a.e2e.ts\nREADME.md\n  detox/e2e/test/b.e2e.ts  \n\n';
        assert.deepEqual(parseRequired(text), ['e2e/test/a.e2e.ts', 'e2e/test/b.e2e.ts']);
    });
});
