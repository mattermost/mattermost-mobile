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
import {DEMO_PLUGIN_SETUP_TIMEOUT} from '@support/server_api/server_setup';
import {InteractiveDialogScreen} from '@support/ui/screen';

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

    // Driven by the demo plugin's `/dialog collapsible` sample, which nests fields 1, 2,
    // and 3 levels deep. Level 1 starts expanded; levels 2 and 3 start collapsed. A field
    // inside a collapsed section is unmounted, so its input's existence proxies open state.
    // NOTE: MM-T<collapsible>-N are placeholders. Per QA (Zephyr Scale in JIRA), real IDs
    // may be dropped as a step; swap these if/when QA assigns them.
    it('MM-T<collapsible>-1 should show expanded section fields and hide collapsed ones (Plugin)', async () => {
        await ensureDialogClosed();
        await postSlashCommandDirect('/dialog collapsible');
        await ensureDialogOpen();

        // * Level 1 starts expanded, so its fields are present
        await InteractiveDialogScreen.expectFieldVisible('first_name', true);
        await InteractiveDialogScreen.expectFieldVisible('last_name', true);

        // * Levels 2 and 3 start collapsed, so their fields are not mounted
        await InteractiveDialogScreen.expectFieldVisible('company', false);
        await InteractiveDialogScreen.expectFieldVisible('project_name', false);

        await InteractiveDialogScreen.cancel();
        await ensureDialogClosed();
    });

    it('MM-T<collapsible>-2 should reveal nested fields when expanding sections (Plugin)', async () => {
        await ensureDialogClosed();
        await postSlashCommandDirect('/dialog collapsible');
        await ensureDialogOpen();

        // # Expand level 2; its inner section is expanded by default
        await InteractiveDialogScreen.toggleSection('level2_section');

        // * Level 2 field and its already-expanded inner-section fields appear
        await InteractiveDialogScreen.expectFieldVisible('company', true);
        await InteractiveDialogScreen.expectFieldVisible('email', true);
        await InteractiveDialogScreen.expectFieldVisible('phone', true);

        // # Expand level 3; its inner section stays collapsed until tapped
        await InteractiveDialogScreen.toggleSection('level3_section');
        await InteractiveDialogScreen.expectFieldVisible('project_name', true);
        await InteractiveDialogScreen.expectFieldVisible('environment', false);

        // # Expand the innermost section to reveal its field
        await InteractiveDialogScreen.toggleSection('level3_inner_section');
        await InteractiveDialogScreen.expectFieldVisible('environment', true);

        await InteractiveDialogScreen.cancel();
        await ensureDialogClosed();
    });
});
