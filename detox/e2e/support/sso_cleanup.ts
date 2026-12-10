// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

export type CleanupStep = {

    /** What the step does, named in the error when it fails. Not a place for secrets. */
    name: string;
    run: () => Promise<unknown>;
};

/**
 * Runs every cleanup step, in order, even when an earlier one fails, so one broken step (a Keycloak user
 * that cannot be deleted, a team that is already gone) can never leave the server config unrestored.
 * @param steps - the steps to run
 * @throws one error that names every failed step, after all of them have run
 */
export const runAllCleanupSteps = async (steps: CleanupStep[]): Promise<void> => {
    const failures: string[] = [];
    for (const step of steps) {
        try {
            // eslint-disable-next-line no-await-in-loop -- one step at a time, in the order given
            await step.run();
        } catch (error) {
            failures.push(`${step.name}: ${error instanceof Error ? error.message : 'unknown error'}`);
        }
    }
    if (failures.length > 0) {
        throw new Error(`${failures.length} of ${steps.length} cleanup steps failed: ${failures.join('; ')}`);
    }
};
