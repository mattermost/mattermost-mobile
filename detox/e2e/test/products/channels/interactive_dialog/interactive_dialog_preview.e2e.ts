// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

// *******************************************************************
// - [#] indicates a test step (e.g. # Go to a screen)
// - [*] indicates an assertion (e.g. * Check the title)
// - Use element testID when selecting an element. Create one if none.
// *******************************************************************

// The "preview" dialog element, from the demo plugin's `/dialog preview`. The plugin uploads a
// 6-page PDF, a PNG and a PDF over 10 MB, and the dialog shows each preview mode.
//
// Runs on the pool servers: it changes no server-wide state. Cases that need server settings
// changed (secure file preview, downloads turned off) are covered by the component's Jest tests.
//
// Needs a demo plugin with `/dialog preview` (pinned in detox/shared/demo-plugin-fixture.ts) and
// server 12.3+. The suite fails when the subcommand is missing, so it never passes untested.

import {
    cleanUpAfterDialogTest,
    ensureDialogClosed,
    ensureDialogOpen,
    logOutAfterDialogSuite,
    postSlashCommandDirect,
    setUpDialogSuite,
} from '@support/interactive_dialog_plugin_helper';
import {Command, Post} from '@support/server_api';
import {DEMO_PLUGIN_SETUP_TIMEOUT} from '@support/server_api/server_setup';
import {siteOneUrl} from '@support/test_config';
import {InteractiveDialogScreen} from '@support/ui/screen';
import {timeouts} from '@support/utils';
import {expect} from 'detox';
import jestExpect from 'expect';

describe('Interactive Dialog - Preview (Plugin)', () => {
    const channelsCategory = 'channels';
    let testChannel: any;

    beforeAll(async () => {
        const {channel} = await setUpDialogSuite(channelsCategory);
        testChannel = channel;

        const previewAvailable = await Command.apiHasSubcommand(siteOneUrl, channel.team_id, channel.id, 'dialog', 'preview');
        if (!previewAvailable) {
            throw new Error('The demo plugin has no `/dialog preview`: pin a demo plugin release that has it');
        }
    }, DEMO_PLUGIN_SETUP_TIMEOUT);

    afterAll(async () => {
        await logOutAfterDialogSuite();
    });

    afterEach(async () => {
        await cleanUpAfterDialogTest(channelsCategory, testChannel);
    });

    const scrollView = by.id(InteractiveDialogScreen.testID.interactiveDialogScrollView);

    // Waits for an element of a preview, which may still be downloading or drawing, then scrolls until
    // `visiblePercent` of it is on screen.
    const scrollToPreview = async (testID: string, visiblePercent = 75) => {
        const target = element(by.id(testID));
        await waitFor(target).toExist().withTimeout(timeouts.HALF_MIN);
        await waitFor(target).toBeVisible(visiblePercent).whileElement(scrollView).scroll(200, 'down');
        return target;
    };

    const openPreviewDialog = async () => {
        await ensureDialogClosed();
        await postSlashCommandDirect('/dialog preview');
        await ensureDialogOpen();
    };

    it('should draw the first page of each PDF preview', async () => {
        await openPreviewDialog();

        // * The default and "first_page" PDF previews each show the page, drawn on the device.
        // The frame is checked for visibility, not the page: a cropped page is partly hidden by design.
        await expect(element(by.text('PDF viewer'))).toBeVisible();
        await expect(await scrollToPreview('AppFormElement.pdf_inline.crop')).toBeVisible();
        await expect(element(by.id('AppFormElement.pdf_inline.page'))).toExist();
        await expect(await scrollToPreview('AppFormElement.pdf_first_page.crop')).toBeVisible();
        await expect(element(by.id('AppFormElement.pdf_first_page.page'))).toExist();

        // * The unlabeled preview in the collapsible section also shows the page
        await expect(await scrollToPreview('AppFormElement.attachment.crop')).toBeVisible();
        await expect(element(by.id('AppFormElement.attachment.page'))).toExist();
    });

    it('should show a file card for subtype "file" and for a PDF over 10 MB', async () => {
        await openPreviewDialog();

        // * subtype "file" shows a card instead of the page
        await expect(await scrollToPreview('AppFormElement.pdf_file.card')).toBeVisible();
        await expect(element(by.id('AppFormElement.pdf_file.page'))).not.toExist();

        // * A PDF over 10 MB is not downloaded to be drawn
        await expect(await scrollToPreview('AppFormElement.large_pdf.card')).toBeVisible();
        await expect(element(by.id('AppFormElement.large_pdf.page'))).not.toExist();
    });

    it('should show "Preview unavailable" for a file that does not exist', async () => {
        await openPreviewDialog();

        await expect(await scrollToPreview('AppFormElement.missing_file.unavailable')).toHaveText('Preview unavailable');
    });

    it('should open an image preview in the gallery, without the public link action', async () => {
        await openPreviewDialog();

        // # Open the image preview. It is shorter than the screen, so it is scrolled fully into view:
        // Android taps only a view that is at least 75% on screen.
        await (await scrollToPreview('AppFormElement.image.image', 100)).tap();

        // * The gallery opens with its actions hidden, so a dialog's file offers no public link
        const closeButton = element(by.id('gallery.header.close.button'));
        await waitFor(closeButton).toExist().withTimeout(timeouts.TEN_SEC);
        await expect(element(by.id('gallery.footer.copy_public_link.button'))).not.toExist();

        // # Close the gallery
        await closeButton.atIndex(0).tap();
        await waitFor(closeButton).not.toExist().withTimeout(timeouts.TEN_SEC);
        await ensureDialogOpen();
    });

    it('should submit only the dialog\'s input, never a preview', async () => {
        await openPreviewDialog();

        // # Enter a comment and submit
        await InteractiveDialogScreen.fillTextElement('comments', 'Looks good');
        await InteractiveDialogScreen.submit();
        await ensureDialogClosed();

        // * The submission lists the comment and no preview element
        const {post} = await Post.apiGetLastPostInChannel(siteOneUrl, testChannel.id);
        jestExpect(post.message).toContain('comments: Looks good');
        for (const name of ['pdf_inline', 'pdf_first_page', 'pdf_file', 'image', 'image_cropped', 'large_pdf', 'missing_file', 'attachment']) {
            jestExpect(post.message).not.toContain(`${name}:`);
        }
    });
});
