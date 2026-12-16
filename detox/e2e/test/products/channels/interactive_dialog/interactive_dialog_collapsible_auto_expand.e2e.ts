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
    setUpDialogSuite,
} from '@support/interactive_dialog_plugin_helper';
import {Post} from '@support/server_api';
import {DEMO_PLUGIN_SETUP_TIMEOUT} from '@support/server_api/server_setup';
import {siteOneUrl} from '@support/test_config';
import {InteractiveDialogScreen} from '@support/ui/screen';
import {wait, timeouts} from '@support/utils';

// Runs on the pool servers: every full-suite server has the demo plugin, in DialogOnlyMode, and this spec
// changes no server-wide state.
describe('Interactive Dialog - Collapsible Sections (Plugin)', () => {
    const channelsCategory = 'channels';
    let testChannel: any;
    let setupFailed = false;

    beforeAll(async () => {
        try {
            ({channel: testChannel} = await setUpDialogSuite(channelsCategory));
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

    it('MM-T<collapsible>-4 should auto-expand a collapsed section when its field errors, then submit (Plugin)', async () => {
        await ensureDialogClosed();
        await postSlashCommandDirect('/dialog collapsible');
        await ensureDialogOpen();

        // # Fill the level-1 required fields but leave level 2 collapsed, so its required
        // `email` stays empty and unmounted.
        await InteractiveDialogScreen.fillTextElement('first_name', 'Ada');
        await InteractiveDialogScreen.fillTextElement('last_name', 'Lovelace');

        // * email isn't mounted while its section is collapsed
        await InteractiveDialogScreen.expectFieldVisible('email', false);

        // # Submit with the required email still empty
        await InteractiveDialogScreen.submit();

        // * Client-side validation fails and auto-expands level 2, mounting the errored
        // email field without ever tapping its toggle. The dialog stays open (no post).
        await InteractiveDialogScreen.expectFieldVisible('email', true);

        // # Fill the now-revealed email and resubmit. Let the section settle first, as in -3.
        await wait(timeouts.ONE_SEC);
        await InteractiveDialogScreen.fillTextElement('email', 'ada@example.com');
        await InteractiveDialogScreen.submit();

        // * A post only appears once every required field is accepted.
        await ensureDialogClosed();
        const {post} = await Post.apiGetLastPostInChannel(siteOneUrl, testChannel.id);
        if (!post?.message?.includes('Dialog Submitted:')) {
            throw new Error(`Expected a "Dialog Submitted:" post, got: ${post?.message}`);
        }
    });
});
