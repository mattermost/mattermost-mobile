// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

// Tags: @server_mutation

// *******************************************************************
// - [#] indicates a test step (e.g. # Go to a screen)
// - [*] indicates an assertion (e.g. * Check the title)
// - Use element testID when selecting an element. Create one if none.
// *******************************************************************

import {Ldap, Setup, System, Team, User} from '@support/server_api';
import {
    createLdapUser,
    deleteLdapUser,
    generateLdapUser,
    ldapSettingsPatch,
    type LdapConnectionConfig,
    type LdapUser,
} from '@support/sso_ldap';
import {ldapTunnelConfigFrom, startLdapTunnel, type LdapTunnel} from '@support/sso_ldap_tunnel';
import {
    joinTeamAfterSsoLogin,
    logoutFromApp,
    patchSsoConfig,
    restoreSsoConfig,
    runAllCleanupSteps,
    saveSsoConfig,
    submitLoginForm,
    throwIfError,
    waitForSsoLanding,
} from '@support/sso_test_helper';
import {
    hasLdapTunnel,
    hasOpenLdap,
    ldapBaseDn,
    ldapBindDn,
    ldapBindPassword,
    ldapMmPort,
    ldapMmServer,
    ldapPort,
    ldapServer,
    siteOneUrl,
} from '@support/test_config';
import {ChannelListScreen, LoginScreen} from '@support/ui/screen';
import {getRandomId, timeouts} from '@support/utils';
import {expect, waitFor} from 'detox';
import jestExpect from 'expect';

// AD/LDAP settings and the accounts they create are server-wide, so this runs on its own server and
// only in the SSO Detox configurations (detox/.detoxrc.json). It adds its own directory users to the
// stack's OpenLDAP from the test runner, through the stack's WebSocket tunnel (LDAP_TUNNEL_URL) or else
// directly (LDAP_SERVER and LDAP_PORT), with LDAP_BIND_PASSWORD, and is skipped (describe.skip) unless
// that bind password is set. The server reaches the directory itself at LDAP_MM_SERVER:LDAP_MM_PORT.
// Both a bind password and a way to reach the directory (the stack's tunnel, or LDAP_SERVER) are needed.
const describeWithOpenLdap = hasOpenLdap && (hasLdapTunnel || Boolean(process.env.LDAP_SERVER)) ? describe : describe.skip;

describeWithOpenLdap('SSO - LDAP login', () => {
    let tunnel: LdapTunnel | undefined;
    let directory: LdapConnectionConfig = {host: ldapServer, port: Number(ldapPort), bindDn: ldapBindDn, bindPassword: ldapBindPassword};
    let ldapUsernames: string[];
    const switchedPassword = 'Sw1tched-Passw0rd';
    let originalConfig: Record<string, unknown>;
    let team: any;

    const addLdapUser = async (prefix: string): Promise<LdapUser> => {
        const ldapUser = generateLdapUser(prefix, getRandomId());
        await createLdapUser(directory, ldapBaseDn, ldapUser);
        ldapUsernames.push(ldapUser.username);

        return ldapUser;
    };

    const patchLdap = async (overrides: Record<string, unknown> = {}) => {
        await User.apiAdminLogin(siteOneUrl);
        await patchSsoConfig(siteOneUrl, {
            ...ldapSettingsPatch({baseDn: ldapBaseDn, bindDn: ldapBindDn, bindPassword: ldapBindPassword, server: ldapMmServer, port: ldapMmPort}, overrides),
            GuestAccountsSettings: {Enable: true},
        });

        // The server must reach the directory with these settings, or every login below fails for another reason
        throwIfError(await Ldap.apiLDAPTest(siteOneUrl), 'test the LDAP settings');
    };

    const getRoles = async (username: string): Promise<string[]> => {
        const {user} = await User.apiGetUserByUsername(siteOneUrl, username);

        return user.roles.split(' ');
    };

    beforeAll(async () => {
        // The tunnel is up before anything changes on the server, so a failure here leaves it as it was
        const tunnelConfig = hasLdapTunnel ? ldapTunnelConfigFrom(process.env) : undefined;
        if (tunnelConfig) {
            tunnel = await startLdapTunnel(tunnelConfig);
            directory = {...directory, host: tunnel.host, port: tunnel.port};
        }
        originalConfig = await saveSsoConfig();
        await System.apiRequireLicenseForFeature(siteOneUrl, 'LDAP');
        ({team} = await Team.apiCreateTeam(siteOneUrl, {type: 'O'}));
    });

    beforeEach(() => {
        // Each test tracks, and removes, the directory users it creates
        ldapUsernames = [];
    });

    afterEach(async () => {
        await runAllCleanupSteps(ldapUsernames.map((username) => ({
            name: 'delete an LDAP user',
            run: () => deleteLdapUser(directory, ldapBaseDn, username),
        })));
    });

    afterAll(async () => {
        // Every step runs, so a failed LDAP deletion cannot leave the server config changed
        await runAllCleanupSteps([
            {name: 'restore the SSO config', run: () => restoreSsoConfig(originalConfig)},
            {name: 'close the LDAP tunnel', run: async () => tunnel?.close()},
            {name: 'delete the team', run: async () => throwIfError(await Team.apiDeleteTeam(siteOneUrl, team.id), 'delete the team')},
        ]);
    });

    it('should create the account of a directory-only user on the first LDAP login', async () => {
        // # Sign in with the LDAP username and password of a user who only exists in the directory
        const ldapUser = await addLdapUser('ldapuser');
        await patchLdap();
        await submitLoginForm(ldapUser.username, ldapUser.password);

        // * Verify the server created the account through LDAP
        const landed = await waitForSsoLanding();
        const {user} = await User.apiGetUserByUsername(siteOneUrl, ldapUser.username);
        jestExpect(user.auth_service).toBe('ldap');

        // # Give the new user the team, as it has none
        await joinTeamAfterSsoLogin({landed, userId: user.id, teamId: team.id});

        // * Verify the channel list of the team shows
        await expect(ChannelListScreen.headerTeamButton).toBeVisible();

        // # Log out
        await logoutFromApp();
    });

    it('should make a user who matches the LDAP admin filter a system admin', async () => {
        // # Make the admin filter match one directory user and sign in as that user
        const ldapUser = await addLdapUser('ldapadmin');
        await patchLdap({EnableAdminFilter: true, AdminFilter: `(uid=${ldapUser.username})`});
        await submitLoginForm(ldapUser.username, ldapUser.password);
        await waitForSsoLanding();

        // * Verify the account is a system admin
        jestExpect(await getRoles(ldapUser.username)).toContain('system_admin');

        // # Log out
        await logoutFromApp();
    });

    it('should make a user who matches the LDAP guest filter a guest', async () => {
        // # Make the guest filter match one directory user and sign in as that user
        const ldapUser = await addLdapUser('ldapguest');
        await patchLdap({GuestFilter: `(uid=${ldapUser.username})`});
        await submitLoginForm(ldapUser.username, ldapUser.password);

        // * Verify the account is a guest, who has no team yet
        jestExpect(await waitForSsoLanding()).not.toBe('channelList');
        jestExpect(await getRoles(ldapUser.username)).toContain('system_guest');

        // # Log out
        await logoutFromApp();
    });

    it('should refuse a user whom the LDAP user filter excludes', async () => {
        // # Exclude one directory user with the user filter and sign in as that user. Another directory user stays
        // visible to the filter, because the server refuses LDAP settings that match no user at all
        await addLdapUser('ldapvisible');
        const ldapUser = await addLdapUser('ldapfiltered');
        await patchLdap({UserFilter: `(&(objectClass=inetOrgPerson)(!(uid=${ldapUser.username})))`});
        await submitLoginForm(ldapUser.username, ldapUser.password);

        // * Verify the login fails with an error on the form and stays on the login screen
        await waitFor(LoginScreen.passwordInputError).toBeVisible().withTimeout(timeouts.TEN_SEC);
        await expect(LoginScreen.loginScreen).toBeVisible();
        const {error} = await User.apiGetUserByUsername(siteOneUrl, ldapUser.username);
        jestExpect(error).toBeDefined();
    });

    it('should sign in with the directory password only after an email account is switched to LDAP', async () => {
        // # Create an email account in a team, and a directory user; switch the account to the directory user
        const {user: emailUser} = await Setup.apiInit(siteOneUrl);
        const ldapUser = await addLdapUser('ldapswitch');
        await patchLdap();
        const {error} = await User.apiUpdateUserAuth(siteOneUrl, emailUser.id, {auth_service: 'ldap', auth_data: ldapUser.username});
        jestExpect(error).toBeUndefined();

        // # Sign in with the old email and password
        await submitLoginForm(emailUser.email, emailUser.password);

        // * Verify the login fails
        await waitFor(LoginScreen.passwordInputError).toBeVisible().withTimeout(timeouts.TEN_SEC);
        await expect(LoginScreen.loginScreen).toBeVisible();

        // # Sign in with the LDAP username and password
        await submitLoginForm(ldapUser.username, ldapUser.password);

        // * Verify the login goes to the channel list of the team the account was in, so no new account was created
        jestExpect(await waitForSsoLanding()).toBe('channelList');
        const {user: switched} = await User.apiGetUserById(siteOneUrl, emailUser.id);
        jestExpect([switched.auth_service, switched.auth_data]).toEqual(['ldap', ldapUser.username]);

        // # Log out
        await logoutFromApp();
    });

    it('should sign in with a new password after an LDAP account is switched to email', async () => {
        // # Sign in as a directory user, pick a team and log out
        const ldapUser = await addLdapUser('ldaptoemail');
        await patchLdap();
        await submitLoginForm(ldapUser.username, ldapUser.password);
        const landed = await waitForSsoLanding();
        const {user: created} = await User.apiGetUserByUsername(siteOneUrl, ldapUser.username);
        await joinTeamAfterSsoLogin({landed, userId: created.id, teamId: team.id});
        await logoutFromApp();

        // # Switch the account to email and set its password, as the switch clears it
        const {error: switchError} = await User.apiUpdateUserAuth(siteOneUrl, created.id, {auth_service: 'email'});
        jestExpect(switchError).toBeUndefined();
        const {error: passwordError} = await User.apiUpdateUserPassword(siteOneUrl, created.id, switchedPassword);
        jestExpect(passwordError).toBeUndefined();

        // # Sign in with the email and the new password
        await LoginScreen.login({newUser: {email: created.email, password: switchedPassword}});

        // * Verify the login reaches the channel list on an account that signs in by email
        await expect(ChannelListScreen.headerTeamButton).toBeVisible();
        const {user: switched} = await User.apiGetUserById(siteOneUrl, created.id);
        jestExpect(switched.auth_service).toBe('');

        // # Log out
        await logoutFromApp();
    });
});
