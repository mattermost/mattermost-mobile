// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {applyBlockTranslationLimits, ATTACHMENT_TRANSLATION_LIMITS, BLOCK_TRANSLATION_LIMITS} from './limits';

const NOTICE = 'Part of this message is too long to display.';
const NOTICE_BLOCK: MmBlock = {type: 'text', text: NOTICE, is_subtle: true};
const MAX_TEXT = BLOCK_TRANSLATION_LIMITS.maxMarkdownText;

function countBlocks(blocks: MmBlock[]): number {
    let count = 0;
    const walk = (list: MmBlock[]) => {
        for (const block of list) {
            count++;
            switch (block.type) {
                case 'container':
                    walk(block.content);
                    break;
                case 'column':
                    walk(block.items);
                    break;
                case 'column_set':
                    for (const col of block.columns) {
                        count++;
                        walk(col.items);
                    }
                    break;
                case 'collapsible':
                    walk(block.header);
                    walk(block.content);
                    break;
                default:
                    break;
            }
        }
    };
    walk(blocks);
    return count;
}

function countMarkdownText(blocks: MmBlock[]): number {
    let total = 0;
    const walk = (list: MmBlock[]) => {
        for (const block of list) {
            if (block.type === 'text' || block.type === 'button') {
                total += block.text.length;
            }
            switch (block.type) {
                case 'container':
                    walk(block.content);
                    break;
                case 'column':
                    walk(block.items);
                    break;
                case 'column_set':
                    walk(block.columns);
                    break;
                case 'collapsible':
                    walk(block.header);
                    walk(block.content);
                    break;
                default:
                    break;
            }
        }
    };
    walk(blocks);
    return total;
}

function withoutNotice(blocks: MmBlock[]): MmBlock[] {
    expect(blocks[blocks.length - 1]).toEqual(NOTICE_BLOCK);
    expect(blocks.filter((block) => block.type === 'text' && block.text === NOTICE)).toHaveLength(1);
    return blocks.slice(0, -1);
}

describe('applyBlockTranslationLimits', () => {
    it('should truncate deeply nested mm_blocks and add the notice', () => {
        let inner: MmBlock = {type: 'text', text: 'leaf'};
        for (let i = 0; i < BLOCK_TRANSLATION_LIMITS.maxDepth + 5; i++) {
            inner = {type: 'container', content: [inner]};
        }
        expect(applyBlockTranslationLimits([inner], NOTICE)).toEqual([NOTICE_BLOCK]);
    });

    it('should truncate total mm_blocks count and add the notice', () => {
        const blocks = Array.from({length: BLOCK_TRANSLATION_LIMITS.maxTotalBlocks + 10}, (_, i) => ({
            type: 'text' as const,
            text: `line ${i}`,
        }));
        const limited = withoutNotice(applyBlockTranslationLimits(blocks, NOTICE));
        expect(limited).toHaveLength(BLOCK_TRANSLATION_LIMITS.maxTotalBlocks);
        expect(countBlocks(limited)).toBe(BLOCK_TRANSLATION_LIMITS.maxTotalBlocks);
    });

    it('should return blocks unchanged without a notice when they fit exactly', () => {
        const blocks: MmBlock[] = [
            {type: 'text', text: 'a'.repeat(MAX_TEXT)},
            {
                type: 'static_select',
                action_id: 'pick',
                placeholder: 'Choose an option',
                options: [{text: 'One', value: '1'}],
            },
        ];
        const limited = applyBlockTranslationLimits(blocks, NOTICE);

        expect(limited).toEqual(blocks);
        expect(countMarkdownText(limited)).toBe(MAX_TEXT);
    });

    it('should cut text at the last line break, end it with an ellipsis and add one notice', () => {
        const lines = Array.from({length: 400}, (_, i) => `line ${i}: `.padEnd(50, 'x'));
        const text = [...lines, 'END-MARKER'].join('\n');
        const limited = withoutNotice(applyBlockTranslationLimits([
            {type: 'container', content: [{type: 'text', text}]},
            {type: 'container', content: [{type: 'text', text: 'SECOND-ATTACHMENT'}]},
        ], NOTICE));

        expect(limited).toHaveLength(1);
        const cut = (limited[0] as MmContainerBlock).content[0] as MmTextBlock;
        expect(cut.text.endsWith('x…')).toBe(true);
        expect(cut.text).not.toContain('END-MARKER');
        expect(text.startsWith(cut.text.slice(0, -1) + '\n')).toBe(true);
        expect(cut.text.length).toBeLessThanOrEqual(MAX_TEXT);
    });

    it('should cut a single line with no line break at the limit', () => {
        const text = 'x'.repeat(MAX_TEXT + 500);
        const limited = withoutNotice(applyBlockTranslationLimits([{type: 'text', text}], NOTICE));

        expect(limited).toEqual([{type: 'text', text: 'x'.repeat(MAX_TEXT - 1) + '…'}]);
        expect(countMarkdownText(limited)).toBe(MAX_TEXT);
    });

    it('should drop every text block after the cut point', () => {
        const first = 'a'.repeat(MAX_TEXT - 100);
        const limited = withoutNotice(applyBlockTranslationLimits([
            {type: 'text', text: first},
            {type: 'text', text: 'b'.repeat(200)},
            {type: 'text', text: 'short'},
        ], NOTICE));

        expect(limited).toEqual([
            {type: 'text', text: first},
            {type: 'text', text: 'b'.repeat(99) + '…'},
        ]);
    });

    it('should drop text blocks once the budget is exhausted exactly', () => {
        const limited = withoutNotice(applyBlockTranslationLimits([
            {type: 'text', text: 'a'.repeat(MAX_TEXT)},
            {type: 'text', text: 'more'},
        ], NOTICE));

        expect(limited).toEqual([{type: 'text', text: 'a'.repeat(MAX_TEXT)}]);
    });

    it('should count button label text toward maxMarkdownText', () => {
        const label = 'Go'.repeat(8100);
        const limited = withoutNotice(applyBlockTranslationLimits([
            {type: 'button', text: label, action_id: 'go'},
            {type: 'text', text: 'overflow'},
        ], NOTICE));

        expect(limited).toEqual([{type: 'button', text: label.slice(0, MAX_TEXT - 1) + '…', action_id: 'go'}]);
    });

    it('should apply the limits it is given', () => {
        const text = 'x'.repeat(MAX_TEXT * 2);
        expect(applyBlockTranslationLimits([{type: 'text', text}], NOTICE, ATTACHMENT_TRANSLATION_LIMITS)).toEqual([{type: 'text', text}]);
    });
});
