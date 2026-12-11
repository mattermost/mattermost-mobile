import { compileGlob } from "./impact.ts";

/**
 * What counts as touching SSO. A change to one of these paths adds the SSO lanes to an automatic run (see
 * touchesSso below, and addLanes and pushTouchesSso in dispatch.ts): the sign-in and SSO screens, the routes and entry points that receive an SSO
 * callback or deep link, the session actions, the login screen decision and one-time code exchange (the users client and the server utilities), the SSO specs and their helpers, the SSO Detox configurations, and
 * the E2E dispatcher and lane files themselves. Globs as in paths.json: ** crosses directories, * stays in one.
 */
export const SSO_PATHS: readonly string[] = [
    "app/screens/sso/**",
    "app/screens/login/**",
    "app/routes/(unauthenticated)/sso.tsx",
    "app/routes/(unauthenticated)/login.tsx",
    "app/routes/(modals)/(add-server)/sso.ts",
    "app/routes/(modals)/(add-server)/login.ts",
    "app/routes/+native-intent.ts",
    "app/utils/deep_link/**",
    "app/utils/saml_challenge.ts",
    "app/constants/sso.ts",
    "app/actions/remote/session.ts",
    "app/client/rest/users.ts",
    "app/utils/server/**",
    "detox/e2e/test/products/sso/**",
    "detox/e2e/support/sso_*.ts",
    "detox/.detoxrc.json",
    ".github/actions/e2e-test-dispatch/**",
    ".github/actions/e2e-test-stack-keycloak/**",
    ".github/workflows/e2e-test-ci.yml",
    ".github/workflows/e2e-test-dispatch.yml",
    ".github/workflows/e2e-test-setup.yml",
    ".github/workflows/e2e-test-stack-destroy.yml",
    ".github/workflows/e2e-android-template-v2.yml",
    ".github/workflows/e2e-ios-template-v2.yml",
];

const MATCHERS = SSO_PATHS.map(compileGlob);

/**
 * Whether any changed path, or its previous path, is an SSO path. The files are one pair per line, the filename and
 * the previous filename, tab separated.
 */
export function touchesSso(filesTsv: string): boolean {
    for (const line of filesTsv.split("\n")) {
        for (const name of line.split("\t")) {
            if (name && MATCHERS.some((matcher) => matcher.test(name))) return true;
        }
    }
    return false;
}
