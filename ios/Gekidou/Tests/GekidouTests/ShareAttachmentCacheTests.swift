// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import XCTest
@testable import Gekidou

final class ShareAttachmentCacheTests: XCTestCase {
    func testSameNameKeepsBothContentsAndOriginalNames() throws {
        let manager = FileManager.default
        let cache = manager.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try manager.createDirectory(at: cache, withIntermediateDirectories: false)
        defer { try? manager.removeItem(at: cache) }

        let source = cache.appendingPathComponent("My video.mp4")
        try Data([1]).write(to: source)
        let first = try ShareAttachmentCache.stage(source, in: cache)
        try Data([2]).write(to: source)
        let second = try ShareAttachmentCache.stage(source, in: cache)

        XCTAssertEqual(first.lastPathComponent, source.lastPathComponent)
        XCTAssertEqual(second.lastPathComponent, source.lastPathComponent)
        XCTAssertEqual(try Data(contentsOf: first), Data([1]))
        try ShareAttachmentCache.remove(first)
        XCTAssertEqual(try Data(contentsOf: second), Data([2]))
        try ShareAttachmentCache.remove(second)
        XCTAssertEqual(try manager.contentsOfDirectory(atPath: cache.path), [source.lastPathComponent])
    }
}
