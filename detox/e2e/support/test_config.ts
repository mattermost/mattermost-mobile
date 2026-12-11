// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

// this enables creating a .venv file in /detox to handle the environment variables
import {config} from 'dotenv';
config({path: './detox/.env'});

const isIos = process.env.IOS === 'true';
const platformSiteOneUrl = isIos ? process.env.IOS_SITE_1_URL : process.env.ANDROID_SITE_1_URL;
const platformSiteTwoUrl = isIos ? process.env.IOS_SITE_2_URL : process.env.ANDROID_SITE_2_URL;

// CI can export these logical site names as empty strings, so `||` is deliberate: an empty
// value must fall back to the platform-specific URL rather than count as configured.
const configuredSiteOneUrl = process.env.SITE_1_URL || platformSiteOneUrl;
const configuredSiteTwoUrl = process.env.SITE_2_URL || platformSiteTwoUrl;
const configuredSiteThreeUrl = process.env.SITE_3_URL;

export const serverOneUrl = configuredSiteOneUrl || (isIos ? 'http://localhost:8065' : 'http://10.0.2.2:8065');
export const siteOneUrl = configuredSiteOneUrl || 'http://localhost:8065';
export const serverTwoUrl = configuredSiteTwoUrl || serverOneUrl;
export const siteTwoUrl = configuredSiteTwoUrl || siteOneUrl;
export const serverThreeUrl = configuredSiteThreeUrl || serverOneUrl;
export const siteThreeUrl = configuredSiteThreeUrl || siteOneUrl;
export const hasSecondServer = Boolean(configuredSiteTwoUrl) && siteTwoUrl !== siteOneUrl;
export const hasThreeDistinctServers = hasSecondServer &&
    Boolean(configuredSiteThreeUrl) &&
    siteThreeUrl !== siteOneUrl &&
    siteThreeUrl !== siteTwoUrl;

/** The app's SSO redirect scheme; the E2E builds register mmauthbeta:// (their app id contains rnbeta). */
export const ssoCallbackScheme = process.env.SSO_CALLBACK_SCHEME || 'mmauthbeta://';

/**
 * Keycloak facts for the SSO specs that sign in through a real identity provider. They are empty unless
 * the E2E stack was created with the keycloak service; the specs skip when they are unset.
 */
export const keycloakUrl = process.env.KEYCLOAK_URL || '';
export const keycloakRealm = process.env.KEYCLOAK_REALM || '';
export const keycloakUsername = process.env.KEYCLOAK_USERNAME || '';
export const keycloakPassword = process.env.KEYCLOAK_PASSWORD || '';
export const keycloakSamlClientId = process.env.KEYCLOAK_SAML_CLIENT_ID || '';
export const keycloakSamlIdpCertificateFile = process.env.KEYCLOAK_SAML_IDP_CERT_FILE || '';
export const keycloakOidcClientId = process.env.KEYCLOAK_OIDC_CLIENT_ID || '';
export const keycloakOidcClientSecret = process.env.KEYCLOAK_OIDC_CLIENT_SECRET || '';
export const keycloakAdminUsername = process.env.KEYCLOAK_ADMIN_USERNAME || '';
export const keycloakAdminPassword = process.env.KEYCLOAK_ADMIN_PASSWORD || '';
export const hasKeycloak = Boolean(keycloakUrl && keycloakRealm && keycloakUsername && keycloakPassword && keycloakSamlClientId && keycloakSamlIdpCertificateFile);

/** The specs that create their own Keycloak users need the admin account of the realm as well. */
export const hasKeycloakAdmin = hasKeycloak && Boolean(keycloakAdminUsername && keycloakAdminPassword);

/** The specs that sign in through OpenID also need the client of the realm's OpenID registration. */
export const hasKeycloakOpenId = hasKeycloakAdmin && Boolean(keycloakOidcClientId && keycloakOidcClientSecret);
export const smtpUrl = process.env.SMTP_URL || 'http://127.0.0.1:9001';
export const adminEmail = process.env.ADMIN_EMAIL || 'sysadmin@sample.mattermost.com';
export const adminUsername = process.env.ADMIN_USERNAME || 'sysadmin';
export const adminPassword = process.env.ADMIN_PASSWORD || 'Sys@dmin-sample1';
export const ldapServer = process.env.LDAP_SERVER || '127.0.0.1';
export const ldapPort = process.env.LDAP_PORT || 389;

/**
 * What the LDAP specs need to add directory users from the test runner: the bind password of the
 * stack's OpenLDAP admin, and where the runner reaches that directory: the WebSocket tunnel the stack
 * publishes (LDAP_TUNNEL_URL, with LDAP_TUNNEL_USERNAME and LDAP_TUNNEL_PASSWORD), else LDAP_SERVER and
 * LDAP_PORT above. The server reaches the directory on the stack's network, as LDAP_MM_SERVER and
 * LDAP_MM_PORT. The bind DN defaults to the stack's.
 */
export const ldapBindDn = process.env.LDAP_BIND_DN || 'cn=admin,dc=mm,dc=test,dc=com';
export const ldapBindPassword = process.env.LDAP_BIND_PASSWORD || '';
const E2E_ORGANIZATIONAL_UNIT = 'ou=e2etest';
const configuredBaseDn = process.env.LDAP_BASE_DN || 'dc=mm,dc=test,dc=com';

/** The entry the specs' directory users live under: the stack's base DN, in an ou= the specs can create. */
export const ldapBaseDn = (/^ou=/i).test(configuredBaseDn) ? configuredBaseDn : `${E2E_ORGANIZATIONAL_UNIT},${configuredBaseDn}`;
export const ldapMmServer = process.env.LDAP_MM_SERVER || 'openldap';
export const ldapMmPort = Number(process.env.LDAP_MM_PORT || 389);
export const ldapTunnelUrl = process.env.LDAP_TUNNEL_URL || '';
export const ldapTunnelUsername = process.env.LDAP_TUNNEL_USERNAME || 'ldap';
export const ldapTunnelPassword = process.env.LDAP_TUNNEL_PASSWORD || '';
export const hasLdapTunnel = Boolean(ldapTunnelUrl && ldapTunnelPassword);

/** The LDAP specs run with the bind password, whether the runner reaches the directory through the tunnel or directly. */
export const hasOpenLdap = Boolean(ldapBindPassword);
export const webhookBaseUrl = (() => {
    // A soft-failed sidecar writes an empty WEBHOOK_BASE_URL. Do not fall back to localhost —
    // it looks healthy locally while Mattermost cloud cannot reach the tunnel.
    if (process.env.WEBHOOK_SIDECAR_READY === 'false') {
        return '';
    }
    if (Object.prototype.hasOwnProperty.call(process.env, 'WEBHOOK_BASE_URL')) {
        return process.env.WEBHOOK_BASE_URL ?? '';
    }
    return 'http://localhost:3000';
})();

// trycloudflare tunnels pass runner health checks but Cloud callbacks stall, and loopback
// is unreachable from Cloud/Spinwick — exclude both in CI.
const isLoopbackWebhook = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:|\/|$)/.test(webhookBaseUrl);
const isTrycloudflareWebhook = webhookBaseUrl.includes('trycloudflare.com');

/** Sidecar URL present — enough for runner→sidecar posts (render-only mm_blocks). */
export const hasWebhookSidecar = Boolean(webhookBaseUrl);

/**
 * Mattermost Cloud can call back into the sidecar; trycloudflare and loopback CI cannot.
 */
export const hasStableWebhookIngress = Boolean(
    webhookBaseUrl &&
    !isTrycloudflareWebhook &&
    !(isLoopbackWebhook && process.env.CI === 'true') &&
    process.env.WEBHOOK_CALLBACKS_REACHABLE !== 'false',
);

/** Custom profile attributes. Spinwick does not set this flag. */
export const hasCustomProfileAttributes =
    process.env.MM_FEATUREFLAGS_CUSTOMPROFILEATTRIBUTES === 'true';

/**
 * Whether the server defines FeatureFlagChannelAttributes at all (v12.0+ only), set by
 * global_setup.js. Presence is the signal; the suite still toggles the flag's value itself.
 */
export const hasChannelAttributes = process.env.MM_SERVER_HAS_CHANNEL_ATTRIBUTES === 'true';

/** Whether the server's license and remote-cluster service support Shared Channels, set by global_setup.js. */
export const hasSharedChannels = process.env.MM_SERVER_HAS_SHARED_CHANNELS === 'true';
export const maxFileSizePinned = process.env.MM_SERVER_MAX_FILE_SIZE_PINNED === 'true';

/**
 * Whether the server supports a permission policy action, e.g. 'create_burn_on_read_post', from
 * MM_SERVER_POLICY_ACTIONS (set by global_setup.js). True when that couldn't be determined, so an
 * unknown never skips a suite.
 */
export const serverSupportsPolicyAction = (action: string): boolean => {
    const actions = process.env.MM_SERVER_POLICY_ACTIONS;
    return actions === undefined || actions.split(',').includes(action);
};
