// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import NativePdfPageRenderer from './NativePdfPageRenderer';

jest.unmock('@mattermost/pdf-page-renderer');
jest.mock('./NativePdfPageRenderer', () => ({
    renderFirstPage: jest.fn(),
}));

const {renderFirstPage} = jest.requireActual('./index');

describe('renderFirstPage', () => {
    it('passes a plain path to the native module unchanged', () => {
        renderFirstPage('/cache/Files/plan.pdf', 300);

        expect(NativePdfPageRenderer.renderFirstPage).toHaveBeenCalledWith('/cache/Files/plan.pdf', 300);
    });

    it('strips the file:// prefix without decoding, so a name with % matches the downloaded file', () => {
        renderFirstPage('file:///cache/Files/growth 50%-abc.pdf', 300);

        expect(NativePdfPageRenderer.renderFirstPage).toHaveBeenCalledWith('/cache/Files/growth 50%-abc.pdf', 300);
    });
});
