// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

// Tags: @server_mutation

// *******************************************************************
// Share with connected workspaces — needs Shared Channels license, EnableSharedChannels, MANAGE_SHARED_CHANNELS.
// *******************************************************************

import {Setup, System, User} from '@support/server_api';
import {canMutateServer, requireMutationServer} from '@support/server_role';
import {
    hasSharedChannels,
    serverOneUrl,
    siteOneUrl,
} from '@support/test_config';
import {
    ChannelConfigurationScreen,
    ChannelInfoScreen,
    ChannelScreen,
    ChannelSettingsScreen,
    LoginScreen,
    ServerScreen,
    HomeScreen,
} from '@support/ui/screen';
import {reloadApp, tapNativeBackButton, timeouts, wait} from '@support/utils';
import {expect, element, by, waitFor} from 'detox';

// beforeAll: apiInit + config + login under CI load — 6min hook timeout.
jest.setTimeout(360000);

// CI servers boot with Shared Channels running, so on CI a missing service fails the suite instead of skipping it.
(hasSharedChannels || process.env.CI === 'true' ? describe : describe.skip)('Share with connected workspaces', () => {
    // Runs alone on the mutation server because it turns shared channels off and deletes remote clusters.
    const serverOneDisplayName = 'Server 1';
    const channelsCategory = 'channels';
    let testUser: any;
    let testChannel: any;
    let originalAutoTranslationEnabled: boolean | undefined;

    const channelShareScreen = element(by.id('channel_share.screen'));
    const channelShareToggle = element(by.id('channel_share.toggle'));
    const channelShareToggleOff = element(by.id('channel_share.toggle.toggled.false.button'));

    // Tap native back N times; last tap uses channel_info close button (nav back has no testID).
    const tapBackButton = async (times: number, lastButtonId?: string) => {
        const backTaps = lastButtonId ? times - 1 : times;
        await Array.from({length: backTaps}).reduce(
            (p: Promise<void>) => p.then(() => tapNativeBackButton()).then(() => wait(timeouts.ONE_SEC)),
            Promise.resolve(),
        );
        if (lastButtonId) {
            await element(by.id(lastButtonId)).tap();
            await wait(timeouts.ONE_SEC);
        }
    };

    const channelInfoCloseButtonId = 'close.channel_info.button';

    beforeAll(async () => {
        requireMutationServer('share_with_connected_workspaces');
        if (!hasSharedChannels) {
            throw new Error('Shared Channels is not available on this server (the reason is in "[globalSetup] Shared Channels available" in the shard log)');
        }

        const {user, channel} = await Setup.apiInit(siteOneUrl);
        testUser = user;
        testChannel = channel;

        await User.apiAdminLogin(siteOneUrl);

        // With shared channels off only autotranslation keeps the Configuration row, and the
        // client sees it only when both the AutoTranslation flag and AutoTranslationSettings.Enable are on.
        const {config: originalConfig} = await System.apiGetConfig(siteOneUrl);
        originalAutoTranslationEnabled = originalConfig?.AutoTranslationSettings?.Enable;
        const {error: flagError} = await System.apiEnableFeatureFlags(siteOneUrl, ['AutoTranslation']);
        if (flagError) {
            throw new Error(`Failed to enable the AutoTranslation flag: ${JSON.stringify(flagError)}`);
        }
        const {error: autoTranslationError} = await System.apiPatchConfig(siteOneUrl, {
            AutoTranslationSettings: {
                Enable: true,
                Provider: 'libretranslate',
                TargetLanguages: ['es', 'en'],
                LibreTranslate: {
                    URL: 'https://example.com',
                },
            },
        });
        if (autoTranslationError) {
            throw new Error(`Failed to enable autotranslation: ${JSON.stringify(autoTranslationError)}`);
        }
        const autoTranslationLive = await System.waitForClientConfigFlag(siteOneUrl, 'EnableAutoTranslation', 'true', {maxAttempts: 30});
        if (!autoTranslationLive) {
            throw new Error('EnableAutoTranslation did not read true in the client config, so TC-MOB-02 would find no Configuration row');
        }

        await ServerScreen.connectToServer(serverOneUrl, serverOneDisplayName);
        await LoginScreen.login(testUser);
    });

    afterAll(async () => {
        if (!canMutateServer) {
            await HomeScreen.logout();
            return;
        }

        await User.apiAdminLogin(siteOneUrl);
        await System.apiDeleteAllRemoteClusters(siteOneUrl);

        // Hand the shared server back as provisioning left it. TC-MOB-02 switches the workspace
        // flags off mid-suite, so leaving them would strand later shards without shared channels.
        await System.apiPatchConfig(siteOneUrl, {
            ...(originalAutoTranslationEnabled === undefined ? {} : {AutoTranslationSettings: {Enable: originalAutoTranslationEnabled}}),
            ConnectedWorkspacesSettings: {
                EnableSharedChannels: true,
                EnableRemoteClusterService: true,
            },
        });
        await HomeScreen.logout();
    });

    const navigateToConfiguration = async (channelName: string = testChannel.name) => {
        await ChannelScreen.open(channelsCategory, channelName);
        await ChannelInfoScreen.open();
        await wait(timeouts.ONE_SEC);
        await ChannelInfoScreen.openChannelSettings();
        await ChannelSettingsScreen.toBeVisible();
        await ChannelSettingsScreen.openConfiguration();
        await wait(timeouts.ONE_SEC);
    };

    const setSharedChannelsFeature = async (enabled: boolean) => {
        await User.apiAdminLogin(siteOneUrl);
        const {error} = await System.apiPatchConfig(siteOneUrl, {
            ConnectedWorkspacesSettings: {
                EnableSharedChannels: enabled,
                EnableRemoteClusterService: enabled,
            },
        });
        if (error) {
            throw new Error(`Failed to set shared channels to ${enabled}: ${JSON.stringify(error)}`);
        }
    };

    const grantUserSystemAdminRole = async (userId: string) => {
        const {user} = await User.apiGetUserById(siteOneUrl, userId);
        if (!user) {
            throw new Error('grantUserSystemAdminRole: user not found');
        }
        const roles = (user.roles || 'system_user').trim();
        const newRoles = roles.includes('system_admin') ? roles : `${roles} system_admin`;
        await User.apiUpdateUserRoles(siteOneUrl, userId, newRoles);
    };

    it('TC-MOB-01: Section visible when all conditions are met', async () => {
        await setSharedChannelsFeature(true);
        await grantUserSystemAdminRole(testUser.id);
        await reloadApp();
        await wait(timeouts.THREE_SEC);

        await navigateToConfiguration();
        await ChannelConfigurationScreen.toBeVisible();

        await expect(ChannelConfigurationScreen.shareWithConnectedWorkspacesOption).toBeVisible();
        await ChannelConfigurationScreen.openShareWithConnectedWorkspaces();
        await waitFor(channelShareScreen).toBeVisible().withTimeout(timeouts.TEN_SEC);
        await expect(channelShareToggle).toBeVisible();
        await expect(channelShareToggleOff).toBeVisible();

        await tapBackButton(4, channelInfoCloseButtonId);
    });

    it('TC-MOB-02: Section hidden when feature disabled', async () => {
        await setSharedChannelsFeature(false);
        await grantUserSystemAdminRole(testUser.id);
        await reloadApp();
        await wait(timeouts.THREE_SEC);

        await navigateToConfiguration();
        await ChannelConfigurationScreen.toBeVisible();

        await expect(ChannelConfigurationScreen.shareWithConnectedWorkspacesOption).not.toBeVisible();

        await tapBackButton(3, channelInfoCloseButtonId);
    });

    it('TC-MOB-03: No connected workspaces when no remotes exist', async () => {
        await setSharedChannelsFeature(true);
        await System.apiDeleteAllRemoteClusters(siteOneUrl);
        await grantUserSystemAdminRole(testUser.id);
        await reloadApp();
        await wait(timeouts.THREE_SEC);

        await navigateToConfiguration();
        await ChannelConfigurationScreen.toBeVisible();

        await ChannelConfigurationScreen.openShareWithConnectedWorkspaces();
        await waitFor(channelShareScreen).toBeVisible().withTimeout(timeouts.TEN_SEC);
        await expect(channelShareToggle).toBeVisible();
        await expect(channelShareToggleOff).toBeVisible();
        await expect(element(by.id('channel_share.no_remotes_warning'))).toBeVisible();

        await tapBackButton(4, channelInfoCloseButtonId);
    });
});
