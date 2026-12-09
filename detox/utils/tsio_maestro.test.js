// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

/* eslint-disable no-process-env */

// CI script unit tests: run with `node --test detox/utils/tsio_maestro.test.js`.

const assert = require('node:assert/strict');
const {execFile} = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const {afterEach, beforeEach, describe, it} = require('node:test');
const {promisify} = require('node:util');

const REPO_ROOT = path.join(__dirname, '..', '..');
const MAESTRO_DIR = path.join(REPO_ROOT, 'detox', 'maestro');
const SCRIPT = path.join(MAESTRO_DIR, 'scripts', 'tsio_maestro.sh');
const PASSWORD = 'seeded-password-0123456789';
const TOKEN = 'seeded-admin-token-abcdefghij';

// A Mattermost stand-in for apply_client_config_value.sh: config/patch sets SupportSettings values, which the client
// config serves as strings. A patch to a value in failValues answers 500; a key in envOwned is set by environment.
// The first patch to a value in slowValues is saved at once but answered only after slowMs, past the client's timeout.
function startServer({envOwned = [], failValues = [], slowValues = [], slowMs = 3000} = {}) {
    const state = {config: {ReportAProblemType: 'default', AllowDownloadLogs: 'true'}, patches: [], envOwned, failValues, slowValues};
    const server = http.createServer((req, res) => {
        let body = '';
        req.on('data', (chunk) => {
            body += chunk;
        });
        req.on('end', () => {
            const json = (payload) => {
                res.setHeader('Content-Type', 'application/json');
                res.end(JSON.stringify(payload));
            };
            if (req.method === 'PUT' && req.url === '/api/v4/config/patch') {
                const support = JSON.parse(body).SupportSettings;
                state.patches.push(support);
                if (Object.values(support).some((v) => state.failValues.includes(String(v)))) {
                    res.statusCode = 500;
                    res.end();
                    return;
                }
                for (const [key, value] of Object.entries(support)) {
                    state.config[key] = String(value);
                }
                const slow = Object.values(support).find((v) => state.slowValues.includes(String(v)));
                if (slow === undefined) {
                    json({});
                    return;
                }
                state.slowValues = state.slowValues.filter((v) => v !== String(slow));
                setTimeout(() => json({}), slowMs);
            } else if (req.url === '/api/v4/config/client?format=old') {
                json(state.config);
            } else if (req.url === '/api/v4/config/environment') {
                json({SupportSettings: Object.fromEntries(state.envOwned.map((key) => [key, true]))});
            } else if (req.url === '/api/v4/config') {
                json({ExperimentalSettings: {RestrictSystemAdmin: false}});
            } else {
                res.statusCode = 404;
                res.end();
            }
        });
    });
    return new Promise((resolve) => {
        server.listen(0, '127.0.0.1', () => resolve({server, state, url: `http://127.0.0.1:${server.address().port}`}));
    });
}

// A Maestro that records its arguments and the ReportAProblemType the server serves while it runs, writes the seeded
// password into its debug output and its failure message, and passes or fails as FAKE_MAESTRO_STATUS says.
const FAKE_MAESTRO = `#!/usr/bin/env bash
printf '%s\\n' "$*" >> "$FAKE_LOG"
curl -s "$FAKE_SITE/api/v4/config/client?format=old" | python3 -c 'import json,sys; print("seen=" + json.load(sys.stdin)["ReportAProblemType"])' >> "$FAKE_LOG"
out="" debug="" flow=""
while [[ $# -gt 0 ]]; do
  case "$1" in
    --output) out="$2"; shift 2 ;;
    --debug-output) debug="$2"; shift 2 ;;
    --env | --device | --platform | --format | --test-output-dir) shift 2 ;;
    --*) shift ;;
    *) flow="$1"; shift ;;
  esac
done
[[ -f "$flow" ]] || { echo "no flow at $flow (cwd $PWD)" >&2; exit 2; }
echo "inputText: $FAKE_PASSWORD" > "$debug/commands.json"
name=$(basename "$flow" .yml)
cat > "$out" <<XML
<?xml version="1.0" encoding="UTF-8"?>
<testsuites><testsuite name="Test Suite" tests="1">
<testcase id="$name" name="$name" classname="$name" time="3.0" status="\${FAKE_MAESTRO_STATUS:-SUCCESS}">\${FAKE_MAESTRO_FAILURE:+<failure>typed $FAKE_PASSWORD</failure>}</testcase>
</testsuite></testsuites>
XML
[[ "\${FAKE_MAESTRO_STATUS:-SUCCESS}" == SUCCESS ]]
`;

const FAKE_ADB = `#!/usr/bin/env bash
printf 'adb %s\\n' "$*" >> "$FAKE_LOG"
`;

// reset_ios_app.sh's simctl: the app container is a directory it can copy, and every other call succeeds.
const FAKE_XCRUN = `#!/usr/bin/env bash
printf 'xcrun %s\\n' "$*" >> "$FAKE_LOG"
if [[ "$2" == get_app_container ]]; then
  mkdir -p "$FAKE_APP"
  echo "$FAKE_APP"
fi
`;

async function run(args, env) {
    try {
        const {stdout, stderr} = await promisify(execFile)('bash', [SCRIPT, ...args], {cwd: MAESTRO_DIR, env});
        return {code: 0, stdout, stderr};
    } catch (error) {
        return {code: error.code, stdout: error.stdout, stderr: error.stderr};
    }
}

describe('tsio_maestro.sh', () => {
    let mock;
    let tmpDir;
    let env;
    let iter;

    // dispatch-run's arguments, from detox/maestro, as test-system-io-dispatch-run/src/maestro.ts builds them.
    const unit = (flow, platform = 'android', device = []) => ['test', ...device, '--platform', platform,
        '--env', 'SITE_1_URL=from-dispatch-run', '--format', 'junit',
        '--output', path.join(iter, 'maestro-batch.xml'),
        '--test-output-dir', path.join(iter, 'artifacts'), '--flatten-debug-output', `flows/account/${flow}`];
    const junitPath = () => path.join(iter, 'maestro-batch.xml');
    const junit = () => fs.readFileSync(junitPath(), 'utf8');
    const log = () => (fs.existsSync(env.FAKE_LOG) ? fs.readFileSync(env.FAKE_LOG, 'utf8') : '');
    const maestroCalls = () => log().split('\n').filter((line) => line.startsWith('test '));
    const marker = () => path.join(env.MAESTRO_TSIO_STATE_DIR, 'pending-restore');

    async function setup(serverOptions, {password = PASSWORD} = {}) {
        mock = await startServer(serverOptions);
        const bin = path.join(tmpDir, 'bin');
        fs.mkdirSync(bin);
        fs.writeFileSync(path.join(bin, 'maestro'), FAKE_MAESTRO, {mode: 0o755});
        fs.writeFileSync(path.join(bin, 'adb'), FAKE_ADB, {mode: 0o755});
        fs.writeFileSync(path.join(bin, 'xcrun'), FAKE_XCRUN, {mode: 0o755});
        const envFile = path.join(tmpDir, 'env.sh');
        fs.writeFileSync(envFile, [
            `export SITE_1_URL='${mock.url}'`,
            `export ADMIN_TOKEN='${TOKEN}'`,
            "export TEST_USER_EMAIL='user@example.com'",
            `export TEST_USER_PASSWORD='${password}'`,
            "export TEST_TEAM_NAME='team-1'",
        ].join('\n'));
        env = {
            ...process.env,
            PATH: `${bin}:${process.env.PATH}`,
            MAESTRO_BIN: path.join(bin, 'maestro'),
            MAESTRO_TEST_ENV_FILE: envFile,
            MAESTRO_TSIO_STATE_DIR: path.join(tmpDir, 'state'),
            FAKE_LOG: path.join(tmpDir, 'fake.log'),
            FAKE_SITE: mock.url,
            FAKE_PASSWORD: password,
            FAKE_APP: path.join(tmpDir, 'Fake.app'),
            CONFIG_MAX_TIME_SECS: '2',
            CONFIG_TIMED_OUT_WRITE_SETTLE_SECS: '0',
        };
        delete env.SYNC_TOKEN;
        delete env.MAESTRO_APP_ID;
    }

    beforeEach(() => {
        tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tsio-maestro-'));
        iter = path.join(tmpDir, 'worker', 'iter-0');
    });

    afterEach(() => {
        mock.server.closeAllConnections();
        mock.server.close();
        fs.rmSync(tmpDir, {recursive: true, force: true});
    });

    it('should print the seeded values and the CI settings as dispatch-run maestro-env lines', async () => {
        await setup();

        const result = await run(['env', '--platform', 'ios'], env);

        assert.equal(result.code, 0, result.stderr);
        assert.deepEqual(result.stdout.trim().split('\n'), [
            `SITE_1_URL=${mock.url}`,
            'TEST_USER_EMAIL=user@example.com',
            `TEST_USER_PASSWORD=${PASSWORD}`,
            'TEST_CHANNEL_NAME=',
            'TEST_CHANNEL_ID=',
            'TEST_TEAM_NAME=team-1',
            `ADMIN_TOKEN=${TOKEN}`,
            'SYNC_TOKEN=',
            'MAESTRO_APP_ID=com.mattermost.rnbeta',
            'MAESTRO_CI=true',
            'SIMULATOR_TIMEZONE=America/New_York',
            'EXPECTED_TIMEZONE_REGION=New York',
        ]);
    });

    it("should run the flow with dispatch-run's arguments and Maestro's own result, redacting what it wrote", async () => {
        await setup();

        const result = await run(unit('attach_logs.yml'), {...env, FAKE_MAESTRO_STATUS: 'FAILED', FAKE_MAESTRO_FAILURE: '1'});

        assert.equal(result.code, 1);
        const calls = maestroCalls();
        assert.equal(calls.length, 1);
        assert.equal(calls[0], [...unit('attach_logs.yml').slice(0, -1), '--debug-output', path.join(iter, 'debug'), 'flows/account/attach_logs.yml'].join(' '));
        assert.match(junit(), /status="FAILED"/);
        assert.match(junit(), /typed \[REDACTED\]/);
        assert.equal(fs.readFileSync(path.join(iter, 'debug', 'commands.json'), 'utf8'), 'inputText: [REDACTED]\n');
        assert.deepEqual(mock.state.patches, []);
        assert.match(log(), /adb shell am force-stop com.android.chrome/);
    });

    it('should run a config-gated flow on its patched config and confirm the restore after it', async () => {
        await setup();

        const result = await run(unit('report_problem_link_mode.yml'), env);

        assert.equal(result.code, 0, result.stdout + result.stderr);
        assert.match(log(), /seen=link/);
        assert.equal(mock.state.config.ReportAProblemType, 'default');
        assert.equal(fs.existsSync(marker()), false);
    });

    it('should re-apply a timed-out config patch instead of accepting a matching read', async () => {
        await setup({slowValues: ['link']});

        const result = await run(unit('report_problem_link_mode.yml'), env);

        assert.equal(result.code, 0, result.stdout + result.stderr);
        assert.deepEqual(mock.state.patches.map((patch) => patch.ReportAProblemType), ['link', 'link', 'default']);
        assert.match(result.stderr, /config\/patch timed out on attempt 1; waiting 0s for the save to finish before re-applying it/);
        assert.match(log(), /seen=link/);
        assert.equal(mock.state.config.ReportAProblemType, 'default');
        assert.equal(fs.existsSync(marker()), false);
    });

    it('should reinstall the iOS app before the flow and patch the link variant for report_problem_action there only', async () => {
        await setup();

        const ios = await run(unit('report_problem_action.yml', 'ios', ['--device', 'SIM-1']), env);
        const iosLog = log();
        fs.rmSync(env.FAKE_LOG);
        const android = await run(unit('report_problem_action.yml'), env);

        assert.equal(ios.code, 0, ios.stdout + ios.stderr);
        assert.match(iosLog, /xcrun simctl uninstall SIM-1 com.mattermost.rnbeta/);
        assert.match(iosLog, /--env MAESTRO_APP_RESET_BY_RUNNER=true --debug-output/);
        assert.match(iosLog, /seen=link/);
        assert.equal(android.code, 0, android.stdout + android.stderr);
        assert.match(log(), /seen=default/);
        assert.doesNotMatch(log(), /MAESTRO_APP_RESET_BY_RUNNER/);
    });

    it('should not run a config-gated flow whose config the server will not take, leaving no JUnit', async () => {
        await setup({envOwned: ['AllowDownloadLogs']});

        const result = await run(unit('attach_logs_disabled_when_download_logs_off.yml'), env);

        assert.equal(result.code, 1);
        assert.match(result.stdout, /Not run: AllowDownloadLogs=false is not writable/);
        assert.equal(maestroCalls().length, 0);
        assert.equal(fs.existsSync(junitPath()), false);
    });

    it('should clear Gmail before the mail-mode flow', async () => {
        await setup();

        const result = await run(unit('report_problem_mail_mode.yml'), env);

        assert.equal(result.code, 0, result.stdout + result.stderr);
        assert.match(log(), /adb shell pm clear com.google.android.gm\n[^]*seen=email/);
    });

    it('should not run the next flow until an unconfirmed restore is confirmed', async () => {
        await setup({failValues: ['default']});

        const gated = await run(unit('report_problem_link_mode.yml'), env);
        const blocked = await run(unit('attach_logs.yml'), env);
        mock.state.failValues = [];
        const recovered = await run(unit('attach_logs.yml'), env);

        assert.equal(gated.code, 1);
        assert.equal(blocked.code, 1);
        assert.match(blocked.stdout, /Not run: an earlier flow on this worker left its config unrestored/);
        assert.equal(recovered.code, 0, recovered.stdout + recovered.stderr);
        assert.equal(maestroCalls().length, 2);
        assert.equal(mock.state.config.ReportAProblemType, 'default');
        assert.equal(fs.existsSync(marker()), false);
    });

    it("should remove a flow's output when a seeded secret is too short to redact", async () => {
        await setup({}, {password: 'pw1234'});

        const result = await run(unit('attach_logs.yml'), env);

        assert.equal(result.code, 1);
        assert.match(result.stdout, /Results withheld/);
        assert.equal(fs.existsSync(iter), false);
    });
});
