// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

// CI util unit tests: run with `node --test detox/utils/select-pr-specs.test.js`.

const assert = require('node:assert/strict');
const {describe, it} = require('node:test');

const {selectSpecs} = require('./select-pr-specs');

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

    it('should return every spec when asked for more than exist', () => {
        const chosen = selectSpecs(SPECS.slice(0, 5), 1, 20);
        assert.equal(chosen.length, 5);
    });
});
