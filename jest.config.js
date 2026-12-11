// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

// eslint-disable-next-line no-process-env
process.env.TZ = 'UTC';

module.exports = {
    preset: 'jest-expo',
    verbose: true,
    globals: {
        'ts-jest': {
            tsConfigFile: 'tsconfig.test.json',
        },
    },
    moduleFileExtensions: ['ts', 'tsx', 'js', 'jsx', 'json', 'node'],
    clearMocks: true,

    // Jest's 5s default is shorter than the in-test waits these suites already declare
    // (a 10s waitFor around a WatermelonDB write can never finish inside it), so a loaded
    // CI runner kills the test before its own assertion gets a chance to run.
    testTimeout: 30000,
    setupFilesAfterEnv: ['<rootDir>/test/setup.ts'],
    collectCoverageFrom: ['app/**/*.{js,jsx,ts,tsx}'],
    coverageReporters: ['lcov', 'text-summary', 'json-summary'],
    coverageThreshold: {
        './app/utils/auth_refusals.ts': {
            branches: 90,
            functions: 90,
            lines: 90,
            statements: 90,
        },
    },

    // e2e-triage's suite is node:test, run from detox's test:unit. Jest would load it and report an empty suite.
    testPathIgnorePatterns: ['/node_modules/', '/detox/', '/.github/actions/e2e-test-dispatch/', '/.github/actions/e2e-triage/'],
    coveragePathIgnorePatterns: ['/node_modules/', '/components/', '/screens/', '/routes/'],
    transformIgnorePatterns: [
        'node_modules/(?!' +
        '(@react-native|react-native)|' +
        'expo(?:-[^/]+)?|@expo|expo-modules-core|@react-navigation/[^/]+|uuid|' +
        '@sentry/react-native|' +
        'react-intl|@formatjs/[^/]+|intl-messageformat|@messageformat/[^/]+|' +
        'validator|' +
        'hast-util-from-selector|hastscript|property-information|hast-util-parse-selector|space-separated-tokens|comma-separated-tokens|zwitch|' +
        '@mattermost/calls|@mattermost/rnutils|@mattermost/hardware-keyboard|@mattermost/rnshare|@mattermost/secure-pdf-viewer|@mattermost/compass-icons|' +
        '@rneui/base|' +
        '@shopify/flash-list|' +
        'ratex-react-native)',
    ],
};
