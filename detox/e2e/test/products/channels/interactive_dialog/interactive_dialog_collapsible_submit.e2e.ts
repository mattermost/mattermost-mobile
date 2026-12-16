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

    it('MM-T<collapsible>-3 should fill fields across sections and submit (Plugin)', async () => {
        await ensureDialogClosed();
        await postSlashCommandDirect('/dialog collapsible');
        await ensureDialogOpen();

        // # Fill the required level-1 fields, then expand level 2 for its required email.
        // first_name, last_name, and email are all required; the submit is blocked until
        // every one is filled, so a missing field yields no post at all.
        await InteractiveDialogScreen.fillTextElement('first_name', 'Ada');
        await InteractiveDialogScreen.fillTextElement('last_name', 'Lovelace');
        await InteractiveDialogScreen.toggleSection('level2_section');

        // Let the section finish expanding before typing; on iOS, filling while it still
        // animates drops the input and the submit silently no-ops.
        await wait(timeouts.ONE_SEC);
        await InteractiveDialogScreen.fillTextElement('email', 'ada@example.com');

        // # Submit and verify via the server post (a post only appears once every required
        // field is accepted), not the rendered UI, which flakes on the just-created post.
        await InteractiveDialogScreen.submit();
        await ensureDialogClosed();
        const {post} = await Post.apiGetLastPostInChannel(siteOneUrl, testChannel.id);
        if (!post?.message?.includes('Dialog Submitted:')) {
            throw new Error(`Expected a "Dialog Submitted:" post, got: ${post?.message}`);
        }
    });
});
