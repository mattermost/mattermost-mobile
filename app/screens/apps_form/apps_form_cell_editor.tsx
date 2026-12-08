// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React from 'react';
import {Modal, Pressable, ScrollView, StyleSheet, Text, View} from 'react-native';
import {KeyboardAvoidingView} from 'react-native-keyboard-controller';
import Animated, {SlideInDown} from 'react-native-reanimated';
import {useSafeAreaInsets} from 'react-native-safe-area-context';

import FormattedText from '@components/formatted_text';
import {useTheme} from '@context/theme';
import {changeOpacity, makeStyleSheetFromTheme} from '@utils/theme';
import {typography} from '@utils/typography';

type Props = {

    // The cell being edited, or undefined when the sheet is closed.
    field?: AppField;

    // Names the field being edited; the field leaves its own label out.
    title: string;

    // Names the record the cell belongs to, so the sheet says which row it edits.
    subtitle: string;
    renderField: (field: AppField) => React.ReactNode;
    onClose: () => void;
};

const SLIDE_DURATION_MS = 250;

const getStyleFromTheme = makeStyleSheetFromTheme((theme: Theme) => ({
    container: {
        flex: 1,
        justifyContent: 'flex-end',
    },
    backdrop: {
        ...StyleSheet.absoluteFillObject,
        backgroundColor: changeOpacity('#000000', 0.5),
    },
    sheet: {
        backgroundColor: theme.centerChannelBg,
        borderTopLeftRadius: 12,
        borderTopRightRadius: 12,
        maxHeight: '85%',
    },
    handle: {
        alignSelf: 'center',
        backgroundColor: changeOpacity(theme.centerChannelColor, 0.24),
        borderRadius: 2,
        height: 4,
        marginTop: 8,
        width: 36,
    },
    header: {
        alignItems: 'center',
        flexDirection: 'row',
        paddingHorizontal: 16,
        paddingVertical: 8,
    },
    titles: {
        flex: 1,
    },
    title: {
        color: theme.centerChannelColor,
        ...typography('Heading', 200),
    },
    subtitle: {
        color: changeOpacity(theme.centerChannelColor, 0.64),
        ...typography('Body', 75),
    },
    done: {
        justifyContent: 'center',
        minHeight: 44,
        paddingLeft: 16,
    },
    donePressed: {
        opacity: 0.72,
    },
    doneText: {
        color: theme.linkColor,
        ...typography('Body', 200, 'SemiBold'),
    },
    scroll: {
        flexGrow: 0,
    },
}));

const DONE_HIT_SLOP = {top: 8, bottom: 8, left: 8, right: 8};

/**
 * Edits one grid cell whose control is too tall for a table row: a radio, a
 * date, a file, a textarea, a nested section. The sheet is only as tall as the
 * control, so the table stays in view behind it, and it writes to the same
 * form values, so closing it shows the new value in the cell. Nothing is
 * submitted from here.
 */
const AppsFormCellEditor = ({field, title, subtitle, renderField, onClose}: Props) => {
    const theme = useTheme();
    const style = getStyleFromTheme(theme);
    const {bottom} = useSafeAreaInsets();

    return (
        <Modal
            visible={Boolean(field)}
            transparent={true}
            animationType='fade'
            statusBarTranslucent={true}
            onRequestClose={onClose}
        >
            <KeyboardAvoidingView
                behavior='padding'
                style={style.container}
            >
                <Pressable
                    onPress={onClose}
                    style={style.backdrop}
                    accessible={false}
                    testID='apps_form_cell_editor.backdrop'
                />
                <Animated.View
                    entering={SlideInDown.duration(SLIDE_DURATION_MS)}
                    style={[style.sheet, {paddingBottom: bottom}]}
                    testID='apps_form_cell_editor'
                >
                    <View style={style.handle}/>
                    <View style={style.header}>
                        <View style={style.titles}>
                            <Text
                                style={style.title}
                                numberOfLines={1}
                            >
                                {title}
                            </Text>
                            {Boolean(subtitle) && (
                                <Text
                                    style={style.subtitle}
                                    numberOfLines={1}
                                >
                                    {subtitle}
                                </Text>
                            )}
                        </View>
                        <Pressable
                            onPress={onClose}
                            accessibilityRole='button'
                            hitSlop={DONE_HIT_SLOP}
                            style={({pressed}) => [style.done, pressed && style.donePressed]}
                            testID='apps_form_cell_editor.done'
                        >
                            <FormattedText
                                id='interactive_dialog.grid.done'
                                defaultMessage='Done'
                                style={style.doneText}
                            />
                        </Pressable>
                    </View>
                    <ScrollView
                        style={style.scroll}
                        keyboardShouldPersistTaps='handled'
                        bounces={false}
                    >
                        {field && renderField(field)}
                    </ScrollView>
                </Animated.View>
            </KeyboardAvoidingView>
        </Modal>
    );
};

export default AppsFormCellEditor;
