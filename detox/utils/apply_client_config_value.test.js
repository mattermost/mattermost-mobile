// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

/* eslint-disable no-process-env */

// CI script unit tests: run with `node --test detox/utils/apply_client_config_value.test.js`.

const assert = require('node:assert/strict');
const {execFile} = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const {afterEach, beforeEach, describe, it} = require('node:test');
const {promisify} = require('node:util');

const SCRIPT = path.join(__dirname, '..', 'maestro', 'scripts', 'apply_client_config_value.sh');
const PATCH = '{"SupportSettings":{"ReportAProblemType":"default"}}';

// Longer than the script's curl --max-time below, so a hung patch times out (curl exit 28).
const HANG_MS = 2500;

// A Mattermost stand-in whose config/patch applies the value at once but answers the first `hangPatches`
// patches only after the client has timed out, like a save that is slow to return on a busy server.
function startServer({hangPatches}) {
    const state = {value: 'link', patches: 0, hangPatches, timers: []};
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
                state.patches += 1;
                state.value = JSON.parse(body).SupportSettings.ReportAProblemType;
                if (state.hangPatches > 0) {
                    state.hangPatches -= 1;
                    state.timers.push(setTimeout(() => json({}), HANG_MS));
                    return;
                }
                json({});
            } else if (req.url === '/api/v4/config/client?format=old') {
                json({ReportAProblemType: state.value});
            } else if (req.url === '/api/v4/config/environment') {
                json({});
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

async function runScript(url, env) {
    try {
        const {stdout, stderr} = await promisify(execFile)('bash', [SCRIPT, url, 'token', PATCH, 'ReportAProblemType', 'default'], {
            env: {...process.env, CONFIG_MAX_TIME_SECS: '1', CONFIG_TIMED_OUT_WRITE_SETTLE_SECS: '1', ...env},
        });
        return {code: 0, stdout, stderr};
    } catch (error) {
        return {code: error.code, stdout: error.stdout, stderr: error.stderr};
    }
}

describe('apply_client_config_value.sh', () => {
    let mock;
    let tmpDir;

    beforeEach(() => {
        tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'apply-client-config-'));
    });

    afterEach(() => {
        mock.state.timers.forEach(clearTimeout);
        mock.server.closeAllConnections();
        mock.server.close();
        fs.rmSync(tmpDir, {recursive: true, force: true});
    });

    it('should keep accepting a matching read after a timed-out patch without the confirm flag', async () => {
        mock = await startServer({hangPatches: 1});

        const result = await runScript(mock.url, {});

        assert.equal(result.code, 0);
        assert.equal(mock.state.patches, 1);
    });

    it('should re-apply a timed-out patch and succeed once a later patch completes with the confirm flag', async () => {
        mock = await startServer({hangPatches: 1});

        const result = await runScript(mock.url, {CONFIG_CONFIRM_TIMED_OUT_WRITE: '1'});

        assert.equal(result.code, 0);
        assert.equal(mock.state.patches, 2);
        assert.match(result.stdout, /Verified ReportAProblemType=default in the client config \(attempt 2\)/);
    });

    it('should exit 4 when every patch times out with the confirm flag, even though the read matches', async () => {
        mock = await startServer({hangPatches: 3});
        const diagnosisFile = path.join(tmpDir, 'diagnosis.txt');

        const result = await runScript(mock.url, {CONFIG_CONFIRM_TIMED_OUT_WRITE: '1', CONFIG_DIAGNOSIS_FILE: diagnosisFile});

        assert.equal(result.code, 4);
        assert.equal(mock.state.patches, 3);
        assert.match(fs.readFileSync(diagnosisFile, 'utf8'), /ReportAProblemType=default is unconfirmed: a config\/patch timed out and no later patch completed/);
    });
});
