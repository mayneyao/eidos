import XCTest
import UIKit
import Network
import Security
import CryptoKit
@testable import EidosIOS

/// Minimal loopback pinned-TLS HTTP/1.1 mock server for permanent peer sync tests.
final class LoopbackPeerTLSServer {
    struct Request {
        let method: String
        let path: String
        let headers: [String: String]
        let body: Data
    }

    struct Response {
        let status: Int
        let contentType: String
        let body: Data
        let headers: [String: String]

        init(status: Int, contentType: String, body: Data, headers: [String: String] = [:]) {
            self.status = status
            self.contentType = contentType
            self.body = body
            self.headers = headers
        }

        static func json(_ status: Int, _ object: [String: Any], headers: [String: String] = [:]) -> Response {
            let data = (try? JSONSerialization.data(withJSONObject: object)) ?? Data("{}".utf8)
            return Response(status: status, contentType: "application/json", body: data, headers: headers)
        }

        static func text(_ status: Int, _ string: String, headers: [String: String] = [:]) -> Response {
            Response(status: status, contentType: "text/plain", body: Data(string.utf8), headers: headers)
        }

        static func binary(_ status: Int, _ data: Data, headers: [String: String] = [:]) -> Response {
            Response(status: status, contentType: "application/octet-stream", body: data, headers: headers)
        }
    }

    // Self-signed test-only PKCS#12 fixture (CN=127.0.0.1, password "test", valid 20 years).
    private static let p12Base64 =
        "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"

    private let queue = DispatchQueue(label: "space.eidos.ios.test.tls-server")
    private let lock = NSLock()
    private let listener: NWListener
    private var connections: [NWConnection] = []
    private let handler: (Request) -> Response
    private var recorded: [Request] = []
    private(set) var port: UInt16 = 0
    let fingerprint: String
    var url: String { "https://127.0.0.1:\(port)" }

    var requests: [Request] {
        lock.lock()
        defer { lock.unlock() }
        return recorded
    }

    init(handler: @escaping (Request) -> Response) throws {
        self.handler = handler
        guard let p12Data = Data(base64Encoded: Self.p12Base64) else {
            throw LocalError.message("Invalid test PKCS#12 data")
        }
        var items: CFArray?
        let status = SecPKCS12Import(p12Data as CFData, [kSecImportExportPassphrase as String: "test"] as CFDictionary, &items)
        guard status == errSecSuccess,
              let entries = items as? [[String: Any]],
              let first = entries.first,
              let rawIdentity = first[kSecImportItemIdentity as String] else {
            throw LocalError.message("Failed to import test TLS identity (\(status))")
        }
        let identity = rawIdentity as! SecIdentity
        var certRef: SecCertificate?
        guard SecIdentityCopyCertificate(identity, &certRef) == errSecSuccess, let certificate = certRef else {
            throw LocalError.message("Failed to copy test certificate")
        }
        self.fingerprint = SHA256.hash(data: SecCertificateCopyData(certificate) as Data)
            .map { String(format: "%02x", $0) }.joined()

        let tls = NWProtocolTLS.Options()
        sec_protocol_options_set_min_tls_protocol_version(tls.securityProtocolOptions, .TLSv12)
        guard let secIdentity = sec_identity_create(identity) else {
            throw LocalError.message("Failed to create sec_identity")
        }
        sec_protocol_options_set_local_identity(tls.securityProtocolOptions, secIdentity)

        let tcp = NWProtocolTCP.Options()
        tcp.noDelay = true
        let params = NWParameters(tls: tls, tcp: tcp)
        params.requiredLocalEndpoint = .hostPort(host: "127.0.0.1", port: .any)
        self.listener = try NWListener(using: params)

        let ready = DispatchSemaphore(value: 0)
        var startError: Error?
        var boundPort: UInt16 = 0
        listener.stateUpdateHandler = { [weak self] state in
            switch state {
            case .ready:
                boundPort = self?.listener.port?.rawValue ?? 0
                ready.signal()
            case .failed(let error):
                startError = error
                ready.signal()
            default:
                break
            }
        }
        listener.newConnectionHandler = { [weak self] conn in
            self?.handleConnection(conn)
        }
        listener.start(queue: queue)
        guard ready.wait(timeout: .now() + 5) == .success, boundPort != 0 else {
            listener.cancel()
            throw startError ?? LocalError.message("Test TLS server failed to start")
        }
        self.port = boundPort
    }

    private func handleConnection(_ connection: NWConnection) {
        lock.lock()
        connections.append(connection)
        lock.unlock()
        connection.start(queue: queue)
        readRequest(connection, buffer: Data())
    }

    private func readRequest(_ connection: NWConnection, buffer: Data) {
        connection.receive(minimumIncompleteLength: 1, maximumLength: 65536) { [weak self] data, _, isComplete, error in
            guard let self else { connection.cancel(); return }
            if error != nil { connection.cancel(); return }
            var current = buffer
            if let data { current.append(data) }
            let separator = Data("\r\n\r\n".utf8)
            guard let range = current.range(of: separator) else {
                if isComplete { connection.cancel() }
                else { self.readRequest(connection, buffer: current) }
                return
            }
            let headerData = current.subdata(in: 0..<range.lowerBound)
            let bodyStart = range.upperBound
            let headerText = String(decoding: headerData, as: UTF8.self)
            let lines = headerText.components(separatedBy: "\r\n")
            guard let requestLine = lines.first else { connection.cancel(); return }
            let parts = requestLine.split(separator: " ", omittingEmptySubsequences: true)
            guard parts.count >= 2 else { connection.cancel(); return }
            let method = String(parts[0])
            let path = String(parts[1])
            var headers: [String: String] = [:]
            for line in lines.dropFirst() {
                if let colon = line.firstIndex(of: ":") {
                    let key = line[..<colon].trimmingCharacters(in: .whitespaces).lowercased()
                    let val = line[line.index(after: colon)...].trimmingCharacters(in: .whitespaces)
                    headers[key] = val
                }
            }
            let contentLength = Int(headers["content-length"] ?? "0") ?? 0
            let availableBody = current.count - bodyStart
            if availableBody < contentLength && !isComplete {
                self.readRequest(connection, buffer: current)
                return
            }
            let body = current.subdata(in: bodyStart..<min(current.count, bodyStart + contentLength))
            let req = Request(method: method, path: path, headers: headers, body: body)
            self.lock.lock()
            self.recorded.append(req)
            self.lock.unlock()
            let resp = self.handler(req)
            let statusText: String
            switch resp.status {
            case 200: statusText = "OK"
            case 401: statusText = "Unauthorized"
            case 404: statusText = "Not Found"
            case 409: statusText = "Conflict"
            case 413: statusText = "Payload Too Large"
            default: statusText = "Error"
            }
            var headerString = "HTTP/1.1 \(resp.status) \(statusText)\r\nContent-Type: \(resp.contentType)\r\nContent-Length: \(resp.body.count)\r\n"
            for (k, v) in resp.headers {
                headerString += "\(k): \(v)\r\n"
            }
            headerString += "Connection: close\r\n\r\n"
            var raw = Data(headerString.utf8)
            raw.append(resp.body)
            connection.send(content: raw, isComplete: true, completion: .contentProcessed { _ in
                connection.cancel()
            })
        }
    }

    func stop() {
        listener.cancel()
        lock.lock()
        let active = connections
        connections.removeAll()
        lock.unlock()
        active.forEach { $0.cancel() }
    }

    deinit { stop() }
}

final class PeerInvitationTests: XCTestCase {
    private func code(_ url: String, urls: Any? = nil, direct: Bool? = nil) throws -> String {
        var value: [String: Any] = ["version": 1, "url": url, "fingerprint": String(repeating: "a", count: 64), "ticket": String(repeating: "b", count: 43), "space": "test", "name": "Test"]
        if let direct { value["openSpace"] = direct }
        if let urls { value["urls"] = urls }
        return "eidos-peer:" + (try JSONSerialization.data(withJSONObject: value)).base64EncodedString()
    }

    func testSpaceCodeRequiresAnExactAuthorizedMatch() throws {
        let url = "https://192.168.0.1:12345"
        let direct = try PeerInvitation.parse(code(url, direct: true))
        let target = PeerProfile(url: url, fingerprint: direct.fingerprint, token: "test", name: "Mac", space: "test")
        let unrelated = PeerProfile(url: url, fingerprint: direct.fingerprint, token: "test", name: "Mac", space: "other")
        XCTAssertEqual(try direct.target(in: [unrelated, target])?.space, "test")
        XCTAssertThrowsError(try direct.target(in: [unrelated]))
        XCTAssertThrowsError(try direct.target(in: [target, target]))
        XCTAssertNil(try PeerInvitation.parse(code(url)).target(in: [target]))
    }

    func testUnsupportedPrimaryDoesNotDiscardValidCandidates() throws {
        let parsed = try PeerInvitation.parse(code("https://224.0.0.1:12345", urls: ["https://50.0.1.20:12345"]))
        XCTAssertEqual(try PeerTunnel.endpoint(parsed.candidates[1]).0, "50.0.1.20")
        XCTAssertEqual(parsed.candidates.count, 2)
    }

    func testLegacyAndMalformedCandidates() throws {
        XCTAssertEqual(try PeerInvitation.parse(code("https://192.168.0.1:12345")).candidates.count, 1)
        for urls: Any in ["invalid", Array(repeating: "https://192.168.0.1:12345", count: 9), ["https://192.168.0.1:12345/path"], ["http://192.168.0.1:12345"]] {
            XCTAssertThrowsError(try PeerInvitation.parse(code("https://192.168.0.1:12345", urls: urls)))
        }
        for host in ["0.0.0.0", "224.0.0.1", "240.0.0.1", "255.255.255.255", "localhost", "192.168.001.1", "192.168.1.1.2", "192..168.1.1"] {
            XCTAssertThrowsError(try PeerTunnel.endpoint("https://\(host):12345"), host)
        }
    }

    func testCancellingInvitationDiscoveryStopsPromptly() throws {
        let invitation = try PeerInvitation.parse(code("https://198.18.0.1:12345"))
        let identity = UUID().uuidString
        let entered = expectation(description: "resolving")
        let finished = expectation(description: "cancelled")
        SyncHTTP.begin(identity)
        defer { SyncHTTP.end(identity) }
        DispatchQueue.global().async {
            entered.fulfill()
            defer { finished.fulfill() }
            do { _ = try invitation.resolvedURL(cancellation: identity); XCTFail("Expected cancellation") }
            catch { XCTAssertEqual((error as NSError).code, NSURLErrorCancelled) }
        }
        wait(for: [entered], timeout: 1)
        SyncHTTP.cancel(identity)
        wait(for: [finished], timeout: 1)
    }

    func testDesktopPairingCandidatesAndDiscovery() async throws {
        #if targetEnvironment(simulator)
        let fixture = URL(fileURLWithPath: "/tmp/eidos-ios348-fixture.json")
        guard FileManager.default.fileExists(atPath: fixture.path) else { throw XCTSkip("Requires opt-in Desktop fixture") }
        let values = try XCTUnwrap(try JSONSerialization.jsonObject(with: Data(contentsOf: fixture)) as? [String: String])
        let original = try PeerInvitation.parse(XCTUnwrap(values["invitation"]))
        let qr = try XCTUnwrap(values["qr"]?.split(separator: ",").last)
        let image = try XCTUnwrap(UIImage(data: XCTUnwrap(Data(base64Encoded: String(qr))))?.cgImage)
        XCTAssertEqual(try PeerQRCode.invitation(in: image), values["invitation"])
        try await withCheckedThrowingContinuation { (done: CheckedContinuation<Void, Error>) in
            DispatchQueue.global().async {
                do {
                    if original.openSpace == true {
                        let address = try original.resolvedURL()
                        let tunnel = try PeerTunnel(url: address, fingerprint: original.fingerprint)
                        defer { tunnel.close() }
                        let response = try tunnel.call("/pair", token: original.ticket, body: ["name": "iOS Simulator"], timeout: 5)
                        let profile = PeerProfile(url: address, fingerprint: original.fingerprint, token: try XCTUnwrap(response["token"] as? String), name: original.name, space: original.space)
                        let available = try PeerSync.availableSpaces(profile, saveEndpoint: false)
                        let target = try XCTUnwrap(original.target(in: available))
                        let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
                        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
                        let space = try LocalSpace(root: root)
                        defer {
                            _ = try? Runtime.call(root, "graft:close")
                            _ = try? Runtime.call(root, "close")
                            try? DeviceSecrets.remove(PeerSync.key(space))
                            try? PeerSync.forgetDevice(original.fingerprint)
                            try? FileManager.default.removeItem(at: root)
                            try? FileManager.default.removeItem(at: space.privateRoot)
                        }
                        try PeerSync.sync(space, profile: target) { _ in }
                        XCTAssertEqual(try String(contentsOf: root.appendingPathComponent("note.md"), encoding: .utf8), "Opened directly")
                        done.resume()
                        return
                    }
                    for host in [nil, "198.18.0.1", "10.255.255.254"] as [String?] {
                        let url = host.map { "https://\($0):\(URLComponents(string: original.url)!.port!)" } ?? original.url
                        let invitation = PeerInvitation(version: 1, url: url, fingerprint: original.fingerprint, ticket: original.ticket, space: original.space, name: original.name, urls: [original.url])
                        let address = try invitation.resolvedURL()
                        XCTAssertEqual(address, original.url)
                        print("IOS348 verified \(address), primary \(url)")
                        if host != "10.255.255.254" { continue }
                        let tunnel = try PeerTunnel(url: address, fingerprint: original.fingerprint)
                        defer { tunnel.close() }
                        let name = "iOS348-" + UUID().uuidString
                        var token: String?
                        for _ in 0..<10 {
                            let result = try tunnel.call("/pair", token: invitation.ticket, body: ["name": name], timeout: 3)
                            if let accepted = result["token"] as? String { token = accepted; break }
                            Thread.sleep(forTimeInterval: 0.1)
                        }
                        _ = try tunnel.call("/spaces", token: XCTUnwrap(token), timeout: 3)
                        print("IOS348 paired via \(address), primary \(url)")
                    }
                    let legacy = PeerInvitation(version: 1, url: "https://198.18.0.1:12345", fingerprint: original.fingerprint, ticket: original.ticket, space: original.space, name: original.name)
                    let discovered = try legacy.resolvedURL()
                    XCTAssertTrue(original.candidates.contains(discovered))
                    print("IOS348 legacy Bonjour verified: \(discovered)")
                    let wrongPin = PeerInvitation(version: 1, url: original.url, fingerprint: String(repeating: "0", count: 64), ticket: original.ticket, space: original.space, name: original.name)
                    XCTAssertThrowsError(try wrongPin.resolvedURL())
                    let identity = UUID().uuidString
                    SyncHTTP.begin(identity); SyncHTTP.cancel(identity)
                    defer { SyncHTTP.end(identity) }
                    XCTAssertThrowsError(try original.resolvedURL(cancellation: identity))
                    done.resume()
                } catch { done.resume(throwing: error) }
            }
        }
        #else
        throw XCTSkip("Simulator fixture only")
        #endif
    }

    // MARK: - S1/S2 Matrix #1-#6, #11, #12 Unit Tests

    func testStrictJSONBoolRejectsNumbersAndStrings() throws {
        let json = try XCTUnwrap(
            JSONSerialization.jsonObject(with: Data(#"{"t":true,"f":false,"one":1,"zero":0,"str":"true","nilVal":null}"#.utf8)) as? [String: Any]
        )
        XCTAssertEqual(strictJSONBool(json["t"]), true)
        XCTAssertEqual(strictJSONBool(json["f"]), false)
        XCTAssertNil(strictJSONBool(json["one"]))
        XCTAssertNil(strictJSONBool(json["zero"]))
        XCTAssertNil(strictJSONBool(json["str"]))
        XCTAssertNil(strictJSONBool(json["nilVal"]))
        XCTAssertNil(strictJSONBool(nil))
    }

    func testPeerSeedDecisionCoversAllBranchesAndLazyProbe() throws {
        let validHead = String(repeating: "a", count: 64)
        var probeCalls = 0
        func probeReturning(_ value: String?) -> () -> String? {
            return {
                probeCalls += 1
                return value
            }
        }

        // seeded == true -> proceed without probing
        XCTAssertEqual(
            peerSeedDecision(seeded: true, alreadySeededFlag: false, seedReason: "seeded", readRemoteIncomingHead: probeReturning(nil)),
            .proceed
        )
        XCTAssertEqual(probeCalls, 0)

        // Matrix #2: alreadySeeded flag or reason == "already_seeded" -> proceed without probing
        XCTAssertEqual(
            peerSeedDecision(seeded: false, alreadySeededFlag: true, seedReason: nil, readRemoteIncomingHead: probeReturning(nil)),
            .proceed
        )
        XCTAssertEqual(
            peerSeedDecision(seeded: false, alreadySeededFlag: false, seedReason: "already_seeded", readRemoteIncomingHead: probeReturning(nil)),
            .proceed
        )
        XCTAssertEqual(probeCalls, 0)

        // Matrix #1 & #5: explicit refusal reasons -> refused without probing
        XCTAssertEqual(
            peerSeedDecision(seeded: false, alreadySeededFlag: false, seedReason: "not_reviewed", readRemoteIncomingHead: probeReturning(validHead)),
            .refused("not_reviewed")
        )
        XCTAssertEqual(
            peerSeedDecision(seeded: false, alreadySeededFlag: false, seedReason: "base_not_exported", readRemoteIncomingHead: probeReturning(validHead)),
            .refused("base_not_exported")
        )
        XCTAssertEqual(probeCalls, 0)

        // Matrix #6: missing seeded -> refused without probing; already_seeded collapses to nil
        XCTAssertEqual(
            peerSeedDecision(seeded: nil, alreadySeededFlag: true, seedReason: "already_seeded", readRemoteIncomingHead: probeReturning(validHead)),
            .refused(nil)
        )
        XCTAssertEqual(
            peerSeedDecision(seeded: nil, alreadySeededFlag: false, seedReason: "not_reviewed", readRemoteIncomingHead: probeReturning(validHead)),
            .refused("not_reviewed")
        )
        XCTAssertEqual(
            peerSeedDecision(seeded: nil, alreadySeededFlag: false, seedReason: "   ", readRemoteIncomingHead: probeReturning(validHead)),
            .refused(nil)
        )
        XCTAssertEqual(probeCalls, 0)

        // Matrix #3: bare false (Lite 0.45) + existing incoming ref -> probes once, proceeds
        XCTAssertEqual(
            peerSeedDecision(seeded: false, alreadySeededFlag: false, seedReason: nil, readRemoteIncomingHead: probeReturning(validHead)),
            .proceed
        )
        XCTAssertEqual(probeCalls, 1)

        // Matrix #4: bare false (Lite 0.45) + blank reason + missing incoming ref -> probes once, refuses
        XCTAssertEqual(
            peerSeedDecision(seeded: false, alreadySeededFlag: false, seedReason: "  ", readRemoteIncomingHead: probeReturning(nil)),
            .refused(nil)
        )
        XCTAssertEqual(probeCalls, 2)
    }

    func testParsePeerIncomingMainRefValidation() throws {
        let valid = "0123456789abcdef" + String(repeating: "a", count: 48)
        XCTAssertEqual(try parsePeerIncomingMainRef(status: 200, body: valid), valid)
        XCTAssertEqual(try parsePeerIncomingMainRef(status: 200, body: valid + "\n"), valid)
        XCTAssertEqual(try parsePeerIncomingMainRef(status: 200, body: valid + "\r\n"), valid)

        // Reject double newline, uppercase, short, oversize (never truncate)
        XCTAssertNil(try parsePeerIncomingMainRef(status: 200, body: valid + "\n\n"))
        XCTAssertNil(try parsePeerIncomingMainRef(status: 200, body: valid.uppercased()))
        XCTAssertNil(try parsePeerIncomingMainRef(status: 200, body: String(valid.dropLast())))
        XCTAssertNil(try parsePeerIncomingMainRef(status: 200, body: valid + "\r\nX"))
        XCTAssertNil(try parsePeerIncomingMainRef(status: 404, body: ""))

        XCTAssertThrowsError(try parsePeerIncomingMainRef(status: 401, body: "")) { error in
            XCTAssertTrue(isPeerUnauthorizedError(error))
        }
        XCTAssertThrowsError(try parsePeerIncomingMainRef(status: 500, body: "")) { error in
            XCTAssertTrue(error.localizedDescription.contains("500"))
        }
    }

    func testPeerSeedRejectedMessagesAndErrorClassification() {
        // All 4 seed refusal messages are distinct and non-empty
        let already = peerSeedRejectedMessage("already_seeded")
        let notReviewed = peerSeedRejectedMessage("not_reviewed")
        let notExported = peerSeedRejectedMessage("base_not_exported")
        let generic = peerSeedRejectedMessage(nil)
        XCTAssertEqual(Set([already, notReviewed, notExported, generic]).count, 4)

        // Matrix #11: 413 / payload too large includes formatted sentBytes
        XCTAssertEqual(formatPeerMiB(512 * 1024), "512 KiB")
        XCTAssertEqual(formatPeerMiB(300 * 1024 * 1024), "300 MiB")
        let tooLarge = classifyPeerError(LocalError.message("413 Request too large"), sentBytes: 260 * 1024 * 1024)
        XCTAssertTrue(tooLarge.localizedDescription.contains("260 MiB"))
        XCTAssertTrue(tooLarge.localizedDescription.contains("256 MiB"))

        // Matrix #12: expired / revoked / space closed are clearly distinguished
        let expired = classifyPeerError(LocalError.message("Pairing code expired")).localizedDescription
        let closed = classifyPeerError(LocalError.message("Space is closed")).localizedDescription
        let revoked = classifyPeerError(LocalError.message("Device is not authorized")).localizedDescription
        XCTAssertEqual(Set([expired, closed, revoked]).count, 3)
        XCTAssertTrue(isPeerSpaceClosedError(LocalError.message(closed)))
        XCTAssertTrue(isPeerUnauthorizedError(LocalError.message(revoked)))

        // Unknown error passes through unchanged
        let unknown = classifyPeerError(LocalError.message("custom-xyz"))
        XCTAssertEqual(unknown.localizedDescription, "custom-xyz")

        // PeerAvailability revoked vs offline vs online
        XCTAssertNotEqual(PeerAvailability.revoked.label(), PeerAvailability.offline.label())
        XCTAssertFalse(PeerAvailability.revoked.canSync("space-1"))
        XCTAssertTrue(PeerAvailability.online(["space-1"]).canSync("space-1"))
    }

    // MARK: - S2 Loopback TLS Integration Tests (Matrix #1-#5, #12)

    private func makeDirtyLocalSpace() throws -> (space: LocalSpace, head: String, cleanup: () -> Void) {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent("eidos-peer-test-" + UUID().uuidString)
        let space = try LocalSpace(root: root)
        let note = root.appendingPathComponent("note.md")
        try Data("base".utf8).write(to: note)
        _ = try Runtime.call(root, "graft:checkpoint")
        let status = try XCTUnwrap(try Runtime.call(root, "graft:status") as? [String: Any])
        let head = try XCTUnwrap((status["status"] as? [String: Any])?["current_head"] as? String)
        let remoteRefDir = root.appendingPathComponent(".graft/refs/remotes/eidos-peer", isDirectory: true)
        try FileManager.default.createDirectory(at: remoteRefDir, withIntermediateDirectories: true)
        try Data((head + "\n").utf8).write(to: remoteRefDir.appendingPathComponent("main"))
        try Data("local edit".utf8).write(to: note)
        let cleanup = {
            _ = try? Runtime.call(root, "graft:close")
            _ = try? Runtime.call(root, "close")
            try? DeviceSecrets.remove(PeerSync.key(space))
            PeerSpaceSyncStatusStore.clear(for: root)
            try? FileManager.default.removeItem(at: root)
            try? FileManager.default.removeItem(at: space.privateRoot)
        }
        return (space, head, cleanup)
    }

    func testTunnelReadIncomingMainRefOverPinnedTLS() throws {
        let validHead = String(repeating: "b", count: 64)
        var mode = "valid-lf"
        let server = try LoopbackPeerTLSServer { req in
            if req.path == "/peer/incoming/raw/refs/heads/main" {
                switch mode {
                case "valid-lf": return .text(200, validHead + "\n")
                case "valid-crlf": return .text(200, validHead + "\r\n")
                case "oversize": return .text(200, validHead + "\r\nEXTRA")
                case "not-found": return .text(404, "missing")
                case "unauthorized": return .text(401, "unauthorized")
                default: return .text(500, "boom")
                }
            }
            return .text(404, "not found")
        }
        defer { server.stop() }

        let tunnel = try PeerTunnel(url: server.url, fingerprint: server.fingerprint)
        defer { tunnel.close() }

        mode = "valid-lf"
        XCTAssertEqual(try tunnel.readIncomingMainRef(token: "tok-123"), validHead)
        let firstReq = try XCTUnwrap(server.requests.last)
        XCTAssertEqual(firstReq.method, "GET")
        XCTAssertEqual(firstReq.headers["authorization"], "Bearer tok-123")
        XCTAssertEqual(firstReq.headers["graft-protocol"], "1")

        mode = "valid-crlf"
        XCTAssertEqual(try tunnel.readIncomingMainRef(token: "tok-123"), validHead)

        mode = "oversize"
        XCTAssertNil(try tunnel.readIncomingMainRef(token: "tok-123"))

        mode = "not-found"
        XCTAssertNil(try tunnel.readIncomingMainRef(token: "tok-123"))

        mode = "unauthorized"
        XCTAssertThrowsError(try tunnel.readIncomingMainRef(token: "tok-123")) { error in
            XCTAssertTrue(isPeerUnauthorizedError(error))
        }
    }

    func testSyncRefusesNotReviewedWithoutPublishing() throws {
        // Matrix #1 & #5: not_reviewed stops before peerPublish with detailed message
        let fixture = try makeDirtyLocalSpace()
        defer { fixture.cleanup() }
        var serverURL = ""
        let server = try LoopbackPeerTLSServer { req in
            switch req.path {
            case "/spaces":
                return .json(200, ["spaces": [["id": "s1", "name": "Test", "url": serverURL]]])
            case "/incoming/seed":
                return .json(200, ["seeded": false, "reason": "not_reviewed"])
            default:
                return .json(500, ["error": "unexpected path \(req.path)"])
            }
        }
        defer { server.stop() }
        serverURL = server.url
        let profile = PeerProfile(url: server.url, fingerprint: server.fingerprint, token: "tok", name: "MockMac", space: "s1")
        PeerEndpointCache.invalidate(server.fingerprint)
        defer { try? PeerSync.forgetDevice(server.fingerprint) }

        XCTAssertThrowsError(try PeerSync.sync(fixture.space, profile: profile, progress: { _ in })) { error in
            XCTAssertEqual(error.localizedDescription, peerSeedRejectedMessage("not_reviewed"))
        }
        let paths = server.requests.map(\.path)
        XCTAssertTrue(paths.contains("/incoming/seed"))
        XCTAssertFalse(paths.contains { $0.hasPrefix("/peer/incoming") })
        XCTAssertFalse(paths.contains("/sync"))
        XCTAssertEqual(try String(contentsOf: fixture.space.root.appendingPathComponent("note.md")), "local edit")
    }

    func testSyncAlreadySeededSkipsRawRefProbe() throws {
        // Matrix #2: already_seeded proceeds directly to publish without GET /peer/incoming/raw/refs/heads/main before publish
        let fixture = try makeDirtyLocalSpace()
        defer { fixture.cleanup() }
        var serverURL = ""
        let server = try LoopbackPeerTLSServer { req in
            switch req.path {
            case "/spaces":
                return .json(200, ["spaces": [["id": "s1", "name": "Test", "url": serverURL]]])
            case "/incoming/seed":
                return .json(200, ["seeded": false, "alreadySeeded": true, "reason": "already_seeded"])
            default:
                // Stop publish cleanly once we observe Graft attempting to talk to /peer/incoming
                return .json(409, ["error": "Space is closed"])
            }
        }
        defer { server.stop() }
        serverURL = server.url
        let profile = PeerProfile(url: server.url, fingerprint: server.fingerprint, token: "tok", name: "MockMac", space: "s1")
        PeerEndpointCache.invalidate(server.fingerprint)
        defer { try? PeerSync.forgetDevice(server.fingerprint) }

        var rawRefGetsBeforePublish = -1
        var enteredPublish = false
        XCTAssertThrowsError(try PeerSync.sync(fixture.space, profile: profile, progress: { stage in
            if stage == "发送本机版本" {
                enteredPublish = true
                rawRefGetsBeforePublish = server.requests.filter { $0.method == "GET" && $0.path == "/peer/incoming/raw/refs/heads/main" }.count
            }
        }))
        XCTAssertTrue(enteredPublish)
        XCTAssertEqual(rawRefGetsBeforePublish, 0)
        XCTAssertTrue(server.requests.contains { $0.path.hasPrefix("/peer/incoming") })
    }

    func testSyncSimulatedLite045BareFalseProbeHit() throws {
        // Matrix #3: bare {seeded:false} + 200 valid incoming ref -> probes once before publish, then proceeds to publish
        let hitFixture = try makeDirtyLocalSpace()
        defer { hitFixture.cleanup() }
        var hitURL = ""
        let hitServer = try LoopbackPeerTLSServer { req in
            switch req.path {
            case "/spaces":
                return .json(200, ["spaces": [["id": "s1", "name": "Test", "url": hitURL]]])
            case "/incoming/seed":
                return .json(200, ["seeded": false])
            case "/peer/incoming/raw/refs/heads/main":
                return .text(200, hitFixture.head + "\n")
            default:
                return .json(409, ["error": "Space is closed"])
            }
        }
        defer { hitServer.stop() }
        hitURL = hitServer.url
        let hitProfile = PeerProfile(url: hitServer.url, fingerprint: hitServer.fingerprint, token: "tok", name: "Lite045", space: "s1")
        PeerEndpointCache.invalidate(hitServer.fingerprint)
        defer { try? PeerSync.forgetDevice(hitServer.fingerprint) }

        var probesBeforePublish: [LoopbackPeerTLSServer.Request] = []
        var enteredPublish = false
        XCTAssertThrowsError(try PeerSync.sync(hitFixture.space, profile: hitProfile, progress: { stage in
            if stage == "发送本机版本" {
                enteredPublish = true
                probesBeforePublish = hitServer.requests.filter { $0.method == "GET" && $0.path == "/peer/incoming/raw/refs/heads/main" }
            }
        }))
        XCTAssertTrue(enteredPublish)
        XCTAssertEqual(probesBeforePublish.count, 1)
        XCTAssertEqual(probesBeforePublish.first?.headers["graft-protocol"], "1")
        XCTAssertEqual(probesBeforePublish.first?.headers["authorization"], "Bearer tok")
    }

    func testSyncSimulatedLite045BareFalseProbeMissRefusesWithoutPublishing() throws {
        // Matrix #4: bare {seeded:false} + 404 incoming ref -> probes once, refuses without publishing
        let missFixture = try makeDirtyLocalSpace()
        defer { missFixture.cleanup() }
        var missURL = ""
        let missServer = try LoopbackPeerTLSServer { req in
            switch req.path {
            case "/spaces":
                return .json(200, ["spaces": [["id": "s1", "name": "Test", "url": missURL]]])
            case "/incoming/seed":
                return .json(200, ["seeded": false])
            case "/peer/incoming/raw/refs/heads/main":
                return .text(404, "not found")
            default:
                return .json(500, ["error": "unexpected \(req.path)"])
            }
        }
        defer { missServer.stop() }
        missURL = missServer.url
        let missProfile = PeerProfile(url: missServer.url, fingerprint: missServer.fingerprint, token: "tok", name: "Lite045", space: "s1")
        PeerEndpointCache.invalidate(missServer.fingerprint)
        defer { try? PeerSync.forgetDevice(missServer.fingerprint) }

        var enteredPublish = false
        XCTAssertThrowsError(try PeerSync.sync(missFixture.space, profile: missProfile, progress: { stage in
            if stage == "发送本机版本" { enteredPublish = true }
        })) { error in
            XCTAssertEqual(error.localizedDescription, peerSeedRejectedMessage(nil))
        }
        XCTAssertFalse(enteredPublish)
        let missProbes = missServer.requests.filter { $0.method == "GET" && $0.path == "/peer/incoming/raw/refs/heads/main" }
        XCTAssertEqual(missProbes.count, 1)
        let publishRequests = missServer.requests.filter { $0.path.hasPrefix("/peer/incoming") && !($0.method == "GET" && $0.path == "/peer/incoming/raw/refs/heads/main") }
        XCTAssertEqual(publishRequests.count, 0)
    }

    func testReconnectDistinguishesRevokedAndSpaceClosedFromOffline() throws {
        // Matrix #12: 401 revoked and Space closed must not collapse into generic offline error
        var mode = "revoked"
        var serverURL = ""
        let server = try LoopbackPeerTLSServer { req in
            guard req.path == "/spaces" else { return .text(404, "not found") }
            if mode == "revoked" {
                return .json(401, ["error": "Device is not authorized"])
            }
            return .json(200, ["spaces": [["id": "other-space", "name": "Other", "url": serverURL]]])
        }
        defer { server.stop() }
        serverURL = server.url
        let profile = PeerProfile(url: server.url, fingerprint: server.fingerprint, token: "revoked-tok", name: "MockMac", space: "target-space")
        PeerEndpointCache.invalidate(server.fingerprint)

        mode = "revoked"
        XCTAssertThrowsError(try PeerSync.reconnect(profile, requireSpace: true, useCache: false)) { error in
            XCTAssertTrue(isPeerUnauthorizedError(error), "Expected revoked error, got: \(error.localizedDescription)")
        }

        mode = "closed"
        PeerEndpointCache.invalidate(server.fingerprint)
        XCTAssertThrowsError(try PeerSync.reconnect(profile, requireSpace: true, useCache: false)) { error in
            XCTAssertTrue(isPeerSpaceClosedError(error), "Expected space closed error, got: \(error.localizedDescription)")
        }
    }

    // MARK: - S4 & S5 Integration Tests (Matrix #9, #10, #11)

    func testS4InterruptedInitialDownloadRecoversSafelyWithoutPublishingAndTracksBytes() throws {
        // Matrix #10: interrupted initial download stays hidden, preserves existing local Spaces,
        // never publishes partial staging on retry (allowPublish: false), and succeeds on Attempt 2.
        let tempRoot = FileManager.default.temporaryDirectory.appendingPathComponent("eidos-s4-dl-" + UUID().uuidString)
        let remoteRoot = tempRoot.appendingPathComponent("RemoteSpace")
        let docs = tempRoot.appendingPathComponent("Documents")
        let support = tempRoot.appendingPathComponent("Support")
        defer {
            _ = try? Runtime.call(remoteRoot, "graft:close")
            _ = try? Runtime.call(remoteRoot, "close")
            try? FileManager.default.removeItem(at: tempRoot)
        }

        // Seed remote Space with multiple files + binary payload
        let remoteSpace = try LocalSpace(root: remoteRoot)
        let assetsDir = remoteSpace.root.appendingPathComponent("assets", isDirectory: true)
        try FileManager.default.createDirectory(at: assetsDir, withIntermediateDirectories: true)
        try Data("hello from desktop".utf8).write(to: remoteSpace.root.appendingPathComponent("note.md"))
        let blobData = Data((0..<(128 * 1024)).map { UInt8($0 & 0xFF) })
        try blobData.write(to: assetsDir.appendingPathComponent("blob.bin"))
        _ = try Runtime.call(remoteSpace.root, "graft:checkpoint")
        let remoteStatus = try XCTUnwrap(try Runtime.call(remoteSpace.root, "graft:status") as? [String: Any])
        let remoteHead = try XCTUnwrap((remoteStatus["status"] as? [String: Any])?["current_head"] as? String)

        // Prepare isolated SpaceCatalog with an existing local Space that must stay untouched
        let catalog = try SpaceCatalog(documents: docs, support: support)
        let existingLocal = catalog.selected
        let keepFile = catalog.root(existingLocal).appendingPathComponent("keep.md")
        try FileManager.default.createDirectory(at: keepFile.deletingLastPathComponent(), withIntermediateDirectories: true)
        try Data("existing local content".utf8).write(to: keepFile)

        // In-memory Graft raw object store populated by publishing remoteSpace once
        var objectStore: [String: Data] = [:]
        var serverURL = ""
        var failAfterRawGets: Int? = nil
        var rawGetsServed = 0
        let storeLock = NSLock()
        let server = try LoopbackPeerTLSServer { req in
            switch req.path {
            case "/spaces":
                return .json(200, ["spaces": [["id": "dl-space", "name": "Desktop Project", "url": serverURL]]])
            case "/sync":
                return .json(200, ["protocol": 2, "state": "ready", "head": remoteHead])
            default:
                let listPrefix = "/peer/space/list"
                if req.path == listPrefix || req.path.hasPrefix(listPrefix + "?") {
                    let comps = URLComponents(string: "http://127.0.0.1" + req.path)
                    let prefix = comps?.queryItems?.first(where: { $0.name == "prefix" })?.value ?? ""
                    storeLock.lock()
                    let paths = objectStore.keys.filter { $0.hasPrefix(prefix) }.sorted()
                    storeLock.unlock()
                    return .json(200, ["paths": paths], headers: ["Graft-Protocol": "1"])
                }
                let rawIfNotExistsPrefix = "/peer/space/raw-if-not-exists/"
                if req.path.hasPrefix(rawIfNotExistsPrefix) && (req.method == "PUT" || req.method == "POST") {
                    let key = String(req.path.dropFirst(rawIfNotExistsPrefix.count))
                    storeLock.lock()
                    defer { storeLock.unlock() }
                    if objectStore[key] != nil {
                        return .json(412, ["code": "precondition_failed", "error": "Object already exists"], headers: ["Graft-Protocol": "1"])
                    }
                    objectStore[key] = req.body
                    return .text(200, "", headers: ["Graft-Protocol": "1"])
                }
                let casPrefix = "/peer/space/cas/"
                if req.path.hasPrefix(casPrefix) && (req.method == "PUT" || req.method == "POST") {
                    let key = String(req.path.dropFirst(casPrefix.count))
                    storeLock.lock()
                    objectStore[key] = req.body
                    storeLock.unlock()
                    return .text(200, "", headers: ["Graft-Protocol": "1"])
                }
                let rawPrefix = "/peer/space/raw/"
                if req.path.hasPrefix(rawPrefix) {
                    let key = String(req.path.dropFirst(rawPrefix.count))
                    storeLock.lock()
                    defer { storeLock.unlock() }
                    if req.method == "PUT" {
                        objectStore[key] = req.body
                        return .text(200, "", headers: ["Graft-Protocol": "1"])
                    }
                    if req.method == "HEAD" {
                        if let data = objectStore[key] {
                            return .text(200, "", headers: ["Graft-Protocol": "1", "Content-Length": "\(data.count)"])
                        }
                        return .text(404, "", headers: ["Graft-Protocol": "1"])
                    }
                    if req.method == "GET" {
                        if let limit = failAfterRawGets {
                            rawGetsServed += 1
                            if rawGetsServed > limit {
                                return .text(500, "simulated mid-download interruption", headers: ["Graft-Protocol": "1"])
                            }
                        }
                        if let data = objectStore[key] {
                            return .binary(200, data, headers: ["Graft-Protocol": "1"])
                        }
                        return .text(404, "not found", headers: ["Graft-Protocol": "1"])
                    }
                }
                return .text(404, "not found", headers: ["Graft-Protocol": "1"])
            }
        }
        defer { server.stop() }
        serverURL = server.url

        // Publish remoteSpace into the mock server's /peer/space object store via real Graft
        let seedTunnel = try PeerTunnel(url: server.url, fingerprint: server.fingerprint)
        _ = try Runtime.call(remoteSpace.root, "graft:peerPublish", ["url": seedTunnel.remoteURL, "token": "tok-dl"])
        seedTunnel.close()

        let profile = PeerProfile(url: server.url, fingerprint: server.fingerprint, token: "tok-dl", name: "Studio Mac", space: "dl-space", spaceName: "Desktop Project")
        PeerEndpointCache.invalidate(server.fingerprint)
        defer { try? PeerSync.forgetDevice(server.fingerprint, catalog: catalog) }

        // Attempt 1: interrupt mid-fetch after serving first 2 raw GETs (ref + initial metadata)
        storeLock.lock()
        failAfterRawGets = 2
        rawGetsServed = 0
        storeLock.unlock()

        var attempt1Metrics = PeerTransferMetrics()
        XCTAssertThrowsError(try PeerSync.download(profile, catalog: catalog, metrics: { attempt1Metrics = $0 }, progress: { _ in }))
        XCTAssertGreaterThan(attempt1Metrics.receivedBytes, 0, "Attempt 1 should have received partial bytes before interruption")
        XCTAssertEqual(catalog.spaces, [existingLocal], "Interrupted download must not enter catalog.spaces")
        XCTAssertEqual(catalog.pendingPeerDownloads(fingerprint: server.fingerprint).count, 1)
        XCTAssertEqual(try String(contentsOf: keepFile), "existing local content")

        // Attempt 2: restore server and retry into the same pending staging directory
        storeLock.lock()
        failAfterRawGets = nil
        storeLock.unlock()
        var attempt2Metrics = PeerTransferMetrics()
        let completed = try PeerSync.download(profile, catalog: catalog, metrics: { attempt2Metrics = $0 }, progress: { _ in })
        print("IOS_S4_RETRY_BYTES attempt1_received=\(attempt1Metrics.receivedBytes) attempt2_received=\(attempt2Metrics.receivedBytes)")

        XCTAssertGreaterThan(attempt2Metrics.receivedBytes, 0)
        XCTAssertTrue(catalog.spaces.contains(completed))
        XCTAssertTrue(catalog.pendingPeerDownloads(fingerprint: server.fingerprint).isEmpty)
        XCTAssertEqual(try String(contentsOf: keepFile), "existing local content")
        XCTAssertEqual(try String(contentsOf: catalog.root(completed).appendingPathComponent("note.md")), "hello from desktop")
        XCTAssertEqual(try Data(contentsOf: catalog.root(completed).appendingPathComponent("assets/blob.bin")), blobData)

        // Verify allowPublish: false prevented any seed or incoming publish requests across both attempts
        let publishPaths = server.requests.map(\.path).filter { $0 == "/incoming/seed" || $0.hasPrefix("/peer/incoming") }
        XCTAssertTrue(publishPaths.isEmpty, "Initial download/retry must never publish staging state: \(publishPaths)")

        // Verify forgetDevice cleans up orphaned pending download directory
        let orphanedProfile = PeerProfile(url: server.url, fingerprint: server.fingerprint, token: "tok-dl", name: "Studio Mac", space: "orphan-space", spaceName: "Orphan")
        let pendingOrphan = try catalog.preparePeer(orphanedProfile)
        let orphanDir = catalog.root(pendingOrphan)
        XCTAssertTrue(FileManager.default.fileExists(atPath: orphanDir.path))
        try PeerSync.forgetDevice(server.fingerprint, catalog: catalog)
        XCTAssertTrue(catalog.pendingPeerDownloads(fingerprint: server.fingerprint).isEmpty)
        XCTAssertFalse(FileManager.default.fileExists(atPath: orphanDir.path))
    }

    func testS4PayloadTooLarge413FormatsSentBytesPreservesFilesAndRecordsAttention() throws {
        // Matrix #11: 0-byte case omits "0 KiB"; >0-byte case includes formatted MiB;
        // loopback 413 during publish preserves local files and records .payloadTooLarge.
        let zeroMsg = peerPublishTooLargeMessage(0)
        XCTAssertFalse(zeroMsg.contains("0 KiB"))
        XCTAssertTrue(zeroMsg.contains("256 MiB"))
        XCTAssertTrue(zeroMsg.contains("本机文件已保留") || zeroMsg.lowercased().contains("256 mib"))

        let sizedMsg = peerPublishTooLargeMessage(260 * 1024 * 1024)
        XCTAssertTrue(sizedMsg.contains("260 MiB"))
        XCTAssertTrue(sizedMsg.contains("256 MiB"))

        let fixture = try makeDirtyLocalSpace()
        defer { fixture.cleanup() }
        var serverURL = ""
        let server = try LoopbackPeerTLSServer { req in
            switch req.path {
            case "/spaces":
                return .json(200, ["spaces": [["id": "s1", "name": "LargeSpace", "url": serverURL]]])
            case "/incoming/seed":
                return .json(200, ["seeded": true, "reason": "seeded"])
            default:
                if req.path.hasPrefix("/peer/incoming") {
                    return .json(413, ["error": "Request too large"], headers: ["Graft-Protocol": "1"])
                }
                return .text(404, "not found")
            }
        }
        defer { server.stop() }
        serverURL = server.url
        let profile = PeerProfile(url: server.url, fingerprint: server.fingerprint, token: "tok", name: "Studio Mac", space: "s1", spaceName: "LargeSpace")
        PeerEndpointCache.invalidate(server.fingerprint)
        defer { try? PeerSync.forgetDevice(server.fingerprint) }

        XCTAssertThrowsError(try PeerSync.sync(fixture.space, profile: profile, progress: { _ in })) { error in
            XCTAssertTrue(error.localizedDescription.contains("256 MiB"), "Unexpected 413 message: \(error.localizedDescription)")
        }
        XCTAssertEqual(try String(contentsOf: fixture.space.root.appendingPathComponent("note.md")), "local edit")
        let status = try XCTUnwrap(PeerSpaceSyncStatusStore.load(for: fixture.space.root))
        XCTAssertEqual(status.state, .needsAttention)
        XCTAssertEqual(status.attentionReason, .payloadTooLarge)
    }

    func testS5ConflictNeedsReviewNamesComputerAndSpaceThenRecoversOnReady() throws {
        // Matrix #9: needs_review names both computer & Space, preserves local edits, records .diverged;
        // once resolved on desktop (ready), retry succeeds and transitions status back to .synced.
        let reviewMsg = peerConflictReviewMessage(computerName: "Studio Mac", spaceName: "Project Alpha")
        XCTAssertTrue(reviewMsg.contains("Studio Mac"))
        XCTAssertTrue(reviewMsg.contains("Project Alpha"))
        XCTAssertTrue(reviewMsg.contains("请到电脑"))
        XCTAssertTrue(reviewMsg.contains("处理冲突"))
        XCTAssertTrue(reviewMsg.contains("本机文件已保留"))

        let mergeMsg = peerNeedsMergeMessage(computerName: "Studio Mac", spaceName: "Project Alpha")
        XCTAssertTrue(mergeMsg.contains("Studio Mac"))
        XCTAssertTrue(mergeMsg.contains("Project Alpha"))
        XCTAssertTrue(mergeMsg.contains("请到电脑"))
        XCTAssertTrue(mergeMsg.contains("处理冲突"))
        XCTAssertTrue(mergeMsg.contains("本机文件已保留"))

        // Create a clean local Space with commit A, then test needs_review -> ready recovery loop
        let tempRoot = FileManager.default.temporaryDirectory.appendingPathComponent("eidos-s5-conflict-" + UUID().uuidString)
        let localRoot = tempRoot.appendingPathComponent("LocalSpace")
        let remoteRoot = tempRoot.appendingPathComponent("RemoteSpace")
        defer {
            _ = try? Runtime.call(localRoot, "graft:close")
            _ = try? Runtime.call(localRoot, "close")
            _ = try? Runtime.call(remoteRoot, "graft:close")
            _ = try? Runtime.call(remoteRoot, "close")
            PeerSpaceSyncStatusStore.clear(for: localRoot)
            try? FileManager.default.removeItem(at: tempRoot)
        }

        let localSpace = try LocalSpace(root: localRoot)
        try Data("phone edit".utf8).write(to: localSpace.root.appendingPathComponent("note.md"))
        _ = try Runtime.call(localSpace.root, "graft:checkpoint")
        let localStatus = try XCTUnwrap(try Runtime.call(localSpace.root, "graft:status") as? [String: Any])
        let localHead = try XCTUnwrap((localStatus["status"] as? [String: Any])?["current_head"] as? String)
        let remoteRefDir = localSpace.root.appendingPathComponent(".graft/refs/remotes/eidos-peer", isDirectory: true)
        try FileManager.default.createDirectory(at: remoteRefDir, withIntermediateDirectories: true)
        try Data((localHead + "\n").utf8).write(to: remoteRefDir.appendingPathComponent("main"))

        var serverURL = ""
        var conflictResolved = false
        let server = try LoopbackPeerTLSServer { req in
            switch req.path {
            case "/spaces":
                return .json(200, ["spaces": [["id": "s1", "name": "Project Alpha", "url": serverURL]]])
            case "/sync":
                if !conflictResolved {
                    return .json(200, [
                        "protocol": 2,
                        "state": "needs_review",
                        "space": "s1",
                        "spaceName": "Project Alpha",
                        "device": "iPhone"
                    ])
                }
                return .json(200, [
                    "protocol": 2,
                    "state": "ready",
                    "head": localHead,
                    "space": "s1",
                    "spaceName": "Project Alpha"
                ])
            default:
                return .text(404, "not found")
            }
        }
        defer { server.stop() }
        serverURL = server.url

        let profile = PeerProfile(url: server.url, fingerprint: server.fingerprint, token: "tok", name: "Studio Mac", space: "s1", spaceName: "Project Alpha")
        PeerEndpointCache.invalidate(server.fingerprint)
        defer {
            try? DeviceSecrets.remove(PeerSync.key(localSpace))
            try? PeerSync.forgetDevice(server.fingerprint)
        }

        // Phase 1: Desktop reports needs_review
        XCTAssertThrowsError(try PeerSync.sync(localSpace, profile: profile, progress: { _ in })) { error in
            XCTAssertTrue(error.localizedDescription.contains("Studio Mac"))
            XCTAssertTrue(error.localizedDescription.contains("Project Alpha"))
            XCTAssertTrue(error.localizedDescription.contains("处理冲突"))
        }
        XCTAssertEqual(try String(contentsOf: localSpace.root.appendingPathComponent("note.md")), "phone edit")
        let divergedStatus = try XCTUnwrap(PeerSpaceSyncStatusStore.load(for: localSpace.root))
        XCTAssertEqual(divergedStatus.state, .needsAttention)
        XCTAssertEqual(divergedStatus.attentionReason, .diverged)

        // Phase 2: Desktop resolves conflict -> ready -> mobile re-sync succeeds & resets to .synced
        conflictResolved = true
        try PeerSync.sync(localSpace, profile: profile, progress: { _ in })
        let syncedStatus = try XCTUnwrap(PeerSpaceSyncStatusStore.load(for: localSpace.root))
        XCTAssertEqual(syncedStatus.state, .synced)
        XCTAssertNil(syncedStatus.attentionReason)
        XCTAssertNotNil(syncedStatus.lastSuccessAt)
    }

    // MARK: - S6 Shared Rust FFI State Machine Tests

    func testS6CanonicalPeerSyncStageAndNativeFFIDispatch() throws {
        // Verify all 12 canonical stages, legacy aliases, and download stage resolution
        XCTAssertEqual(PeerSyncStage.allCases.count, 12)
        XCTAssertEqual(PeerSyncStage(label: "正在查找已配对电脑"), .connecting)
        XCTAssertEqual(PeerSyncStage(label: "正在寻找并连接电脑"), .connecting)
        XCTAssertEqual(PeerSyncStage(label: "保存本地版本"), .checkpointing)
        XCTAssertEqual(PeerSyncStage(label: "保存本机版本"), .checkpointing)
        XCTAssertEqual(PeerSyncStage.planningDownload.resolveDownloadStage(planned: true), .downloading)
        XCTAssertEqual(PeerSyncStage.downloading.resolveDownloadStage(planned: false), .planningDownload)
        XCTAssertEqual(PeerSyncStage.applying.resolveDownloadStage(planned: true), .applying)

        // Verify live Rust FFI `peer:seedDecision`
        let proceed = try XCTUnwrap(PeerNativeStateMachine.seedDecision(seeded: true, alreadySeeded: false, reason: "seeded"))
        XCTAssertEqual(proceed.action, "proceed")
        let probe = try XCTUnwrap(PeerNativeStateMachine.seedDecision(seeded: false, alreadySeeded: false, reason: nil))
        XCTAssertEqual(probe.action, "probe_incoming_ref")
        let refused = try XCTUnwrap(PeerNativeStateMachine.seedDecision(seeded: false, alreadySeeded: false, reason: "not_reviewed"))
        XCTAssertEqual(refused.action, "refuse")
        XCTAssertEqual(refused.reason, "not_reviewed")
        let missing = try XCTUnwrap(PeerNativeStateMachine.seedDecision(seeded: nil, alreadySeeded: true, reason: "already_seeded"))
        XCTAssertEqual(missing.action, "refuse")
        XCTAssertNil(missing.reason)

        // Verify live Rust FFI `peer:parseIncomingMainRef`
        let validHex = String(repeating: "a", count: 64)
        let parsedOk = try XCTUnwrap(PeerNativeStateMachine.parseIncomingMainRef(status: 200, body: validHex + "\r\n"))
        XCTAssertEqual(try parsedOk.get(), validHex)
        let parsedOversize = try XCTUnwrap(PeerNativeStateMachine.parseIncomingMainRef(status: 200, body: validHex + "\r\nX"))
        XCTAssertNil(try parsedOversize.get())
        let parsed404 = try XCTUnwrap(PeerNativeStateMachine.parseIncomingMainRef(status: 404, body: ""))
        XCTAssertNil(try parsed404.get())
        let parsed401 = try XCTUnwrap(PeerNativeStateMachine.parseIncomingMainRef(status: 401, body: ""))
        XCTAssertThrowsError(try parsed401.get()) { error in
            XCTAssertTrue(isPeerUnauthorizedError(error))
        }

        // Verify live Rust FFI `peer:resolveStage`
        let resolvedDl = try XCTUnwrap(PeerNativeStateMachine.resolveStage(current: "获取清单", downloadPlanned: true))
        XCTAssertEqual(resolvedDl.stage, .downloading)
        XCTAssertEqual(resolvedDl.label, PeerSyncStage.downloading.label)
        XCTAssertEqual(resolvedDl.activity, "syncing")
        let resolvedApply = try XCTUnwrap(PeerNativeStateMachine.resolveStage(current: "写入文件", downloadPlanned: true))
        XCTAssertEqual(resolvedApply.stage, .applying)
        XCTAssertEqual(resolvedApply.label, PeerSyncStage.applying.label)

        // Verify live Rust FFI `peer:classifyError`
        XCTAssertEqual(PeerNativeStateMachine.classifyError(message: "Request too large", status: 413), "payload_too_large")
        XCTAssertEqual(PeerNativeStateMachine.classifyError(message: "Pairing code expired"), "pairing_expired")
        XCTAssertEqual(PeerNativeStateMachine.classifyError(message: "Space is closed"), "space_closed")
        XCTAssertEqual(PeerNativeStateMachine.classifyError(message: "Device is not authorized", status: 401), "unauthorized")
    }
}
