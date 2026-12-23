import CryptoKit
import Foundation
import XCTest
@testable import Gekidou

final class PushNotificationSignatureTests: XCTestCase {
    private let ackId = "k3x9m1q7wpy8bjd5ntuc4rhgoe"
    private let deviceToken = "9f2c6a1be07d4c35a8e1f0b2d94c7a63e5b81d0f2a49c6e7b3d5f81a0c2e4b69"

    private func base64url(_ data: Data) -> String {
        data.base64EncodedString()
            .replacingOccurrences(of: "+", with: "-")
            .replacingOccurrences(of: "/", with: "_")
            .replacingOccurrences(of: "=", with: "")
    }

    private func makeToken(alg: String, deviceId: String? = nil, sign: (Data) throws -> Data) throws -> String {
        let header = base64url(Data("{\"alg\":\"\(alg)\",\"typ\":\"JWT\"}".utf8))
        let claims = base64url(Data("{\"ack_id\":\"\(ackId)\",\"device_id\":\"\(deviceId ?? deviceToken)\"}".utf8))
        let signingInput = "\(header).\(claims)"
        return "\(signingInput).\(base64url(try sign(Data(signingInput.utf8))))"
    }

    private func verify(_ token: String, signingKey: String) -> Bool {
        PushNotification.verifyJwt(signature: token, signingKey: signingKey, ackId: ackId, deviceToken: deviceToken)
    }

    func testAcceptsES256TokenSignedWithP256Key() throws {
        let key = P256.Signing.PrivateKey()
        let token = try makeToken(alg: "ES256") { try key.signature(for: $0).rawRepresentation }
        XCTAssertTrue(verify(token, signingKey: key.publicKey.derRepresentation.base64EncodedString()))
    }

    func testAcceptsES384TokenSignedWithP384Key() throws {
        let key = P384.Signing.PrivateKey()
        let token = try makeToken(alg: "ES384") { try key.signature(for: $0).rawRepresentation }
        XCTAssertTrue(verify(token, signingKey: key.publicKey.derRepresentation.base64EncodedString()))
    }

    func testRejectsTokenLabelledES384WhenStoredKeyIsP256() throws {
        let key = P256.Signing.PrivateKey()
        let token = try makeToken(alg: "ES384") { try key.signature(for: $0).rawRepresentation }
        XCTAssertFalse(verify(token, signingKey: key.publicKey.derRepresentation.base64EncodedString()))
    }

    func testRejectsTokenLabelledES256WhenStoredKeyIsP384() throws {
        let key = P384.Signing.PrivateKey()
        let token = try makeToken(alg: "ES256") { try key.signature(for: $0).rawRepresentation }
        XCTAssertFalse(verify(token, signingKey: key.publicKey.derRepresentation.base64EncodedString()))
    }

    func testRejectsP521Key() throws {
        let key = P521.Signing.PrivateKey()
        let token = try makeToken(alg: "ES512") { try key.signature(for: $0).rawRepresentation }
        XCTAssertFalse(verify(token, signingKey: key.publicKey.derRepresentation.base64EncodedString()))
    }

    func testRejectsTokenWhoseDeviceIdDiffersFromStoredToken() throws {
        let key = P384.Signing.PrivateKey()
        let otherDeviceToken = String(deviceToken.reversed())
        let token = try makeToken(alg: "ES384", deviceId: otherDeviceToken) { try key.signature(for: $0).rawRepresentation }
        XCTAssertFalse(verify(token, signingKey: key.publicKey.derRepresentation.base64EncodedString()))
    }
}
