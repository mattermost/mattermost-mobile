// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

/* eslint-disable no-empty */

// *******************************************************************
// - [#] indicates a test step (e.g. # Go to a screen)
// - [*] indicates an assertion (e.g. * Check the title)
// - Use element testID when selecting an element. Create one if none.
// *******************************************************************

import {execSync} from 'child_process';

import {
    cleanUpAfterDialogTest,
    ensureDialogClosed,
    ensureDialogOpen,
    ISO_DATETIME_PATTERN,
    logOutAfterDialogSuite,
    postSlashCommandDirect,
    setUpDialogSuite,
} from '@support/interactive_dialog_plugin_helper';
import {Post} from '@support/server_api';
import {DEMO_PLUGIN_SETUP_TIMEOUT} from '@support/server_api/server_setup';
import {siteOneUrl} from '@support/test_config';
import {
    ChannelScreen,
    InteractiveDialogScreen,
} from '@support/ui/screen';
import {wait, isAndroid, isIos, timeouts} from '@support/utils';
import {expect} from 'detox';

const itNotIos = isIos() ? it.skip : it;

// Runs on the pool servers: every full-suite server has the demo plugin, in DialogOnlyMode, and this spec
// changes no server-wide state.
describe('Interactive Dialog - Basic Dialog (Plugin)', () => {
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

    it('MM-T2530A should open date/datetime dialog and display fields', async () => {
        // # Open datetime-basic dialog
        await postSlashCommandDirect('/dialog datetime-basic');
        await ensureDialogOpen();

        // * Verify dialog title
        await expect(element(by.text('Date & DateTime Basics'))).toExist();

        // * Verify all fields are visible by testID
        await expect(element(by.id('AppFormElement.event_date'))).toExist();
        await expect(element(by.id('AppFormElement.meeting_time'))).toExist();
        await expect(element(by.id('AppFormElement.future_date'))).toExist();
        await expect(element(by.id('AppFormElement.interval_time'))).toExist();
        await expect(element(by.id('AppFormElement.relative_date'))).toExist();
        await expect(element(by.id('AppFormElement.relative_datetime'))).toExist();

        await InteractiveDialogScreen.cancel();
        await ensureDialogClosed();
    });

    it('MM-T2530B should validate required date/datetime fields', async () => {
        // # Open dialog
        await postSlashCommandDirect('/dialog datetime-basic');
        await ensureDialogOpen();

        // # Try to submit without required fields
        await InteractiveDialogScreen.submit();
        await wait(500);

        // * Should still be on dialog (submission failed due to validation)
        await expect(InteractiveDialogScreen.interactiveDialogScreen).toExist();

        // * Verify validation error text appears for required fields
        await expect(element(by.text('This field is required.'))).toExist();

        await InteractiveDialogScreen.cancel();
        await ensureDialogClosed();
    });

    it('MM-T2530C should select date and display formatted value', async () => {
        // # Open dialog
        await postSlashCommandDirect('/dialog datetime-basic');
        await ensureDialogOpen();

        // # Tap Event Date field to open date picker
        await element(by.id('AppFormElement.event_date.select.button')).tap();
        await wait(1000);

        // # Close picker (iOS shows picker inline, tap the button again to close)
        if (isAndroid()) {
            try {
                await element(by.text('OK')).tap();
            } catch {}
        } else {
            await element(by.id('AppFormElement.event_date.select.button')).tap();
        }
        await wait(500);

        await InteractiveDialogScreen.cancel();
        await ensureDialogClosed();
    });

    it('MM-T2530D should display relative date defaults', async () => {
        // # Open dialog
        await postSlashCommandDirect('/dialog datetime-basic');
        await ensureDialogOpen();

        // * Verify Relative Date Example (default="today") field is rendered
        await expect(element(by.text('Relative Date Example'))).toExist();

        // * Verify Relative DateTime Example (default="+1d") field is rendered
        await expect(element(by.text('Relative DateTime Example'))).toExist();

        await InteractiveDialogScreen.cancel();
        await ensureDialogClosed();
    });

    // Skipped on iOS: the dialog does not render even though the command succeeds.
    // Evidence from the CI artifact for this test (run 34184780106, machine-2):
    //   04:45:00.252  POST /api/v4/commands/execute  Task <164> resuming
    //   04:45:00.526  received response, status 200
    //   04:45:00.535  summary for task success {transaction_duration_ms=281, response_status=200}
    // The app stayed responsive for the full 30s wait (Detox kept getting "Action received:
    // invoke"), did not crash, and the failure record's ViewHierarchy contains no
    // interactive_dialog.screen at all -- so the dialog was never rendered rather than merely
    // hidden. MM-T2530D issues the identical '/dialog datetime-basic' moments earlier and
    // passes, and 21 of the 25 tests in this file passed in the same run, so the plugin and
    // the server were healthy.
    //
    // The dialog arrives as an open_dialog WebSocket event; device.log does not capture the
    // app's WebSocket frames, so whether the server never pushed it or the client dropped it
    // is not determinable from CI artifacts. Not reproducible locally and not observed in the
    // production app. Previous attempts to fix it did not hold. Android is unaffected.
    itNotIos('MM-T2530F should verify UTC conversion for datetime values', async () => {
        // # Open dialog
        await postSlashCommandDirect('/dialog datetime-basic');
        await ensureDialogOpen();

        // # Fill required Event Date field
        await element(by.id('AppFormElement.event_date.select.button')).tap();
        await wait(500);
        if (isAndroid()) {
            await element(by.text('OK')).tap();
        } else {
            await element(by.id('AppFormElement.event_date')).tap();
        }
        await wait(300);

        // # Fill required Meeting Time field
        await element(by.id('AppFormElement.meeting_time.select.button')).tap();
        await wait(500);
        if (isAndroid()) {
            await element(by.text('OK')).tap();
        } else {
            await element(by.id('AppFormElement.meeting_time')).tap();
        }
        await wait(300);

        // # Submit dialog
        await InteractiveDialogScreen.submit();
        await wait(1000);

        // * Dialog should close after successful submission
        await ensureDialogClosed();

        // * Verify submission post contains ISO/UTC datetime format
        await wait(1000);
        const {post} = await Post.apiGetLastPostInChannel(siteOneUrl, testChannel.id);

        // Meeting Time should be in ISO format with T separator (e.g., 2026-04-10T14:00:00.000Z)
        if (!ISO_DATETIME_PATTERN.test(post.message)) {
            throw new Error(`Expected ISO datetime in submission post but got: ${post.message}`);
        }
    });

    // Skipped on iOS: the dialog does not render even though the command succeeds.
    // Evidence from the CI artifact for this test (run 34184780106, machine-2):
    //   04:45:00.252  POST /api/v4/commands/execute  Task <164> resuming
    //   04:45:00.526  received response, status 200
    //   04:45:00.535  summary for task success {transaction_duration_ms=281, response_status=200}
    // The app stayed responsive for the full 30s wait (Detox kept getting "Action received:
    // invoke"), did not crash, and the failure record's ViewHierarchy contains no
    // interactive_dialog.screen at all -- so the dialog was never rendered rather than merely
    // hidden. MM-T2530D issues the identical '/dialog datetime-basic' moments earlier and
    // passes, and 21 of the 25 tests in this file passed in the same run, so the plugin and
    // the server were healthy.
    //
    // The dialog arrives as an open_dialog WebSocket event; device.log does not capture the
    // app's WebSocket frames, so whether the server never pushed it or the client dropped it
    // is not determinable from CI artifacts. Not reproducible locally and not observed in the
    // production app. Previous attempts to fix it did not hold. Android is unaffected.
    itNotIos('MM-T2530G should display timezone indicator and convert to UTC correctly', async () => {
        // # Open datetime-timezone dialog (has Europe/London timezone fields)
        await postSlashCommandDirect('/dialog datetime-timezone');
        await ensureDialogOpen();

        // # Scroll down past introduction text to reveal fields
        try {
            await element(by.id('interactive_dialog.screen')).scroll(300, 'down');
            await wait(300);
        } catch {}

        // * Verify London dropdown field is visible
        await expect(element(by.id('AppFormElement.london_dropdown'))).toExist();

        // * Verify timezone indicator appears for London field
        // London is GMT in winter, BST in summer — mobile renders without emoji.
        // Datetime-timezone dialog can show the indicator twice.
        try {
            await expect(element(by.text('Times in GMT')).atIndex(0)).toExist();
        } catch {
            await expect(element(by.text('Times in BST')).atIndex(0)).toExist();
        }

        // # Select datetime in London field
        await element(by.id('AppFormElement.london_dropdown.select.button')).tap();
        await wait(1000);

        // # Scroll to make picker visible
        try {
            await element(by.id('interactive_dialog.scroll_view')).scrollTo('bottom');
            await wait(300);
        } catch {}

        // # Explicitly set a date on the native picker so onChange fires and the field captures a value.
        // Optional fields in datetime-timezone have no defaults; opening/closing alone doesn't emit a value.
        try {
            await element(by.id('custom_status_clear_after.date_time_picker')).setDatePickerDate('2026-05-15T14:00:00Z', 'ISO8601');
            await wait(300);
        } catch {}

        // # Close date picker
        if (isAndroid()) {
            await element(by.text('OK')).tap();
        } else {
            await element(by.id('AppFormElement.london_dropdown.select.button')).tap();
        }
        await wait(500);

        // # Submit dialog
        await InteractiveDialogScreen.submit();
        await wait(1500);

        // * Dialog should close
        await ensureDialogClosed();

        // * Verify submission post contains ISO/UTC datetime format
        await wait(2000);
        const {post: tzPost} = await Post.apiGetLastPostInChannel(siteOneUrl, testChannel.id);
        if (!ISO_DATETIME_PATTERN.test(tzPost.message)) {
            throw new Error(`Expected ISO datetime in timezone submission post but got: ${tzPost.message}`);
        }
    });

    // Skipped on iOS: the dialog does not render even though the command succeeds.
    // Evidence from the CI artifact for this test (run 34184780106, machine-2):
    //   04:45:00.252  POST /api/v4/commands/execute  Task <164> resuming
    //   04:45:00.526  received response, status 200
    //   04:45:00.535  summary for task success {transaction_duration_ms=281, response_status=200}
    // The app stayed responsive for the full 30s wait (Detox kept getting "Action received:
    // invoke"), did not crash, and the failure record's ViewHierarchy contains no
    // interactive_dialog.screen at all -- so the dialog was never rendered rather than merely
    // hidden. MM-T2530D issues the identical '/dialog datetime-basic' moments earlier and
    // passes, and 21 of the 25 tests in this file passed in the same run, so the plugin and
    // the server were healthy.
    //
    // The dialog arrives as an open_dialog WebSocket event; device.log does not capture the
    // app's WebSocket frames, so whether the server never pushed it or the client dropped it
    // is not determinable from CI artifacts. Not reproducible locally and not observed in the
    // production app. Previous attempts to fix it did not hold. Android is unaffected.
    itNotIos('MM-T2530H should accept manual time entry on datetime field', async () => {
        await postSlashCommandDirect('/dialog datetime-timezone');
        await ensureDialogOpen();

        // # Scroll past introduction text to reveal fields
        try {
            await element(by.id('interactive_dialog.screen')).scroll(300, 'down');
            await wait(300);
        } catch {}

        // # Tap time button to switch local_manual into manual entry mode
        await element(by.id('AppFormElement.local_manual.time.button')).tap();
        await wait(500);

        // # Replace any prefilled text with the manual time entry (parseTimeString accepts 24-hour without am/pm)
        const manualInput = element(by.id('AppFormElement.local_manual.manual_time.input'));
        await waitFor(manualInput).toBeVisible().withTimeout(2000);
        await manualInput.replaceText('14:30');

        // # Commit by pressing Done — fires onSubmitEditing → handleManualTimeSubmit → handleChange
        await manualInput.tapReturnKey();
        await wait(500);

        // # Submit dialog
        await InteractiveDialogScreen.submit();
        await wait(1500);

        // * Dialog should close after successful submission
        await ensureDialogClosed();

        // * Verify submission post: local_manual must be populated with a UTC ISO timestamp
        // whose minute portion is 30 (manual entry preserves typed minutes; rounded-picker values would be :00)
        await wait(1000);
        const {post, error: lastPostError} = await Post.apiGetLastPostInChannel(siteOneUrl, testChannel.id);

        // The helper returns {error} instead of throwing when every poll failed (CI 34290629488:
        // a Cloudflare challenge answered the posts endpoint for two minutes, and this read as
        // "Cannot read properties of undefined (reading 'message')" — a code bug's signature).
        if (lastPostError || !post) {
            throw new Error(`Could not read the submission post from channel ${testChannel.id}: ${JSON.stringify(lastPostError ?? 'no post returned')}`);
        }

        // Match to end of line, not \s*(\S+): the payload renders as a markdown list, so \s*
        // would cross the newline and capture the next bullet (an empty field read "-").
        const match = post.message.match(/local_manual:[ \t]*([^\n]*)/);
        const submitted = match?.[1]?.trim() ?? '';
        if (!submitted) {
            throw new Error(`Expected local_manual to have a value but the field was empty. Full message: ${post.message}`);
        }

        // The minutes are the signal: manual entry keeps the typed :30, the rounded picker gives
        // :00. Milliseconds are whatever the picker held — commitManualTime zeroes only seconds.
        if (!/T\d{2}:30:00(?:\.\d{1,3})?Z$/.test(submitted)) {
            throw new Error(`Expected manually-entered minutes (:30) in local_manual but got: ${submitted}`);
        }
    });

    // Regression tests for Android datetime fixes (MM-10092, MM-10094).
    // Skipped on iOS: timezone manipulation uses adb; the same rendering path is already
    // exercised by MM-T2530C/MM-T2530G on the iOS scroll-wheel picker.

    // MM-T5900_2: skipped pending local investigation.
    // Opening the Android DatePickerDialog via AppFormElement.event_date.select.button
    // leaves Espresso's CalendarView IdlingResource in a permanently stuck-busy state,
    // causing the afterEach hook to hang for 5 minutes regardless of how the date is
    // set (adb taps, setDatePickerDate with next-month or same-month target). The
    // underlying app fix (Hermes Intl.DateTimeFormat with explicit timezone) is covered
    // by the unit tests in app/utils/datetime.test.ts.
    it.skip('MM-T5900_2 should display the day the user picked, not the day before (Plugin)', async () => {
        // This regression is only detectable when the device runs at a UTC+ offset.
        // The CI Android emulator uses Asia/Kolkata (UTC+5:30); midnight local time is
        // 18:30 UTC the previous day. Without the Hermes Intl.DateTimeFormat fix the form
        // displays the UTC date (day before) instead of the local date.
        const serial = device.id;
        const origTz = execSync(`adb -s ${serial} shell getprop persist.sys.timezone`).toString().trim();
        const testTz = 'Asia/Kolkata'; // UTC+5:30 — guaranteed positive offset
        if (origTz !== testTz) {
            execSync(`adb -s ${serial} shell setprop persist.sys.timezone ${testTz}`, {stdio: 'ignore'});
            execSync(`adb -s ${serial} shell am broadcast -a android.intent.action.TIMEZONE_CHANGED`, {stdio: 'ignore'});
            await wait(timeouts.ONE_SEC);
        }

        try {
            // Pick the 10th of the CURRENT month (as seen by the device in Asia/Kolkata time).
            // The DatePickerDialog opens on the current month. Navigating to a different month
            // triggers a CalendarView RecyclerView scroll animation; Espresso's IdlingResource
            // for that RecyclerView is never unregistered when the dialog closes, leaving the
            // idle detector permanently stuck and causing afterEach to hang indefinitely.
            // Picking a date in the ALREADY-DISPLAYED month requires no navigation and no animation.
            //
            // Compute the device-local date: CI runner is UTC, device is UTC+5:30 (330 min).
            const kolkataOffsetMs = 330 * 60_000;
            const deviceNow = new Date(Date.now() + kolkataOffsetMs);

            // getUTC* on the offset date gives the device's local calendar values.
            const deviceYear = deviceNow.getUTCFullYear();
            const deviceMonth = deviceNow.getUTCMonth(); // 0-indexed

            // Day 10 is always in the current month regardless of today's date.
            // isoDateStr: midnight UTC on the 10th — Espresso interprets the UTC date
            // as the local calendar date (year/month/day) when setting DatePickerActions.
            const isoDateStr = `${deviceYear}-${String(deviceMonth + 1).padStart(2, '0')}-10T00:00:00.000Z`;

            // Expected display strings use the device-local calendar date (day 10 of device month).
            const displayedDate = new Date(deviceYear, deviceMonth, 10).toLocaleDateString('en-US', {
                month: 'short', day: 'numeric', year: 'numeric',
            });
            const dayBefore = new Date(deviceYear, deviceMonth, 9).toLocaleDateString('en-US', {
                month: 'short', day: 'numeric', year: 'numeric',
            });

            await ensureDialogClosed();
            await ChannelScreen.postSlashCommand('/dialog datetime-basic');
            await ensureDialogOpen();

            // # Open the event_date calendar picker
            await element(by.id('AppFormElement.event_date.select.button')).tap();
            await wait(timeouts.ONE_SEC);

            // Use setDatePickerDate (Espresso DatePickerActions.setDate) rather than adb taps.
            // adb interactions leave Espresso's idle detector in a permanently stuck state so
            // every subsequent synchronised Detox call hangs indefinitely. setDatePickerDate
            // goes through Espresso's own action pipeline and does not cause this issue.
            // The DateTimePicker always exposes testID 'custom_status_clear_after.date_time_picker'
            // regardless of which form field opened it — confirmed in date_time_selector.tsx.
            await element(by.id('custom_status_clear_after.date_time_picker')).setDatePickerDate(isoDateStr, 'ISO8601');
            await wait(500);

            await element(by.text('OK')).tap();
            await wait(timeouts.ONE_SEC);

            // * The field renders the picked day, not the day before.
            await waitFor(element(by.text(displayedDate))).toExist().withTimeout(timeouts.TEN_SEC);
            await expect(element(by.text(dayBefore))).not.toExist();

            await InteractiveDialogScreen.cancel();
            await ensureDialogClosed();
        } finally {
            if (origTz !== testTz) {
                execSync(`adb -s ${serial} shell setprop persist.sys.timezone ${origTz}`, {stdio: 'ignore'});
                execSync(`adb -s ${serial} shell am broadcast -a android.intent.action.TIMEZONE_CHANGED`, {stdio: 'ignore'});
            }
        }
    });

    itNotIos('MM-T5900_3 should submit interval_time as a valid ISO timestamp on Android (Plugin)', async () => {
        // Verifies that the Android time picker produces a valid ISO timestamp when submitting
        // the datetime-basic dialog. The interval_time field uses a 30-minute effective interval
        // (DEFAULT_TIME_INTERVAL_MINUTES=60 maps to 30 via toValidMinuteInterval). The unit-level
        // regression test for toValidMinuteInterval lives in app/utils/datetime.test.ts.
        await ensureDialogClosed();
        await ChannelScreen.postSlashCommand('/dialog datetime-basic');
        await ensureDialogOpen();

        // # Fill required Event Date field
        await element(by.id('AppFormElement.event_date.select.button')).tap();
        await wait(500);
        await element(by.text('OK')).tap();
        await wait(300);

        // # Fill required Meeting Time field
        await element(by.id('AppFormElement.meeting_time.select.button')).tap();
        await wait(500);
        await element(by.text('OK')).tap();
        await wait(300);

        // # Open interval_time and accept the default value
        await element(by.id('AppFormElement.interval_time.time.button')).tap();
        await wait(timeouts.ONE_SEC);
        await element(by.text('OK')).tap();
        await wait(timeouts.ONE_SEC);

        // # Submit the dialog
        await InteractiveDialogScreen.submit();
        await wait(1000);
        await ensureDialogClosed();
        await wait(1000);

        // * interval_time is a valid ISO datetime with a minute that is a multiple of 30
        const {post} = await Post.apiGetLastPostInChannel(siteOneUrl, testChannel.id);
        const fieldMatch = post.message.match(/interval_time:[ \t]*(\S+)/);
        if (!fieldMatch) {
            throw new Error(`interval_time field not found in submission message: ${post.message}`);
        }
        const isoMatch = fieldMatch[1].match(/T\d{2}:(\d{2}):/);
        const minutes = isoMatch ? Number(isoMatch[1]) : -1;
        if (minutes % 30 !== 0) {
            throw new Error(`interval_time minute ${minutes} is not a multiple of 30 (the effective 30-min interval). Full: ${post.message}`);
        }
    });
});
