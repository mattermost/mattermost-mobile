// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import assert from 'node:assert/strict';
import {describe, it} from 'node:test';

import {runAllCleanupSteps, throwIfError} from './sso_cleanup';

describe('runAllCleanupSteps', () => {
    it('should run the later steps after a step fails and then report every failure', async () => {
        const ran: string[] = [];
        const steps = [
            {name: 'delete user',
                run: async () => {
                    ran.push('delete user');
                    throw new Error('Keycloak is down');
                }},
            {name: 'restore config',
                run: async () => {
                    ran.push('restore config');
                }},
            {name: 'delete team',
                run: async () => {
                    ran.push('delete team');
                    throw new Error('team not found');
                }},
        ];

        await assert.rejects(
            runAllCleanupSteps(steps),
            (error: Error) => error.message === '2 of 3 cleanup steps failed: delete user: Keycloak is down; delete team: team not found',
        );
        assert.deepEqual(ran, ['delete user', 'restore config', 'delete team']);
    });

    it('should resolve when every step succeeds', async () => {
        await runAllCleanupSteps([{name: 'a', run: async () => undefined}]);
    });
});

describe('throwIfError', () => {
    it('should throw with the status and message of a helper that returned an error', () => {
        assert.throws(() => throwIfError({error: {message: 'forbidden'}, status: 403}, 'delete the team'), /^Error: delete the team failed with status 403: forbidden$/);
    });

    it('should return a result without an error unchanged', () => {
        const result = {status: 200};
        assert.equal(throwIfError(result, 'delete the team'), result);
    });
});
