// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import Foundation

public enum ShareAttachmentCache {
    private static let prefix = "mattermost-share-"

    public static func stage(_ source: URL, in cache: URL) throws -> URL {
        // The uploader uses the last path component as the original filename.
        let directory = cache.appendingPathComponent(prefix + UUID().uuidString, isDirectory: true)
        let destination = directory.appendingPathComponent(source.lastPathComponent)
        let manager = FileManager.default
        try manager.createDirectory(at: directory, withIntermediateDirectories: false)
        do {
            try manager.copyItem(at: source, to: destination)
            return destination
        } catch {
            try? manager.removeItem(at: directory)
            throw error
        }
    }

    public static func remove(_ file: URL) throws {
        try FileManager.default.removeItem(at: file)
        let directory = file.deletingLastPathComponent()
        // Generated PNGs and older uploads live directly in the shared cache.
        if directory.lastPathComponent.hasPrefix(prefix) {
            _ = rmdir(directory.path)
        }
    }
}
