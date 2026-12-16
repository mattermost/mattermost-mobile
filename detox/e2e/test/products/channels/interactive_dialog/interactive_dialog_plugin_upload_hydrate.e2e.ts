// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

// *******************************************************************
// - [#] indicates a test step (e.g. # Go to a screen)
// - [*] indicates an assertion (e.g. * Check the title)
// - Use element testID when selecting an element. Create one if none.
// *******************************************************************

import {
    cleanUpAfterDialogTest,
    ensureDialogClosed,
    ensureDialogOpen,
    logOutAfterDialogSuite,
    postSlashCommandDirect,
    seedFileUploadDialogViaApi,
    setUpDialogSuite,
} from '@support/interactive_dialog_plugin_helper';
import {DEMO_PLUGIN_SETUP_TIMEOUT} from '@support/server_api/server_setup';
import {InteractiveDialogScreen} from '@support/ui/screen';

// Runs on the pool servers: every full-suite server has the demo plugin, in DialogOnlyMode, and this spec
// changes no server-wide state.
describe('Interactive Dialog - Basic Dialog (Plugin)', () => {
    const channelsCategory = 'channels';
    let testChannel: any;
    let testTeam: any;
    let testUser: any;
    let setupFailed = false;

    beforeAll(async () => {
        try {
            ({channel: testChannel, team: testTeam, user: testUser} = await setUpDialogSuite(channelsCategory));
        } catch (error) {
            setupFailed = true;
            throw error;
        }
    }, DEMO_PLUGIN_SETUP_TIMEOUT);

    afterAll(async () => {
        await logOutAfterDialogSuite();
    });

    afterEach(async () => {
        if (setupFailed) {
            return;
        }
        await cleanUpAfterDialogTest(channelsCategory, testChannel);
    });

    describe('Interactive Dialog - File Upload (Plugin)', () => {
        beforeEach(async () => {

            // No KV reset here by design. Mattermost exposes no plugin KV REST API
            // (there is no /api/v4/plugins/:id/kv route), so the previous call 404'd on
            // every run and was swallowed — isolation it appeared to provide never
            // existed. The demo plugin's file-upload-clear command was also removed.
            //
            // It is not needed: `/dialog file-upload` always opens empty regardless of
            // KV, and each hydration test seeds its own KV via
            // apiSubmitDemoPluginFileUploadDialog before opening `file-upload-prefill`,
            // which overwrites any prior value. Add a plugin-side clear route if a test
            // ever needs to assert prefill with *no* stored files.
        });

        it('MM-T6075_1 - should hydrate file field from plugin persisted file IDs and re-enable choose button after removal (Plugin)', async () => {
            await ensureDialogClosed();

            let fileId: string;
            try {
                fileId = await seedFileUploadDialogViaApi(testUser, testChannel.id, testTeam.id);
            } catch (err: any) {
                throw new Error(`File upload hydration seed failed (check file ownership / plugin file-upload support): ${err.message || err}`);
            }

            // file-upload always opens empty; file-upload-prefill hydrates from plugin KV.
            await postSlashCommandDirect('/dialog file-upload-prefill');
            await ensureDialogOpen();
            await InteractiveDialogScreen.expectHydratedFilePreview('single_file', fileId);

            // * Choose button should be disabled while a file is attached
            await InteractiveDialogScreen.expectFileFieldChooseButtonDisabled('single_file');

            // # Remove the file
            await InteractiveDialogScreen.tapFileFieldRemoveButton('single_file', fileId);

            // * Choose button should be enabled after removal
            await InteractiveDialogScreen.expectFileFieldChooseButtonEnabled('single_file');

            await InteractiveDialogScreen.cancel();
            await ensureDialogClosed();
        });
    });
});
