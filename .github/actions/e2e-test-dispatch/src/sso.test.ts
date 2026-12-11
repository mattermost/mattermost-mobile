import assert from "node:assert/strict";
import { test } from "node:test";
import { touchesSso } from "./sso.ts";

test("touchesSso is true for the SSO screens, entry points, specs, configurations and E2E lane files", () => {
    for (const name of [
        "app/screens/sso/sso_authentication.tsx",
        "app/screens/login/form.tsx",
        "app/routes/+native-intent.ts",
        "app/routes/(unauthenticated)/sso.tsx",
        "app/utils/deep_link/index.ts",
        "app/actions/remote/session.ts",
        "app/client/rest/users.ts",
        "app/utils/server/index.ts",
        "detox/e2e/test/products/sso/sso_saml_login.e2e.ts",
        "detox/e2e/support/sso_keycloak.ts",
        "detox/.detoxrc.json",
        ".github/actions/e2e-test-dispatch/src/common.ts",
        ".github/workflows/e2e-test-ci.yml",
    ]) {
        assert.equal(touchesSso(`${name}\t`), true, name);
    }
});

test("touchesSso is false for other app and test files, and true for a file renamed away from an SSO path", () => {
    assert.equal(touchesSso("app/screens/home/index.tsx\t\ndetox/e2e/support/server_api/user.ts\t"), false);
    assert.equal(touchesSso("docs/sso.md\tapp/screens/sso/old.tsx"), true);
});
