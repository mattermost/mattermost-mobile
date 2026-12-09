// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

const assert = require('node:assert/strict');
const path = require('node:path');
const {describe, it} = require('node:test');

const {failureImageName} = require('./evidence-image');

describe('failureImageName', () => {
    it('should use failure.png when there is no tag', () => {
        assert.equal(failureImageName(), 'failure.png');
        assert.equal(failureImageName(''), 'failure.png');
    });

    it('should keep an iteration tag as one file name', () => {
        assert.equal(failureImageName('iter-1'), 'failure-iter-1.png');
        assert.equal(failureImageName('iter-2'), 'failure-iter-2.png');
    });

    it('should keep a tag inside one file name', () => {
        const root = path.resolve('/tmp/evidence');
        for (const tag of ['../../outside', '..', 'iter/../../etc', '.hidden', 'iter-1/../../../tmp/x']) {
            const name = failureImageName(tag);
            assert.equal(name.includes('/'), false);
            assert.equal(name.includes('\\'), false);
            const dest = path.resolve(root, 'suite', name);
            assert.equal(dest.startsWith(root + path.sep), true, name);
        }
        assert.equal(failureImageName('../../outside'), 'failure.png');
        assert.equal(failureImageName('..'), 'failure.png');
        assert.equal(failureImageName('.hidden'), 'failure.png');
    });
});
