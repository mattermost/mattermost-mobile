// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {type TurboModule, TurboModuleRegistry} from 'react-native';

import type {Double, Int32} from 'react-native/Libraries/Types/CodegenTypes';

// A PNG of the page, saved next to the PDF. width and height are in layout units (dp/points).
export type RenderedPage = Readonly<{
    uri: string;
    width: Double;
    height: Double;
    pageCount: Int32;
}>;

export interface Spec extends TurboModule {

    // Rejects with code PASSWORD_REQUIRED for a password-protected PDF, or RENDER_FAILED.
    renderFirstPage(path: string, width: Double): Promise<RenderedPage>;
}

export default TurboModuleRegistry.getEnforcing<Spec>('PdfPageRenderer');
