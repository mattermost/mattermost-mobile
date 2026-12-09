// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

export type HtmlForm = {
    action: string;
    method: string;
    fields: Record<string, string>;
};

const MAX_CODE_POINT = 0x10FFFF;

const namedEntities: Record<string, string> = {amp: '&', lt: '<', gt: '>', quot: '"', apos: '\''};

/**
 * Decodes the HTML entities that appear in attribute values of the pages these helpers read.
 * @param value - an attribute value taken from HTML source
 * @returns the value with entities replaced
 */
export const decodeHtmlEntities = (value: string): string => {
    return value.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, entity: string) => {
        const lower = entity.toLowerCase();
        if (lower.startsWith('#')) {
            const codePoint = lower.startsWith('#x') ? parseInt(lower.slice(2), 16) : parseInt(lower.slice(1), 10);

            // A numeric entity outside Unicode is left as written; String.fromCodePoint would throw.
            return codePoint <= MAX_CODE_POINT ? String.fromCodePoint(codePoint) : match;
        }
        return namedEntities[lower] ?? match;
    });
};

const parseAttributes = (tag: string): Record<string, string> => {
    const attributes: Record<string, string> = {};
    const pattern = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/g;
    let match = pattern.exec(tag);
    while (match) {
        attributes[(match[1] ?? '').toLowerCase()] = decodeHtmlEntities(match[2] ?? match[3] ?? match[4] ?? '');
        match = pattern.exec(tag);
    }
    return attributes;
};

/**
 * Finds the target of a meta refresh, which is how the server's login complete page sends the browser
 * to the app.
 * @param html - the page source
 * @returns the refresh url, or undefined when the page has no meta refresh
 */
export const findMetaRefreshUrl = (html: string): string | undefined => {
    const tags = html.match(/<meta\b[^>]*>/gi) ?? [];
    for (const tag of tags) {
        const attributes = parseAttributes(tag);
        if (attributes['http-equiv']?.toLowerCase() === 'refresh') {
            const target = (/url\s*=\s*(.+)$/i).exec(attributes.content ?? '')?.[1]?.trim();
            if (target) {
                return target.replace(/^(["'])(.*)\1$/, '$2');
            }
        }
    }
    return undefined;
};

/**
 * Reads a form with its action and every named input, hidden ones included. Checkboxes and radio buttons count only when checked.
 * @param html - the page source
 * @param options - id picks the form with that id; without it the first form is read
 * @returns the form, or undefined when there is none
 */
export const parseForm = (html: string, options: {id?: string} = {}): HtmlForm | undefined => {
    const formPattern = /<form\b([^>]*)>([\s\S]*?)<\/form>/gi;
    let match = formPattern.exec(html);
    while (match) {
        const attributes = parseAttributes(match[1] ?? '');
        if (!options.id || attributes.id === options.id) {
            const fields: Record<string, string> = {};
            for (const input of (match[2] ?? '').match(/<input\b[^>]*>/gi) ?? []) {
                const inputAttributes = parseAttributes(input);
                const unchecked = ['checkbox', 'radio'].includes(inputAttributes.type?.toLowerCase() ?? '') && !(/\schecked\b/i).test(input.replace(/"[^"]*"|'[^']*'/g, ''));
                if (inputAttributes.name && !unchecked) {
                    fields[inputAttributes.name] = inputAttributes.value ?? '';
                }
            }
            return {action: attributes.action ?? '', method: (attributes.method ?? 'get').toLowerCase(), fields};
        }
        match = formPattern.exec(html);
    }
    return undefined;
};
