// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

// *******************************************************************
// - [#] indicates a test step (e.g. # Go to a screen)
// - [*] indicates an assertion (e.g. * Check the title)
// - Use element testID when selecting an element. Create one if none.
// *******************************************************************

import {Setup} from '@support/server_api';
import {serverOneUrl, siteOneUrl} from '@support/test_config';
import {
    ChannelListScreen,
    ChannelScreen,
    HomeScreen,
    LoginScreen,
    ServerScreen,
    UserProfileScreen,
} from '@support/ui/screen';
import {
    assertUserAttributesReady,
    ensureCustomProfileAttributesFeatureFlag,
    probeUserAttributesProvision,
    scrollProfileAttributeIntoView,
    seedUserAttributeValues,
    USER_ATTRIBUTE_FIELD_NAMES,
    type UserAttributesFieldIds,
} from '@support/user_attributes_test_helper';
import {timeouts, wait} from '@support/utils';
import {expect} from 'detox';

describe('Account - User Attributes', () => {
    const serverOneDisplayName = 'Server 1';
    const channelsCategory = 'channels';

    const attrValue1 = 'Mobile engineer';
    const attrValue2 = 'Engineering';
    const attrValue3 = 'Platform';

    let testUser: any;
    let testChannel: any;
    let fieldIds: UserAttributesFieldIds | undefined;
    let setupFailureReason: string | undefined;

    // Deliberate deviation from the "no shared mutable state between it() blocks" rule:
    // custom profile attributes are gated on a server feature flag and a set of
    // instance-wide field definitions, so provisioning them is a slow, instance-scoped
    // one-time cost that cannot be redone per test without re-polling the flag. The user,
    // channel and field IDs are therefore created once here. MM-T5781_2 reads the same
    // values MM-T5781_1 writes through the UI, which is safe because both assert the
    // API-seeded values — but any new test added to this suite must not depend on
    // ordering, and anything needing a clean profile needs its own Setup.apiInit().
    beforeAll(async () => {
        setupFailureReason = await Setup.ensureCustomProfileAttributeFields(siteOneUrl, USER_ATTRIBUTE_FIELD_NAMES);
        if (setupFailureReason) {
            return;
        }

        const provision = await probeUserAttributesProvision(siteOneUrl);
        if (!provision.ready) {
            setupFailureReason = provision.reason;
            return;
        }
        fieldIds = provision.fieldIds;

        const {channel, user} = await Setup.apiInit(siteOneUrl);
        testChannel = channel;
        testUser = user;

        const seed = await seedUserAttributeValues(
            siteOneUrl,
            testUser,
            fieldIds,
            [attrValue1, attrValue2, attrValue3],
        );
        if (!seed.ok) {
            setupFailureReason = seed.reason;
            return;
        }

        // Prior describes in this shard log in before provision enables
        // FeatureFlagCustomProfileAttributes — relaunch so login picks up the flag.
        await device.launchApp({
            newInstance: true,
            ...(device.getPlatform() === 'ios' ? {permissions: {notifications: 'YES'}} : {}),
        });
        await ServerScreen.connectToServer(serverOneUrl, serverOneDisplayName);
        await LoginScreen.login(testUser);
        await ChannelListScreen.waitForSidebarPublicChannelDisplayNameVisible(testChannel.name);

        // Reload so client config + custom profile fields sync after the flag was enabled.
        // ponytail: CI 28476574698/28485624548 — reloadReactNative may not
        // trigger config re-fetch from local DB. Use launchApp newInstance
        // to force full re-init which re-reads stored config.
        await device.launchApp({
            newInstance: true,
            ...(device.getPlatform() === 'ios' ? {permissions: {notifications: 'YES'}} : {}),
        });
        await ChannelListScreen.toBeVisible();

        const refreshed = await probeUserAttributesProvision(siteOneUrl);
        if (refreshed.ready) {
            fieldIds = refreshed.fieldIds;
        }
    });

    beforeEach(async () => {
        assertUserAttributesReady(setupFailureReason);
        const flagFailure = await ensureCustomProfileAttributesFeatureFlag(siteOneUrl);
        assertUserAttributesReady(flagFailure);
        await ChannelListScreen.toBeVisible();
    });

    afterAll(async () => {
        if (!setupFailureReason) {
            await HomeScreen.logout();
        }
    });

    it('MM-T5781_2 - should display user attribute values in profile pop-over when tapping on post username', async () => {
        await ChannelScreen.open(channelsCategory, testChannel.name);
        await wait(timeouts.ONE_SEC);

        const {post} = await ChannelScreen.postMessageAndVerify('Checking user attributes', testChannel.id, siteOneUrl);
        const {postListPostItemHeaderDisplayName} = ChannelScreen.getPostListPostItem(post.id, 'Checking user attributes');
        await postListPostItemHeaderDisplayName.tap();
        await wait(timeouts.ONE_SEC);

        await UserProfileScreen.toBeVisible();
        await UserProfileScreen.sendMessageProfileOption.swipe('up', 'fast', 0.8);
        await wait(timeouts.TWO_SEC);

        const profileList = by.id(UserProfileScreen.testID.customAttributesList);
        await scrollProfileAttributeIntoView(USER_ATTRIBUTE_FIELD_NAMES[0]);
        await expect(element(by.text(USER_ATTRIBUTE_FIELD_NAMES[0]).withAncestor(profileList))).toExist();
        await expect(element(by.text(attrValue1).withAncestor(profileList))).toExist();

        await scrollProfileAttributeIntoView(USER_ATTRIBUTE_FIELD_NAMES[1]);
        await expect(element(by.text(USER_ATTRIBUTE_FIELD_NAMES[1]).withAncestor(profileList))).toExist();
        await expect(element(by.text(attrValue2).withAncestor(profileList))).toExist();

        await scrollProfileAttributeIntoView(USER_ATTRIBUTE_FIELD_NAMES[2]);
        await expect(element(by.text(USER_ATTRIBUTE_FIELD_NAMES[2]).withAncestor(profileList))).toExist();
        await expect(element(by.text(attrValue3).withAncestor(profileList))).toExist();

        await UserProfileScreen.close();
        await ChannelScreen.back();
        await ChannelListScreen.toBeVisible();
    });
});
