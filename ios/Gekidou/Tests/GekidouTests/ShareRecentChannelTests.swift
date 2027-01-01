// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import XCTest
import SQLite
@testable import Gekidou

private final class PostProtocol: URLProtocol {
    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }

    override func startLoading() {
        let url = request.url!
        if url.host == "offline.example" {
            client?.urlProtocol(self, didFailWithError: URLError(.notConnectedToInternet))
            return
        }
        let status = url.host == "rejected.example" ? 403 : 201
        let response = HTTPURLResponse(url: url, statusCode: status, httpVersion: nil, headerFields: nil)!
        client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: Data(#"{"create_at":1700000000000}"#.utf8))
        client?.urlProtocolDidFinishLoading(self)
    }

    override func stopLoading() {}
}

final class ShareRecentChannelTests: XCTestCase {
    private struct Recent: Codable { let id: String }

    private var db: Connection!

    override func setUpWithError() throws {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let appPath = dir.appendingPathComponent("app.db").path
        let serverPath = dir.appendingPathComponent("server.db").path
        let originalPath = Database.default.DEFAULT_DB_PATH
        let originalSession = Network.default.session
        addTeardownBlock {
            Database.default.DEFAULT_DB_PATH = originalPath
            Network.default.session?.invalidateAndCancel()
            Network.default.session = originalSession
            try FileManager.default.removeItem(at: dir)
        }
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [PostProtocol.self]
        Network.default.session = URLSession(configuration: config)
        Database.default.DEFAULT_DB_PATH = appPath

        let app = try Connection(appPath)
        try app.execute("CREATE TABLE Servers (url TEXT PRIMARY KEY, db_path TEXT)")
        for host in ["share.example", "rejected.example", "offline.example"] {
            try app.run("INSERT INTO Servers VALUES (?, ?)", "https://\(host)", serverPath)
        }
        db = try Connection(serverPath)
        try db.execute("""
            CREATE TABLE System (id TEXT, value TEXT);
            INSERT INTO System VALUES ('currentUserId', '"me"');
            CREATE TABLE Channel (id TEXT PRIMARY KEY, team_id TEXT, delete_at INTEGER);
            CREATE TABLE ChannelMembership (channel_id TEXT, user_id TEXT);
            CREATE TABLE Team (id TEXT, display_name TEXT);
            CREATE TABLE User (id TEXT, delete_at INTEGER);
            CREATE TABLE MyChannel (id TEXT PRIMARY KEY, last_viewed_at INTEGER, mentions_count INTEGER, is_unread INTEGER);
            """)
        for i in 0...20 {
            try db.run("INSERT INTO Channel VALUES (?, 'team', 0)", String(i))
            try db.run("INSERT INTO MyChannel VALUES (?, ?, 3, 1)", String(i), i)
        }
    }

    private func recentIds() -> [String] {
        let channels: [Recent] = Database.default.getChannelsWithTeam("https://share.example")
        return channels.map(\.id)
    }

    private func finishShare(host: String, message: String = "share") {
        let share = ShareExtension()
        let id = UUID().uuidString
        share.createUploadSessionData(id: id, serverUrl: "https://\(host)", channelId: "0", message: message, files: [])
        let finished = expectation(description: "Post completed")
        share.postMessageForSession(withId: id) { finished.fulfill() }
        wait(for: [finished], timeout: 5)
    }

    func testCreatedPostPromotesOnlyTheSharedChannel() throws {
        let before = recentIds()
        XCTAssertEqual(before.count, 20)
        XCTAssertFalse(before.contains("0"))
        finishShare(host: "share.example")
        XCTAssertEqual(recentIds(), ["0"] + before.dropLast())
        XCTAssertEqual(try db.scalar("SELECT last_viewed_at FROM MyChannel WHERE id = '0'") as? Int64, 1700000000000)
        XCTAssertEqual(try db.scalar("SELECT COUNT(*) FROM MyChannel WHERE mentions_count = 3 AND is_unread = 1") as? Int64, 21)
    }

    func testBackgroundUploadDoesNotFinishBeforePostUpdatesRecents() throws {
        let session = try XCTUnwrap(Network.default.session)
        let share = ShareExtension()
        let id = UUID().uuidString
        let file = FileManager.default.temporaryDirectory.appendingPathComponent(id)
        try Data().write(to: file)
        defer { try? FileManager.default.removeItem(at: file) }
        share.createUploadSessionData(id: id, serverUrl: "https://share.example", channelId: "0", message: "", files: [file.absoluteString])
        share.appendCompletedUploadToSession(id: id, fileId: "uploaded-file")

        let finished = expectation(description: "Background session completed")
        share.completionHandler = {
            XCTAssertEqual(self.recentIds().first, "0")
            finished.fulfill()
        }
        session.delegateQueue.isSuspended = true
        share.postMessageIfUploadFinished(forSessionId: id)
        share.urlSessionDidFinishEvents(forBackgroundURLSession: session)
        DispatchQueue.main.async { session.delegateQueue.isSuspended = false }
        wait(for: [finished], timeout: 5)
        XCTAssertFalse(FileManager.default.fileExists(atPath: file.path))
    }

    func testFailedPostsLeaveRecentsUnchanged() throws {
        let before = recentIds()
        for host in ["rejected.example", "offline.example"] {
            finishShare(host: host)
            XCTAssertEqual(recentIds(), before)
            XCTAssertEqual(try db.scalar("SELECT last_viewed_at FROM MyChannel WHERE id = '0'") as? Int64, 0)
        }
    }

    func testLatePostResponsePreservesNewerView() throws {
        try db.run("UPDATE MyChannel SET last_viewed_at = 1800000000000 WHERE id = '0'")
        finishShare(host: "share.example")
        XCTAssertEqual(try db.scalar("SELECT last_viewed_at FROM MyChannel WHERE id = '0'") as? Int64, 1800000000000)
    }

    func testEmptyShareCompletesWithoutPromotingChannel() {
        let before = recentIds()
        finishShare(host: "share.example", message: "")
        XCTAssertEqual(recentIds(), before)
    }
}
