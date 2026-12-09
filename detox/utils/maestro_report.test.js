// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

// CI util unit tests: run with `node --test detox/utils/maestro_report.test.js`.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {afterEach, beforeEach, describe, it} = require('node:test');

const {
    compareMaestroJunitFilenames,
    generateMaestroHtmlReport,
    mergeMaestroBatchReportsFromDir,
    parseMaestroReport,
    writeMaestroJestJsonForTsio,
} = require('./maestro_report');

describe('writeMaestroJestJsonForTsio', () => {
    let tmpDir;

    beforeEach(() => {
        tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'maestro-jest-tsio-'));
    });

    afterEach(() => {
        fs.rmSync(tmpDir, {recursive: true, force: true});
    });

    function writeXml(contents) {
        const xmlPath = path.join(tmpDir, 'maestro-report.xml');
        fs.writeFileSync(xmlPath, contents);
        return xmlPath;
    }

    it('returns false without writing when input is missing or empty', () => {
        const missingOut = path.join(tmpDir, 'missing.json');
        assert.equal(writeMaestroJestJsonForTsio(path.join(tmpDir, 'nope.xml'), missingOut), false);
        assert.equal(fs.existsSync(missingOut), false);

        const emptyXml = writeXml(`<?xml version="1.0"?>
<testsuites>
  <testsuite name="s" tests="0" failures="0" errors="0" skipped="0" time="0"/>
</testsuites>`);
        const emptyOut = path.join(tmpDir, 'empty.json');
        assert.equal(writeMaestroJestJsonForTsio(emptyXml, emptyOut), false);
        assert.equal(fs.existsSync(emptyOut), false);
    });

    it('maps Maestro passed/skipped/failed to Jest passed/pending/failed', () => {
        const xmlPath = writeXml(`<?xml version="1.0"?>
<testsuites>
  <testsuite name="s" tests="3" failures="1" errors="0" skipped="1" time="3">
    <testcase name="login" classname="auth" file="detox/maestro/flows/account/login.yml" time="1.5"/>
    <testcase name="skip_me" classname="auth" file="detox/maestro/flows/account/skip.yml" time="0.1">
      <skipped/>
    </testcase>
    <testcase name="broken" classname="channels" file="detox/maestro/flows/channels/broken.yml" time="1.2">
      <failure message="boom">boom</failure>
    </testcase>
  </testsuite>
</testsuites>`);
        const outPath = path.join(tmpDir, 'out.json');
        assert.equal(writeMaestroJestJsonForTsio(xmlPath, outPath), true);

        const payload = JSON.parse(fs.readFileSync(outPath, 'utf8'));
        const byTitle = Object.fromEntries(
            payload.testResults.flatMap((suite) => suite.assertionResults.map((ar) => [ar.title, ar.status])),
        );
        assert.deepEqual(byTitle, {
            login: 'passed',
            skip_me: 'pending',
            broken: 'failed',
        });
        assert.equal(payload.numPassedTests, 1);
        assert.equal(payload.numPendingTests, 1);
        assert.equal(payload.numFailedTests, 1);
        assert.equal(payload.numTotalTests, 3);
        assert.equal(payload.success, false);
        assert.ok(payload.snapshot);
        assert.equal(payload.snapshot.total, 0);
        assert.equal(payload.wasInterrupted, false);
    });

    it('groups assertions by file/classname key', () => {
        const xmlPath = writeXml(`<?xml version="1.0"?>
<testsuites>
  <testsuite name="s" tests="2" failures="0" errors="0" skipped="0" time="2">
    <testcase name="one" classname="auth" file="detox/maestro/flows/account/login.yml" time="1"/>
    <testcase name="two" classname="auth" file="detox/maestro/flows/account/login.yml" time="1"/>
  </testsuite>
</testsuites>`);
        const outPath = path.join(tmpDir, 'grouped.json');
        assert.equal(writeMaestroJestJsonForTsio(xmlPath, outPath), true);

        const payload = JSON.parse(fs.readFileSync(outPath, 'utf8'));
        assert.equal(payload.numTotalTestSuites, 1);
        assert.equal(payload.testResults.length, 1);
        assert.equal(payload.testResults[0].name, 'detox/maestro/flows/account/login.yml');
        assert.deepEqual(
            payload.testResults[0].assertionResults.map((ar) => ar.title),
            ['one', 'two'],
        );
        assert.equal(payload.success, true);
        assert.equal(payload.numPassedTests, 2);
        assert.equal(payload.numFailedTests, 0);
    });
});

describe('compareMaestroJunitFilenames', () => {
    it('should order batch files numerically and report files deterministically', () => {
        const files = [
            'maestro-report-T3261_2.xml',
            'maestro-batch-10.xml',
            'maestro-batch-2.xml',
            'maestro-report-T67856_4.xml',
        ];
        assert.deepEqual([...files].sort(compareMaestroJunitFilenames), [
            'maestro-batch-2.xml',
            'maestro-batch-10.xml',
            'maestro-report-T3261_2.xml',
            'maestro-report-T67856_4.xml',
        ]);
    });
});

describe('mergeMaestroBatchReportsFromDir', () => {
    let buildDir;
    let reportPath;

    const junit = (name, failed) => `<?xml version="1.0"?>
<testsuites>
  <testsuite name="s" tests="1" failures="${failed ? 1 : 0}" errors="0" skipped="0" time="1">
    <testcase name="${name}" classname="account" file="detox/maestro/flows/account/${name}.yml" time="1.0">${failed ? '<failure>boom</failure>' : ''}</testcase>
  </testsuite>
</testsuites>`;

    const write = (file, contents) => fs.writeFileSync(path.join(buildDir, file), contents);
    const summary = () => {
        const {stats, flows} = parseMaestroReport(reportPath);
        return {tests: stats.tests, failures: stats.failures, flows: flows.map((f) => `${f.name}:${f.status}`)};
    };

    beforeEach(() => {
        buildDir = fs.mkdtempSync(path.join(os.tmpdir(), 'maestro-merge-'));
        reportPath = path.join(buildDir, 'maestro-report.xml');
        write('maestro-batch-1.xml', junit('login', false));
        write('maestro-batch-2.xml', junit('logout', false));
        write('maestro-report-T3261_1.xml', junit('report_problem_link_mode', true));
    });

    afterEach(() => {
        fs.rmSync(buildDir, {recursive: true, force: true});
    });

    it('should merge the batches and the dedicated steps\' reports', () => {
        assert.equal(mergeMaestroBatchReportsFromDir(buildDir, reportPath), reportPath);
        assert.deepEqual(summary(), {
            tests: 3,
            failures: 1,
            flows: ['login:passed', 'logout:passed', 'report_problem_link_mode:failed'],
        });
    });

    it('should keep a failure that has no message when the report is merged again', () => {
        fs.writeFileSync(reportPath, junit('login', false).replace('time="1.0"></testcase>', 'time="1.0"><failure/></testcase>'));

        mergeMaestroBatchReportsFromDir(buildDir, reportPath);
        mergeMaestroBatchReportsFromDir(buildDir, reportPath);

        assert.deepEqual(summary(), {
            tests: 2,
            failures: 2,
            flows: ['login:failed', 'report_problem_link_mode:failed'],
        });
    });

    it('should add the dedicated steps\' reports to an existing report without counting the batches twice', () => {
        fs.writeFileSync(reportPath, junit('login', false));

        mergeMaestroBatchReportsFromDir(buildDir, reportPath);
        mergeMaestroBatchReportsFromDir(buildDir, reportPath);

        assert.deepEqual(summary(), {
            tests: 2,
            failures: 1,
            flows: ['login:passed', 'report_problem_link_mode:failed'],
        });
    });
});

describe('generateMaestroHtmlReport', () => {
    let tmpDir;

    beforeEach(() => {
        tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'maestro-html-'));
    });

    afterEach(() => {
        fs.rmSync(tmpDir, {recursive: true, force: true});
    });

    const testcase = (name, skipped) =>
        `<testcase name="${name}" classname="account" file="detox/maestro/flows/account/${name}.yml" time="1.0">${skipped ? '<skipped/>' : ''}</testcase>`;

    const verdictOf = (testcases) => {
        const xmlPath = path.join(tmpDir, 'maestro-report.xml');
        const skipped = testcases.filter((t) => t.includes('<skipped/>')).length;
        fs.writeFileSync(xmlPath, `<?xml version="1.0"?>
<testsuites>
  <testsuite name="s" tests="${testcases.length}" failures="0" errors="0" skipped="${skipped}" time="1">
    ${testcases.join('\n    ')}
  </testsuite>
</testsuites>`);
        const outputPath = path.join(tmpDir, 'maestro-report.html');
        assert.equal(generateMaestroHtmlReport({xmlPath, artifactsDir: path.join(tmpDir, 'maestro-artifacts'), outputPath, platform: 'Android'}), true);
        const html = fs.readFileSync(outputPath, 'utf8');
        return ['NO FLOWS PASSED', 'ALL PASSED', 'FAILURES'].filter((badge) => html.includes(`>${badge}</span>`));
    };

    it('should not report a run where every flow skipped as passed', () => {
        assert.deepEqual(verdictOf([testcase('report_problem_link_mode', true)]), ['NO FLOWS PASSED']);
    });

    it('should report a run with passes and intentional skips as passed', () => {
        assert.deepEqual(verdictOf([testcase('login', false), testcase('report_problem_link_mode', true)]), ['ALL PASSED']);
    });
});
