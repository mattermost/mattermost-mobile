// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {Sso} from '@constants';
import {alertInvalidDeepLink, parseAndHandleDeepLink} from '@utils/deep_link';

import {redirectSystemPath} from './+native-intent';

jest.mock('@utils/deep_link');

describe('redirectSystemPath', () => {
    describe('initial', () => {
        it('should route a cold start deep link to the root without parsing it', async () => {
            expect(await redirectSystemPath({path: 'mattermost://192.168.2.104:8065/team/channels/town-square', initial: true})).toBe('/');
            expect(parseAndHandleDeepLink).not.toHaveBeenCalled();
        });

        it('should return null for an SSO callback so the launch logic does not read it as a server', async () => {
            expect(await redirectSystemPath({path: `${Sso.REDIRECT_URL_SCHEME}callback`, initial: true})).toBeNull();
        });

        it('should route an attacker controlled path to the root', async () => {
            expect(await redirectSystemPath({path: 'mattermost:///(modals)/pdf_viewer?filePath=/x', initial: true})).toBe('/');
        });
    });

    beforeEach(() => {
        jest.clearAllMocks();
        (parseAndHandleDeepLink as jest.Mock).mockResolvedValue({error: false});
    });

    it('should return null without parsing a url that has no host', async () => {
        expect(await redirectSystemPath({path: 'mattermost:///(modals)/pdf_viewer?filePath=/x', initial: false})).toBeNull();
        expect(parseAndHandleDeepLink).not.toHaveBeenCalled();
    });

    it('should return null without parsing an SSO callback', async () => {
        expect(await redirectSystemPath({path: `${Sso.REDIRECT_URL_SCHEME}callback`, initial: false})).toBeNull();
        expect(parseAndHandleDeepLink).not.toHaveBeenCalled();
    });

    it('should return null and not alert when the deep link is handled', async () => {
        const path = 'https://community.mattermost.com/team/channels/town-square';

        expect(await redirectSystemPath({path, initial: false})).toBeNull();
        expect(parseAndHandleDeepLink).toHaveBeenCalledWith(path, undefined, undefined, true);
        expect(alertInvalidDeepLink).not.toHaveBeenCalled();
    });

    it('should return null and alert when the deep link handling errors', async () => {
        (parseAndHandleDeepLink as jest.Mock).mockResolvedValue({error: true});

        expect(await redirectSystemPath({path: 'mattermost://pdf_viewer?filePath=/x', initial: false})).toBeNull();
        expect(alertInvalidDeepLink).toHaveBeenCalledTimes(1);
    });
});
