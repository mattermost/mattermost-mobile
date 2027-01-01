// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {Platform} from 'react-native';
import {useKeyboardHandler, useReanimatedFocusedInput} from 'react-native-keyboard-controller';
import {Easing, useSharedValue, withTiming} from 'react-native-reanimated';

import {StateMachineEventType, InputContainerStateType} from '@keyboard';

import type {KeyboardStateContextReturn} from '@hooks/use_keyboard_state_context';

const isAndroid = Platform.OS === 'android';

export function useKeyboardEvents(context: KeyboardStateContextReturn, inputTag: number | null) {
    const isRotating = useSharedValue(false);
    const wasRotating = useSharedValue(false);

    // Destructure to avoid passing context object into worklets
    const {processEvent, isDraggingKeyboard, isReconcilerPaused, currentState, isEnabled, keyboardEventHeight, postInputTranslateY, scrollOffset} = context;
    const {input} = useReanimatedFocusedInput();

    // Handle keyboard events from react-native-keyboard-controller
    useKeyboardHandler({
        onStart: (e) => {
            'worklet';

            if (!isEnabled.value) {
                return;
            }

            isDraggingKeyboard.value = false;
            isReconcilerPaused.value = false;
            const focusedInputTag = isAndroid ? input.value?.target : e.target;

            // During KEYBOARD_TO_EMOJI, the keyboard dismiss fires onStart with height=0.
            // Suppress both USER_FOCUS_INPUT and KEYBOARD_EVENT_START to avoid reverting the
            // transition back to KEYBOARD_OPEN before KEYBOARD_EVENT_END completes it.
            if (currentState.value === InputContainerStateType.KEYBOARD_TO_EMOJI && e.height === 0 && e.progress === 0) {
                return;
            }

            if (inputTag != null && focusedInputTag != null && focusedInputTag === inputTag) {
                processEvent({
                    type: StateMachineEventType.USER_FOCUS_INPUT,
                    rawHeight: e.height,
                    progress: e.progress,
                });
            }

            if (currentState.value === InputContainerStateType.KEYBOARD_OPEN && e.height === 0 && e.progress === 0 && focusedInputTag === inputTag) {
                isRotating.value = true;
                return;
            }

            processEvent({
                type: StateMachineEventType.KEYBOARD_EVENT_START,
                rawHeight: e.height,
                progress: e.progress,
            });

            // ios can deliver only the start and end frames. the first real move
            // replaces these timings with the exact keyboard position.
            const opening = currentState.value === InputContainerStateType.KEYBOARD_OPENING;
            const awaitingFocus = currentState.value === InputContainerStateType.IDLE && (inputTag == null || inputTag === focusedInputTag);
            if (!isAndroid && e.duration > 0 && e.height > 75 && (opening || awaitingFocus)) {
                const config = {duration: e.duration, easing: Easing.bezier(0.23, 0.72, 0.32, 1)};
                postInputTranslateY.value = withTiming(keyboardEventHeight.value, config);
                scrollOffset.value = withTiming(keyboardEventHeight.value, config);
            }
        },
        onInteractive: (e) => {
            'worklet';

            isDraggingKeyboard.value = true;
            isReconcilerPaused.value = true;

            processEvent({
                type: StateMachineEventType.KEYBOARD_EVENT_MOVE,
                rawHeight: e.height,
                progress: e.progress,
            });
        },
        onMove: (e) => {
            'worklet';

            if (!isEnabled.value) {
                return;
            }

            // If progress is 1, the keyboard animation is complete
            // Synthesize an END event instead of MOVE
            if (!isAndroid && e.progress === 1) {
                processEvent({
                    type: StateMachineEventType.KEYBOARD_EVENT_END,
                    rawHeight: e.height,
                    progress: e.progress,
                });
            } else {
                processEvent({
                    type: StateMachineEventType.KEYBOARD_EVENT_MOVE,
                    rawHeight: e.height,
                    progress: e.progress,
                });
            }
        },
        onEnd: (e) => {
            'worklet';

            if (!isEnabled.value) {
                return;
            }

            if (isRotating.value && e.height === 0 && e.target === inputTag) {
                wasRotating.value = true;
                isRotating.value = false;
                return;
            }
            isRotating.value = false;

            processEvent({
                type: StateMachineEventType.KEYBOARD_EVENT_END,
                rawHeight: e.height,
                progress: e.progress,
                isRotating: wasRotating.value && e.target === inputTag,
            });

            if (wasRotating.value) {
                wasRotating.value = false;
            }
        },
    });
}
