// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

/**
 * Failure screenshot file name inside one test's evidence folder.
 * A tag keeps two runs that share an evidence directory from overwriting each
 * other. The tag is reduced to a single path segment so it cannot leave that folder.
 *
 * @param {string} [tag]
 * @returns {string}
 */
function failureImageName(tag) {
    const cleaned = String(tag || '').replace(/[^A-Za-z0-9._-]+/g, '').slice(0, 80);
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(cleaned)) {
        return 'failure.png';
    }
    return `failure-${cleaned}.png`;
}

module.exports = {failureImageName};
