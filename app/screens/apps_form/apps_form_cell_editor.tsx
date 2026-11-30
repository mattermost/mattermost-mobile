// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React from 'react';
import {Modal, Platform, Pressable, Text, View} from 'react-native';
import {KeyboardAwareScrollView} from 'react-native-keyboard-controller';
import {SafeAreaView, type Edge} from 'react-native-safe-area-context';

import FormattedText from '@components/formatted_text';
import {useTheme} from '@context/theme';
import {changeOpacity, makeStyleSheetFromTheme} from '@utils/theme';
import {typography} from '@utils/typography';

type Props = {

    // The cell being edited, or undefined when the sheet is closed.
    field?: AppField;

    // Names the record the cell belongs to, so the sheet says which row it edits.
    title: string;
    renderField: (field: AppField) => React.ReactNode;
    onClose: () => void;
};

// An iOS page sheet already sits below the status bar.
const SAFE_EDGES: Edge[] = Platform.select({ios: ['bottom'], default: ['top', 'bottom']});

const getStyleFromTheme = makeStyleSheetFromTheme((theme: Theme) => ({
    container: {
        flex: 1,
        backgroundColor: theme.centerChannelBg,
    },
    header: {
        alignItems: 'center',
        borderBottomColor: changeOpacity(theme.centerChannelColor, 0.12),
        borderBottomWidth: 1,
        flexDirection: 'row',
        minHeight: 52,
        paddingHorizontal: 16,
    },
    title: {
        color: theme.centerChannelColor,
        flex: 1,
        ...typography('Heading', 200),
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
    content: {
        paddingBottom: 24,
    },
}));

const DONE_HIT_SLOP = {top: 8, bottom: 8, left: 8, right: 8};

/**
 * Edits one grid cell whose control is too tall for a table row: a radio, a
 * date, a file, a textarea, a nested section. The sheet slides over the table
 * and writes to the same form values, so closing it shows the new value in the
 * cell. Nothing is submitted from here.
 */
const AppsFormCellEditor = ({field, title, renderField, onClose}: Props) => {
    const theme = useTheme();
    const style = getStyleFromTheme(theme);

    return (
        <Modal
            visible={Boolean(field)}
            animationType='slide'
            presentationStyle='pageSheet'
            onRequestClose={onClose}
        >
            <SafeAreaView
                edges={SAFE_EDGES}
                style={style.container}
                testID='apps_form_cell_editor'
            >
                <View style={style.header}>
                    <Text
                        style={style.title}
                        numberOfLines={1}
                    >
                        {title}
                    </Text>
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
                <KeyboardAwareScrollView
                    bottomOffset={24}
                    contentContainerStyle={style.content}
                    keyboardShouldPersistTaps='handled'
                >
                    {field && renderField(field)}
                </KeyboardAwareScrollView>
            </SafeAreaView>
        </Modal>
    );
};

export default AppsFormCellEditor;
