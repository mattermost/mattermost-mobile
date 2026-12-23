// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React, {useCallback, useMemo} from 'react';
import {useIntl} from 'react-intl';
import {type LayoutChangeEvent, Platform, ScrollView, View} from 'react-native';
import Animated, {Easing, useAnimatedReaction, useAnimatedStyle, useDerivedValue, withTiming} from 'react-native-reanimated';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {scheduleOnRN} from 'react-native-worklets';

import RewritingIndicator from '@agents/components/rewriting_indicator';
import {Screens} from '@constants';
import {useKeyboardState} from '@context/keyboard_state';
import {useServerUrl} from '@context/server';
import {useTheme} from '@context/theme';
import {usePersistentNotificationProps} from '@hooks/persistent_notification_props';
import {InputContainerStateType} from '@keyboard';
import {navigateToScreen} from '@screens/navigation';
import CallbackStore from '@store/callback_store';
import {persistentNotificationsConfirmation} from '@utils/post';
import {changeOpacity, makeStyleSheetFromTheme} from '@utils/theme';

import PostInput from '../post_input';
import QuickActions from '../quick_actions';
import {QUICK_ACTIONS_HEIGHT} from '../quick_actions/quick_actions';
import SendAction from '../send_button';
import Typing from '../typing';
import Uploads from '../uploads';

import Header from './header';

import type {AvailableScreens} from '@typings/screens/navigation';

export type Props = {
    testID?: string;
    channelId: string;
    channelType?: ChannelType;
    channelName?: string;
    rootId?: string;
    currentUserId: string;
    canShowPostPriority?: boolean;
    location?: AvailableScreens;

    // Post Props
    postPriority: PostPriority;
    postBoRConfig?: PostBoRConfig;
    updatePostPriority: (postPriority: PostPriority) => void;
    updatePostBoRStatus: (config: PostBoRConfig) => void;
    persistentNotificationInterval: number;
    persistentNotificationMaxRecipients: number;

    // Cursor Position Handler
    updateCursorPosition: React.Dispatch<React.SetStateAction<number>>;
    cursorPosition: number;

    // Send Handler
    sendMessage: (schedulingInfo?: SchedulingInfo) => Promise<void | {data?: boolean; error?: unknown}>;
    canSend: boolean;
    maxMessageLength: number;

    // Draft Handler
    files: FileInfo[];
    value: string;
    uploadFileError: React.ReactNode;
    updateValue: React.Dispatch<React.SetStateAction<string>>;
    addFiles: (files: FileInfo[]) => void;
    updatePostInputTop: (top: number) => void;
    isFocused?: boolean;
    setIsFocused: (isFocused: boolean) => void;
    scheduledPostsEnabled: boolean;
}

const getStyleSheet = makeStyleSheetFromTheme((theme) => {
    return {
        actionsContainer: {
            display: 'flex',
            flexDirection: 'row',
            justifyContent: 'space-between',
            alignItems: 'center',
            paddingBottom: Platform.select({
                ios: 1,
                android: 2,
            }),
        },
        inputContainer: {
            flex: 1,
            flexDirection: 'column',
        },
        inputContentContainer: {
            alignItems: 'stretch',
            paddingTop: Platform.select({
                ios: 7,
                android: 0,
            }),
        },
        inputWrapper: {
            alignItems: 'flex-end',
            flexDirection: 'row',
            justifyContent: 'center',
            paddingBottom: 2,
            backgroundColor: theme.centerChannelBg,
            borderWidth: 1,
            borderBottomWidth: 0,
            borderColor: changeOpacity(theme.centerChannelColor, 0.20),
            borderTopLeftRadius: 12,
            borderTopRightRadius: 12,
        },
        compactWrapper: {
            backgroundColor: theme.centerChannelBg,
            paddingHorizontal: 10,
            paddingVertical: 6,
            flexDirection: 'row',
        },
        compactField: {
            borderRadius: 23,
            borderWidth: 1,
            borderColor: changeOpacity(theme.centerChannelColor, 0.18),
            backgroundColor: changeOpacity(theme.centerChannelColor, 0.04),
        },
        compactActions: {
            position: 'absolute',
            bottom: 0,
            left: 0,
            right: 0,
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
        },
        attachmentOnly: {
            flexGrow: 0,
            width: QUICK_ACTIONS_HEIGHT,
        },
        tools: {
            flex: 1,
        },
        postPriorityLabel: {
            marginLeft: 12,
            marginTop: Platform.select({
                ios: 3,
                android: 10,
            }),
        },
    };
});

function DraftInput({
    testID,
    channelId,
    channelType,
    channelName,
    currentUserId,
    canShowPostPriority,
    files,
    maxMessageLength,
    rootId = '',
    value,
    uploadFileError,
    sendMessage,
    canSend,
    updateValue,
    addFiles,
    updateCursorPosition,
    cursorPosition,
    updatePostInputTop,
    postPriority,
    updatePostPriority,
    updatePostBoRStatus,
    persistentNotificationInterval,
    persistentNotificationMaxRecipients,
    isFocused = false,
    setIsFocused,
    scheduledPostsEnabled,
    postBoRConfig,
    location,
}: Props) {
    const intl = useIntl();
    const serverUrl = useServerUrl();
    const theme = useTheme();
    const [layoutHeight, setLayoutHeight] = React.useState(0);
    const {bottom, left, right} = useSafeAreaInsets();
    const {inputRef, stateContext, blurAndDismissKeyboard, showInputAccessoryView} = useKeyboardState();

    const compact = Platform.OS === 'ios' && (location === Screens.CHANNEL || location === Screens.THREAD);
    const collapsed = compact && !isFocused && !showInputAccessoryView && !files.length && !uploadFileError;

    // keep the corners anchored while making room below the text for the toolbar.
    const {currentState} = stateContext;
    const expansion = useDerivedValue(() => {
        const opening = compact && currentState.value === InputContainerStateType.KEYBOARD_OPENING;
        return withTiming(collapsed && !opening ? 0 : 1, {
            duration: 260,
            easing: Easing.bezier(0.2, 0, 0.2, 1),
        });
    });
    const inputStyle = useAnimatedStyle(() => {
        const progress = expansion.value;

        // clear the attachment button before sliding the text toward the edge.
        return {
            marginHorizontal: 2 + (38 * Math.min(1, (1 - progress) * 1.6)),
            minHeight: QUICK_ACTIONS_HEIGHT - (9 * progress),
            paddingTop: 6 - progress,
            paddingBottom: 6 * (1 - progress),
        };
    });
    const toolbarSpace = useAnimatedStyle(() => ({
        height: QUICK_ACTIONS_HEIGHT * expansion.value,
    }));

    const focus = useCallback(() => {
        inputRef.current?.focus();

        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // the screen already insets the controls. extend only the composer surface to the edges.
    const surfaceInsets = useMemo(() => ({
        marginLeft: -left,
        marginRight: -right,
        paddingLeft: left,
        paddingRight: right,
    }), [left, right]);

    const handleLayout = useCallback((e: LayoutChangeEvent) => {
        const {height} = e.nativeEvent.layout;

        // Android tracks the input top from the keyboard animation instead, see below.
        if (Platform.OS === 'ios') {
            updatePostInputTop(height + bottom);
        } else {
            setLayoutHeight(height);
        }
    }, [bottom, updatePostInputTop]);

    // Render
    const postInputTestID = `${testID}.post.input`;
    const quickActionsTestID = `${testID}.quick_actions`;
    const sendActionTestID = `${testID}.send_action`;
    const style = getStyleSheet(theme);

    const {persistentNotificationsEnabled, noMentionsError, mentionsList} = usePersistentNotificationProps({
        value,
        channelType,
        postPriority,
    });

    const handleSendMessage = useCallback(async (schedulingInfoParam?: SchedulingInfo) => {
        const schedulingInfo = (schedulingInfoParam && 'scheduled_at' in schedulingInfoParam) ? schedulingInfoParam : undefined;

        if (persistentNotificationsEnabled) {
            const sendMessageWithScheduledPost = () => sendMessage(schedulingInfo);
            await persistentNotificationsConfirmation(serverUrl, value, mentionsList, intl, sendMessageWithScheduledPost, persistentNotificationMaxRecipients, persistentNotificationInterval, currentUserId, channelName, channelType);
            return Promise.resolve();
        }
        return sendMessage(schedulingInfo);
    }, [persistentNotificationsEnabled, serverUrl, value, mentionsList, intl, sendMessage, persistentNotificationMaxRecipients, persistentNotificationInterval, currentUserId, channelName, channelType]);

    const handleShowScheduledPostOptions = useCallback(async () => {
        if (!scheduledPostsEnabled) {
            return;
        }

        await blurAndDismissKeyboard();
        CallbackStore.setCallback<((schedulingInfo: SchedulingInfo) => Promise<void | {data?: boolean; error?: unknown}>)>(handleSendMessage);
        navigateToScreen(Screens.SCHEDULED_POST_OPTIONS, {hasFiles: files.length > 0});
    }, [blurAndDismissKeyboard, files.length, handleSendMessage, scheduledPostsEnabled]);

    const sendActionDisabled = !canSend || noMentionsError;
    useAnimatedReaction(
        () => stateContext.postInputTranslateY.value,
        (translateY) => {
            if (Platform.OS === 'android') {
                scheduleOnRN(updatePostInputTop, layoutHeight + translateY + (2 * bottom));
            }
        },
        [layoutHeight, updatePostInputTop, bottom, stateContext.postInputTranslateY],
    );

    const sendButton = (
        <SendAction
            compact={compact}
            testID={sendActionTestID}
            disabled={sendActionDisabled}
            sendMessage={handleSendMessage}
            showScheduledPostOptions={handleShowScheduledPostOptions}
            scheduledPostEnabled={scheduledPostsEnabled}
        />
    );

    const quickActions = (
        <QuickActions
            compact={compact}
            attachmentOnly={collapsed}
            expansion={compact ? expansion : undefined}
            testID={quickActionsTestID}
            channelId={channelId}
            fileCount={files.length}
            addFiles={addFiles}
            updateValue={updateValue}
            value={value}
            postPriority={postPriority}
            updatePostPriority={updatePostPriority}
            canShowPostPriority={canShowPostPriority}
            postBoRConfig={postBoRConfig}
            updatePostBoRStatus={updatePostBoRStatus}
            focus={focus}
            location={location}
        />
    );

    return (
        <>
            <RewritingIndicator/>
            <Typing
                channelId={channelId}
                rootId={rootId}
            />
            <View
                onLayout={handleLayout}
                style={compact ? style.compactWrapper : [style.inputWrapper, surfaceInsets]}
                testID={testID}
            >
                <ScrollView
                    style={style.inputContainer}
                    contentContainerStyle={compact ? undefined : style.inputContentContainer}
                    keyboardShouldPersistTaps={'always'}
                    scrollEnabled={false}
                    showsVerticalScrollIndicator={false}
                    showsHorizontalScrollIndicator={false}
                    pinchGestureEnabled={false}
                    overScrollMode={'never'}
                    disableScrollViewPanResponder={true}
                >
                    <Header
                        noMentionsError={noMentionsError}
                        postPriority={postPriority}
                        postBoRConfig={postBoRConfig}
                    />
                    <View
                        style={compact ? style.compactField : undefined}
                        testID={compact ? `${testID}.composer` : undefined}
                    >
                        <Animated.View style={compact && inputStyle}>
                            <PostInput
                                testID={postInputTestID}
                                channelId={channelId}
                                maxMessageLength={maxMessageLength}
                                rootId={rootId}
                                cursorPosition={cursorPosition}
                                updateCursorPosition={updateCursorPosition}
                                updateValue={updateValue}
                                value={value}
                                addFiles={addFiles}
                                sendMessage={handleSendMessage}
                                setIsFocused={setIsFocused}
                            />
                        </Animated.View>
                        <Uploads
                            currentUserId={currentUserId}
                            files={files}
                            uploadFileError={uploadFileError}
                            channelId={channelId}
                            rootId={rootId}
                        />
                        {compact && <Animated.View style={toolbarSpace}/>}
                        <View
                            pointerEvents='box-none'
                            style={compact ? style.compactActions : style.actionsContainer}
                        >
                            {compact ? (
                                <ScrollView
                                    horizontal={true}
                                    keyboardShouldPersistTaps='always'
                                    scrollEnabled={!collapsed}
                                    style={collapsed ? style.attachmentOnly : style.tools}
                                    showsHorizontalScrollIndicator={false}
                                >
                                    {quickActions}
                                </ScrollView>
                            ) : quickActions}
                            {sendButton}
                        </View>
                    </View>
                </ScrollView>
            </View>
        </>
    );
}

export default DraftInput;
