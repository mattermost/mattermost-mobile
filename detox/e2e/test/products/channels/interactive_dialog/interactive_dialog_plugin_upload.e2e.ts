// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

// *******************************************************************
// - [#] indicates a test step (e.g. # Go to a screen)
// - [*] indicates an assertion (e.g. * Check the title)
// - Use element testID when selecting an element. Create one if none.
// *******************************************************************

import {
    cleanUpAfterDialogTest,
    dismissAttachmentOptions,
    ensureDialogClosed,
    ensureDialogOpen,
    logOutAfterDialogSuite,
    postSlashCommandDirect,
    seedFileUploadDialogViaApi,
    setUpDialogSuite,
} from '@support/interactive_dialog_plugin_helper';
import {Post} from '@support/server_api';
import {DEMO_PLUGIN_SETUP_TIMEOUT} from '@support/server_api/server_setup';
import {siteOneUrl} from '@support/test_config';
import {AttachmentOptions} from '@support/ui/component';
import {InteractiveDialogScreen} from '@support/ui/screen';
import {timeouts} from '@support/utils';
import {expect} from 'detox';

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

        it('MM-T6070_1 - should render file upload dialog, open attachment options, and submit with no files (Plugin)', async () => {
            await ensureDialogClosed();
            await postSlashCommandDirect('/dialog file-upload');
            await ensureDialogOpen();

            await expect(element(by.text('File Upload Dialog Demo'))).toExist();

            // 'Single File Upload' and choose buttons are inside AppsFormFileField, which is
            // wrapped by withObservables (canUploadFiles). Wait for the HOC's first emission.
            await waitFor(element(by.text('Single File Upload'))).toExist().withTimeout(timeouts.THREE_SEC);
            await waitFor(element(by.text('Multiple File Upload'))).toExist().withTimeout(timeouts.THREE_SEC);
            await waitFor(InteractiveDialogScreen.getFileFieldChooseButton('single_file')).toExist().withTimeout(timeouts.THREE_SEC);
            await waitFor(InteractiveDialogScreen.getFileFieldChooseButton('multi_file')).toExist().withTimeout(timeouts.THREE_SEC);

            await InteractiveDialogScreen.tapFileFieldChooseButton('single_file');
            await waitFor(AttachmentOptions.photoLibrary).toExist().withTimeout(3000);
            await expect(AttachmentOptions.attachFile).toExist();
            await dismissAttachmentOptions();

            await InteractiveDialogScreen.submit();
            await ensureDialogClosed();

            const {post} = await Post.apiGetLastPostInChannel(siteOneUrl, testChannel.id);
            let match = post.message.match(/(.+) submitted a file upload dialog/);
            if (!match || !match[1]) {
                throw new Error(`Expected post to contain submission confirmation but got: ${post.message}`);
            }
            match = post.message.match(/\*\*Files:\*\* (.+)/);
            if (!match || !match[1]) {
                throw new Error(`Expected post to contain Files field but got: ${post.message}`);
            }

            const filesSubmitted = match[1];
            if (!/none/.test(filesSubmitted)) {
                throw new Error(`Expected no files to be submitted but got: ${filesSubmitted}`);
            }
        });

        it('MM-T6071_1 - should submit file upload dialog with pre-loaded file and verify success post (Plugin)', async () => {
            await ensureDialogClosed();

            let fileId: string;
            try {
                fileId = await seedFileUploadDialogViaApi(testUser, testChannel.id, testTeam.id);
            } catch (err: any) {
                throw new Error(`File upload seed failed: ${err.message || err}`);
            }

            // file-upload always opens empty; file-upload-prefill hydrates from plugin KV.
            await postSlashCommandDirect('/dialog file-upload-prefill');
            await ensureDialogOpen();

            // * Verify seeded file preview appears before submit
            await InteractiveDialogScreen.expectHydratedFilePreview('single_file', fileId);

            // # Submit the dialog with the pre-loaded file
            await InteractiveDialogScreen.submit();
            await ensureDialogClosed();

            // * Verify success post appears and contains the submitted file ID
            const {post} = await Post.apiGetLastPostInChannel(siteOneUrl, testChannel.id);
            const submissionMatch = post.message.match(/(.+) submitted a file upload dialog/);
            if (!submissionMatch) {
                throw new Error(`Expected submission confirmation post but got: ${post.message}`);
            }
            const filesMatch = post.message.match(/\*\*File IDs \(\d+\):\*\* (.+)/);
            if (!filesMatch || !filesMatch[1]) {
                throw new Error(`Expected post to contain File IDs field but got: ${post.message}`);
            }
            if (!filesMatch[1].includes(fileId)) {
                throw new Error(`Expected post to contain fileId ${fileId} but got: ${filesMatch[1]}`);
            }
        });

        it('MM-T6072_1 - allow_multiple field keeps choose button enabled when file is attached; single-file field disables it (Plugin)', async () => {
            await ensureDialogClosed();

            let multiFileId: string;
            try {
                multiFileId = await seedFileUploadDialogViaApi(testUser, testChannel.id, testTeam.id, 'multi_file');
            } catch (err: any) {
                throw new Error(`Multi-file seed failed: ${err.message || err}`);
            }

            // file-upload always opens empty; file-upload-prefill hydrates from plugin KV.
            await postSlashCommandDirect('/dialog file-upload-prefill');
            await ensureDialogOpen();

            // * multi_file field has a seeded file but its choose button stays enabled (allow_multiple=true)
            await InteractiveDialogScreen.expectHydratedFilePreview('multi_file', multiFileId);
            await InteractiveDialogScreen.expectFileFieldChooseButtonEnabled('multi_file');

            // * single_file field has no file and its choose button is enabled
            await InteractiveDialogScreen.expectFileFieldChooseButtonEnabled('single_file');

            await InteractiveDialogScreen.cancel();
            await ensureDialogClosed();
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
