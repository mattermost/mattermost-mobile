// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {fireEvent} from '@testing-library/react-native';
import React from 'react';

import {deleteSavedPost, savePostPreference} from '@actions/remote/preference';
import {Screens} from '@constants';
import {DeviceContext} from '@context/device';
import {navigateToScreen} from '@screens/navigation';
import {renderWithIntl} from '@test/intl-test-helper';

import ThreadOverview from './thread_overview';

import type PostModel from '@typings/database/models/servers/post';

jest.mock('@actions/remote/preference', () => ({deleteSavedPost: jest.fn(), savePostPreference: jest.fn()}));
jest.mock('@screens/navigation', () => ({navigateToScreen: jest.fn()}));

describe('ThreadOverview', () => {
    it.each([true, false])('should keep post actions beside the reply count with verticalBar=%s', (verticalBar) => {
        const {getByTestId} = renderWithIntl(
            <DeviceContext.Provider value={{isTablet: false, isSplit: false, verticalBar}}>
                <ThreadOverview
                    isSaved={true}
                    repliesCount={2}
                    rootPost={{id: 'root'} as PostModel}
                    testID='thread-overview'
                />
            </DeviceContext.Provider>,
        );
        expect(getByTestId('thread-overview.replies_count')).toBeOnTheScreen();
        fireEvent.press(getByTestId('thread-overview.post_options.button'));
        expect(navigateToScreen).toHaveBeenCalledWith(Screens.POST_OPTIONS, {sourceScreen: Screens.THREAD, postId: 'root', showAddReaction: true});
        fireEvent.press(getByTestId('thread-overview.unsave.button'));
        expect(deleteSavedPost).toHaveBeenCalledWith(expect.anything(), 'root');
    });

    it('should save the original post from the inline bookmark', () => {
        const {getByTestId} = renderWithIntl(
            <ThreadOverview
                isSaved={false}
                repliesCount={2}
                rootPost={{id: 'root'} as PostModel}
                testID='thread-overview'
            />,
        );
        fireEvent.press(getByTestId('thread-overview.save.button'));
        expect(savePostPreference).toHaveBeenCalledWith(expect.anything(), 'root');
    });

    it('should match snapshot when post is saved with no replies', () => {
        const props = {
            isSaved: true,
            repliesCount: 0,
            rootId: '',
            rootPost: {} as PostModel,
            testID: 'thread-overview',
        };

        const wrapper = renderWithIntl(<ThreadOverview {...props}/>);
        expect(wrapper.toJSON()).toMatchSnapshot();
    });

    it('should match snapshot when post is saved and has replies', () => {
        const props = {
            isSaved: false,
            repliesCount: 2,
            rootId: '',
            rootPost: {} as PostModel,
            testID: 'thread-overview',
        };

        const wrapper = renderWithIntl(<ThreadOverview {...props}/>);
        expect(wrapper.toJSON()).toMatchSnapshot();
    });
});
