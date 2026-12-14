// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {Alert} from '@support/ui/component';
import {timeouts, waitForFirstPresent} from '@support/utils';
import {waitFor} from 'detox';

import ChannelListScreen from './channel_list';
import LoginScreen from './login';
import ServerScreen from './server';

// The screen a signed-in user without a team lands on. Its list reuses the team list item, whose
// testIDs carry the team id.
class SelectTeamScreen {
    testID = {
        serverDisplayName: 'select_team.server_display_name',
        teamList: 'select_team.team_list.flat_list',
        logoutButton: 'select_team.logout.button',
        teamItemPrefix: 'team_sidebar.team_list.team_list_item.',
    };

    serverDisplayName = element(by.id(this.testID.serverDisplayName));
    logoutButton = element(by.id(this.testID.logoutButton));

    /**
     * @param teamId - the team id
     * @returns the name of that team in the list
     */
    getTeamDisplayName = (teamId: string) => element(by.id(`${this.testID.teamItemPrefix}${teamId}.team_display_name`));

    toBeVisible = async () => {
        await waitFor(this.serverDisplayName).toExist().withTimeout(timeouts.TEN_SEC);

        return this.serverDisplayName;
    };

    /**
     * Joins the team by tapping it in the list and waits for the channel list. The list is scrolled until the team
     * shows, because the first page of a shared server's open teams can hold more rows than the screen.
     * @param teamId - the team id
     */
    joinTeam = async (teamId: string) => {
        await waitFor(this.getTeamDisplayName(teamId)).toBeVisible().whileElement(by.id(this.testID.teamList)).scroll(300, 'down');
        await this.getTeamDisplayName(teamId).tap();
        await waitFor(ChannelListScreen.channelListScreen).toBeVisible().withTimeout(timeouts.ONE_MIN);
    };

    /**
     * Logs out from this screen and returns once the app shows the server or the login screen.
     */
    logout = async () => {
        await this.logoutButton.tap();
        await Alert.logoutButton.tap();
        const landed = await waitForFirstPresent([
            ['server', ServerScreen.serverScreen],
            ['login', LoginScreen.loginScreen],
        ], timeouts.TEN_SEC);
        if (!landed) {
            throw new Error('SelectTeamScreen.logout: neither the server screen nor the login screen showed after logging out');
        }
    };
}

const selectTeamScreen = new SelectTeamScreen();
export default selectTeamScreen;
