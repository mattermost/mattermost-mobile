// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import PdfPageRenderer, {type RenderedPage} from './NativePdfPageRenderer';

export type {RenderedPage};

// Renders the first page of a local PDF, `width` layout units wide. Strips only `file://`, as
// downloadFile does, so both name the same file.
export function renderFirstPage(path: string, width: number) {
    return PdfPageRenderer.renderFirstPage(path.replace('file://', ''), width);
}
