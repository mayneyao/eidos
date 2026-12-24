import XCTest
@testable import EidosIOS

final class PeerAutoSyncTests: XCTestCase {
    func testEditorInvalidatesLeaseAndCancelsTransferWithoutGrantingDuplicateWork() throws {
        var cancelled: [String] = []
        let gate = PeerAutoSyncGate { cancelled.append($0) }
        let lease = try XCTUnwrap(gate.acquire("first"))
        XCTAssertTrue(gate.allowed("first", lease))
        XCTAssertNil(gate.acquire("duplicate"))
        let editor = gate.hold()
        XCTAssertEqual(cancelled, ["first"])
        XCTAssertFalse(gate.allowed("first", lease))
        gate.unhold(editor)
        XCTAssertFalse(gate.allowed("first", lease))
        gate.release("other")
        XCTAssertNil(gate.acquire("second"))
        gate.release("first")
        XCTAssertNotNil(gate.acquire("second"))
    }
    func testAllRetainedEditorOwnersMustReleaseBeforeCheckout() {
        let gate = PeerAutoSyncGate { _ in }
        let editor = gate.hold(), plugin = gate.hold()
        gate.unhold(editor)
        XCTAssertNil(gate.acquire("background"))
        gate.unhold(plugin)
        XCTAssertNotNil(gate.acquire("background"))
    }
    func testBrowserReadsWaitOnlyForCheckoutAndNotNetworkTransfer() {
        let gate = PeerAutoSyncGate { _ in }
        XCTAssertNotNil(gate.acquire("fetch"))
        XCTAssertTrue(gate.withBrowseRead {})
        gate.setApplying(true)
        XCTAssertFalse(gate.withBrowseRead { XCTFail("Must not read a partial checkout") })
        gate.setApplying(false)
        XCTAssertTrue(gate.withBrowseRead {})
    }
    func testPrivateMarkdownAndRecordDraftsDeferBeforeAccessingPeerHistory() throws {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        let space = try LocalSpace(root: root)
        let note = root.appendingPathComponent("note.md")
        try Data("disk".utf8).write(to: note)
        // No valid repository or endpoint is needed: draft guards run first.
        try FileManager.default.createDirectory(at: root.appendingPathComponent(".graft"), withIntermediateDirectories: true)
        let profile = PeerProfile(url: "https://127.0.0.1:1", fingerprint: String(repeating: "a", count: 64), token: "test", name: "Computer", space: "test")
        defer {
            try? DraftStore.shared.discard(note)
            try? FileManager.default.removeItem(at: root)
            try? FileManager.default.removeItem(at: space.privateRoot)
        }
        try DraftStore.shared.stage(note, text: "private draft", digest: LocalSpace.digest(Data("disk".utf8)))
        XCTAssertEqual(try PeerSync.pullUpdates(space, profile: profile, allowed: { true }), "skipped")
        try DraftStore.shared.discard(note)
        let records = space.privateRoot.appendingPathComponent("RecordDrafts")
        try FileManager.default.createDirectory(at: records, withIntermediateDirectories: true)
        try Data("{}".utf8).write(to: records.appendingPathComponent("draft.json"))
        XCTAssertEqual(try PeerSync.pullUpdates(space, profile: profile, allowed: { true }), "skipped")
        try FileManager.default.removeItem(at: records.appendingPathComponent("draft.json"))
        try Data("pending".utf8).write(to: records.appendingPathComponent("draft.pending"))
        XCTAssertEqual(try PeerSync.pullUpdates(space, profile: profile, allowed: { true }), "skipped")
        XCTAssertEqual(try String(contentsOf: note), "disk")
    }

    // MARK: - S3 & Matrix #7/#8 Tests

    func testOfflineBackoffScheduleIsBoundedAndDeterministic() {
        XCTAssertEqual(peerOfflineBackoffInterval(failures: 0), 0)
        XCTAssertEqual(peerOfflineBackoffInterval(failures: 1), 30)
        XCTAssertEqual(peerOfflineBackoffInterval(failures: 2), 60)
        XCTAssertEqual(peerOfflineBackoffInterval(failures: 3), 120)
        XCTAssertEqual(peerOfflineBackoffInterval(failures: 4), 300)
        XCTAssertEqual(peerOfflineBackoffInterval(failures: 5), 600)
        XCTAssertEqual(peerOfflineBackoffInterval(failures: 6), 600)
        XCTAssertEqual(peerOfflineBackoffInterval(failures: 100), 600)
    }

    func testStatusStoreTracksDistinctTimestampsPendingUploadAttentionAndRecovery() throws {
        let suiteName = "eidos-status-test-" + UUID().uuidString
        let defaults = try XCTUnwrap(UserDefaults(suiteName: suiteName))
        defer { defaults.removePersistentDomain(forName: suiteName) }
        let root = FileManager.default.temporaryDirectory.appendingPathComponent("space-a-" + UUID().uuidString)

        let t0 = Date(timeIntervalSince1970: 1_700_000_000)
        let synced = PeerSpaceSyncStatusStore.recordSuccess(for: root, now: t0, defaults: defaults)
        XCTAssertEqual(synced.state, .synced)
        XCTAssertEqual(synced.lastSuccessAt, t0)
        XCTAssertEqual(synced.lastAttemptAt, t0)
        XCTAssertFalse(synced.pendingUpload)
        XCTAssertTrue(synced.shouldAttemptAutoReceive(now: t0))

        // Pending upload advances lastAttemptAt while keeping lastSuccessAt
        let t1 = t0.addingTimeInterval(60)
        let pending = PeerSpaceSyncStatusStore.recordPendingUpload(for: root, now: t1, detail: "local changes", defaults: defaults)
        XCTAssertEqual(pending.state, .pendingUpload)
        XCTAssertTrue(pending.pendingUpload)
        XCTAssertEqual(pending.lastSuccessAt, t0)
        XCTAssertEqual(pending.lastAttemptAt, t1)
        XCTAssertTrue(pending.shouldAttemptAutoReceive(now: t1))

        // Offline failure starts bounded exponential backoff and preserves lastSuccessAt & pendingUpload
        let t2 = t1.addingTimeInterval(60)
        let fail1 = PeerSpaceSyncStatusStore.recordOfflineFailure(for: root, detail: "offline", now: t2, defaults: defaults)
        XCTAssertEqual(fail1.state, .offlineBackoff)
        XCTAssertEqual(fail1.consecutiveFailures, 1)
        XCTAssertEqual(fail1.lastSuccessAt, t0)
        XCTAssertEqual(fail1.lastAttemptAt, t2)
        XCTAssertTrue(fail1.pendingUpload)
        XCTAssertEqual(fail1.nextRetryAt, t2.addingTimeInterval(30))
        XCTAssertFalse(fail1.shouldAttemptAutoReceive(now: t2.addingTimeInterval(29)))
        XCTAssertTrue(fail1.shouldAttemptAutoReceive(now: t2.addingTimeInterval(30)))

        let t3 = t2.addingTimeInterval(35)
        let fail2 = PeerSpaceSyncStatusStore.recordOfflineFailure(for: root, detail: "offline", now: t3, defaults: defaults)
        XCTAssertEqual(fail2.consecutiveFailures, 2)
        XCTAssertEqual(fail2.nextRetryAt, t3.addingTimeInterval(60))
        XCTAssertFalse(fail2.shouldAttemptAutoReceive(now: t3.addingTimeInterval(59)))

        // Non-transient attention reasons suppress auto-receive until manual sync / re-pair
        for reason in [PeerAttentionReason.revoked, .spaceClosed, .diverged, .incompatibleGateway] {
            let att = PeerSpaceSyncStatusStore.recordAttention(for: root, reason: reason, detail: reason.rawValue, now: t3, defaults: defaults)
            XCTAssertEqual(att.state, .needsAttention)
            XCTAssertEqual(att.attentionReason, reason)
            XCTAssertEqual(att.lastSuccessAt, t0)
            XCTAssertFalse(att.shouldAttemptAutoReceive(now: t3.addingTimeInterval(3600)), "Expected \(reason) to pause auto-receive")
        }

        // Manual sync / re-pair resets backoff & attention state
        PeerSpaceSyncStatusStore.resetForManualOrRepair(for: root, defaults: defaults)
        let reset = try XCTUnwrap(PeerSpaceSyncStatusStore.load(for: root, defaults: defaults))
        XCTAssertNil(reset.attentionReason)
        XCTAssertEqual(reset.consecutiveFailures, 0)
        XCTAssertNil(reset.nextRetryAt)
        XCTAssertTrue(reset.shouldAttemptAutoReceive(now: t3))

        // Recovery on reconnect/sync clears pendingUpload and advances lastSuccessAt
        let t4 = t3.addingTimeInterval(120)
        let recovered = PeerSpaceSyncStatusStore.recordSuccess(for: root, now: t4, defaults: defaults)
        XCTAssertEqual(recovered.state, .synced)
        XCTAssertFalse(recovered.pendingUpload)
        XCTAssertEqual(recovered.lastSuccessAt, t4)
        XCTAssertEqual(recovered.lastAttemptAt, t4)
        XCTAssertEqual(recovered.consecutiveFailures, 0)
    }

    func testApplyOutcomeAndMultiSpaceIsolation() throws {
        let suiteName = "eidos-multi-space-test-" + UUID().uuidString
        let defaults = try XCTUnwrap(UserDefaults(suiteName: suiteName))
        defer { defaults.removePersistentDomain(forName: suiteName) }

        let spaceA = FileManager.default.temporaryDirectory.appendingPathComponent("iso-space-a-" + UUID().uuidString)
        let spaceB = FileManager.default.temporaryDirectory.appendingPathComponent("iso-space-b-" + UUID().uuidString)
        let t0 = Date(timeIntervalSince1970: 1_700_000_000)

        // Space A gets updated (Matrix #7 status update)
        let statusA1 = try XCTUnwrap(PeerAutoSync.applyOutcome(.updated, for: spaceA, now: t0, defaults: defaults))
        XCTAssertEqual(statusA1.state, .synced)
        XCTAssertEqual(statusA1.lastSuccessAt, t0)

        // Drafts / editorOpen skip silently without changing stored status (Matrix #8)
        let t1 = t0.addingTimeInterval(30)
        let afterDraft = try XCTUnwrap(PeerAutoSync.applyOutcome(.skipped(.drafts), for: spaceA, now: t1, defaults: defaults))
        XCTAssertEqual(afterDraft, statusA1)
        let afterEditor = try XCTUnwrap(PeerAutoSync.applyOutcome(.skipped(.editorOpen), for: spaceA, now: t1, defaults: defaults))
        XCTAssertEqual(afterEditor, statusA1)

        // Space A becomes revoked while Space B stays healthy and unaffected
        let revokedA = try XCTUnwrap(PeerAutoSync.applyOutcome(.failed(.revoked, "revoked"), for: spaceA, now: t1, defaults: defaults))
        XCTAssertEqual(revokedA.state, .needsAttention)
        XCTAssertEqual(revokedA.attentionReason, .revoked)
        XCTAssertFalse(revokedA.shouldAttemptAutoReceive(now: t1))

        let statusB = try XCTUnwrap(PeerAutoSync.applyOutcome(.unchanged, for: spaceB, now: t1, defaults: defaults))
        XCTAssertEqual(statusB.state, .synced)
        XCTAssertTrue(statusB.shouldAttemptAutoReceive(now: t1))

        // Space B offline backoff does not alter Space A's revoked status
        let backoffB = try XCTUnwrap(PeerAutoSync.applyOutcome(.failed(.offline, "offline"), for: spaceB, now: t1, defaults: defaults))
        XCTAssertEqual(backoffB.state, .offlineBackoff)
        XCTAssertFalse(backoffB.shouldAttemptAutoReceive(now: t1.addingTimeInterval(10)))
        XCTAssertEqual(PeerSpaceSyncStatusStore.load(for: spaceA, defaults: defaults)?.attentionReason, .revoked)

        // Diverged, incompatibleGateway, localChanges outcomes
        let localChangesB = try XCTUnwrap(PeerAutoSync.applyOutcome(.skipped(.localChanges), for: spaceB, now: t1, defaults: defaults))
        XCTAssertEqual(localChangesB.state, .pendingUpload)
        XCTAssertTrue(localChangesB.pendingUpload)

        let divergedB = try XCTUnwrap(PeerAutoSync.applyOutcome(.skipped(.diverged), for: spaceB, now: t1, defaults: defaults))
        XCTAssertEqual(divergedB.attentionReason, .diverged)

        let incompatB = try XCTUnwrap(PeerAutoSync.applyOutcome(.skipped(.incompatibleGateway), for: spaceB, now: t1, defaults: defaults))
        XCTAssertEqual(incompatB.attentionReason, .incompatibleGateway)
    }

    func testPullUpdatesDetailedClassifiesDraftsEditorRevokedClosedAndIncompatibleGateway() throws {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent("auto-detail-" + UUID().uuidString)
        let space = try LocalSpace(root: root)
        let note = root.appendingPathComponent("note.md")
        try Data("clean".utf8).write(to: note)
        _ = try Runtime.call(root, "graft:checkpoint")
        let status = try XCTUnwrap(try Runtime.call(root, "graft:status") as? [String: Any])
        let head = try XCTUnwrap((status["status"] as? [String: Any])?["current_head"] as? String)
        defer {
            _ = try? Runtime.call(root, "graft:close")
            _ = try? Runtime.call(root, "close")
            try? DraftStore.shared.discard(note)
            try? DeviceSecrets.remove(PeerSync.key(space))
            try? FileManager.default.removeItem(at: root)
            try? FileManager.default.removeItem(at: space.privateRoot)
        }

        let dummyProfile = PeerProfile(url: "https://127.0.0.1:1", fingerprint: String(repeating: "c", count: 64), token: "tok", name: "Mac", space: "s1")

        // Matrix #8: Drafts skip silently before touching network
        try DraftStore.shared.stage(note, text: "draft", digest: LocalSpace.digest(Data("clean".utf8)))
        XCTAssertEqual(PeerSync.pullUpdatesDetailed(space, profile: dummyProfile, allowed: { true }), .skipped(.drafts))
        try DraftStore.shared.discard(note)

        // Matrix #8: Editor open skips silently before touching network
        XCTAssertEqual(PeerSync.pullUpdatesDetailed(space, profile: dummyProfile, allowed: { false }), .skipped(.editorOpen))

        // Loopback TLS tests for revoked, spaceClosed, incompatibleGateway, and unchanged
        var mode = "revoked"
        var serverURL = ""
        var remoteHead = head
        let server = try LoopbackPeerTLSServer { req in
            switch req.path {
            case "/spaces":
                if mode == "revoked" { return .json(401, ["error": "Device is not authorized"]) }
                if mode == "closed" { return .json(200, ["spaces": [["id": "other", "name": "Other", "url": serverURL]]]) }
                return .json(200, ["spaces": [["id": "s1", "name": "Test", "url": serverURL]]])
            case "/updates":
                if mode == "old-gateway" { return .json(404, ["error": "Not found"]) }
                return .json(200, ["protocol": 1, "space": "s1", "head": remoteHead])
            default:
                return .text(404, "not found")
            }
        }
        defer { server.stop() }
        serverURL = server.url

        let profile = PeerProfile(url: server.url, fingerprint: server.fingerprint, token: "tok", name: "MockMac", space: "s1")
        let catalog = try SpaceCatalog()
        let entry = try catalog.preparePeer(profile)
        let catalogSpace = try LocalSpace(root: catalog.root(entry))
        let catalogNote = catalogSpace.root.appendingPathComponent("note.md")
        try Data("clean".utf8).write(to: catalogNote)
        _ = try Runtime.call(catalogSpace.root, "graft:checkpoint")
        let catStatus = try XCTUnwrap(try Runtime.call(catalogSpace.root, "graft:status") as? [String: Any])
        remoteHead = try XCTUnwrap((catStatus["status"] as? [String: Any])?["current_head"] as? String)
        try catalog.completePeer(profile, entry: entry)
        try DeviceSecrets.save(PeerSync.key(catalogSpace), data: JSONEncoder().encode(profile))
        try PeerSync.saveDevice(profile)
        defer {
            _ = try? Runtime.call(catalogSpace.root, "graft:close")
            _ = try? Runtime.call(catalogSpace.root, "close")
            try? PeerSync.forgetDevice(server.fingerprint)
            try? SpaceCatalog().deleteLocal(entry)
        }

        // Test revoked via pullUpdatesDetailed
        mode = "revoked"
        PeerEndpointCache.invalidate(server.fingerprint)
        if case .failed(let reason, _) = PeerSync.pullUpdatesDetailed(catalogSpace, profile: profile, allowed: { true }) {
            XCTAssertEqual(reason, .revoked)
        } else {
            XCTFail("Expected .failed(.revoked)")
        }

        // Test spaceClosed via pullUpdatesDetailed
        mode = "closed"
        PeerEndpointCache.invalidate(server.fingerprint)
        if case .failed(let reason, _) = PeerSync.pullUpdatesDetailed(catalogSpace, profile: profile, allowed: { true }) {
            XCTAssertEqual(reason, .spaceClosed)
        } else {
            XCTFail("Expected .failed(.spaceClosed)")
        }

        // Test incompatibleGateway (404 on /updates) via pullUpdatesDetailed
        mode = "old-gateway"
        PeerEndpointCache.invalidate(server.fingerprint)
        XCTAssertEqual(
            PeerSync.pullUpdatesDetailed(catalogSpace, profile: profile, allowed: { true }),
            .skipped(.incompatibleGateway)
        )

        // Test unchanged on clean Space over pinned TLS
        mode = "unchanged"
        PeerEndpointCache.invalidate(server.fingerprint)
        XCTAssertEqual(
            PeerSync.pullUpdatesDetailed(catalogSpace, profile: profile, allowed: { true }),
            .unchanged
        )
    }

    func testS6NativeFFIBackoffAndStatusTransitions() throws {
        // Verify live Rust FFI `peer:backoffMillis`
        XCTAssertEqual(PeerNativeStateMachine.backoffMillis(consecutiveFailures: 0), 0)
        XCTAssertEqual(PeerNativeStateMachine.backoffMillis(consecutiveFailures: 1), 30_000)
        XCTAssertEqual(PeerNativeStateMachine.backoffMillis(consecutiveFailures: 2), 60_000)
        XCTAssertEqual(PeerNativeStateMachine.backoffMillis(consecutiveFailures: 3), 120_000)
        XCTAssertEqual(PeerNativeStateMachine.backoffMillis(consecutiveFailures: 4), 300_000)
        XCTAssertEqual(PeerNativeStateMachine.backoffMillis(consecutiveFailures: 5), 600_000)
        XCTAssertEqual(PeerNativeStateMachine.backoffMillis(consecutiveFailures: 9), 600_000)

        let t0 = Date(timeIntervalSince1970: 1_700_000_000)
        let synced = try XCTUnwrap(PeerNativeStateMachine.transitionAutoOutcome(previous: nil, outcome: .updated, now: t0))
        XCTAssertEqual(synced.state, .synced)
        XCTAssertEqual(synced.lastSuccessAt, t0)
        XCTAssertEqual(PeerNativeStateMachine.shouldAttemptAutoReceive(status: synced, now: t0), true)

        // Drafts skip preserves previous status
        let t1 = t0.addingTimeInterval(15)
        let afterDrafts = try XCTUnwrap(PeerNativeStateMachine.transitionAutoOutcome(previous: synced, outcome: .skipped(.drafts), now: t1))
        XCTAssertEqual(afterDrafts.state, .synced)
        XCTAssertEqual(afterDrafts.lastSuccessAt, t0)

        // Offline failure transitions to offline_backoff and suppresses auto-receive until nextRetryAt
        let offline = try XCTUnwrap(PeerNativeStateMachine.transitionAutoOutcome(previous: synced, outcome: .failed(.offline, "offline"), now: t1))
        XCTAssertEqual(offline.state, .offlineBackoff)
        XCTAssertEqual(offline.consecutiveFailures, 1)
        XCTAssertEqual(PeerNativeStateMachine.shouldAttemptAutoReceive(status: offline, now: t1.addingTimeInterval(10)), false)
        XCTAssertEqual(PeerNativeStateMachine.shouldAttemptAutoReceive(status: offline, now: t1.addingTimeInterval(31)), true)

        // Revoked via manual result transitions to needs_attention(revoked) and blocks auto-receive
        let t2 = t1.addingTimeInterval(60)
        let revoked = try XCTUnwrap(PeerNativeStateMachine.transitionManualResult(previous: offline, ok: false, errorKind: "unauthorized", detail: "revoked", now: t2))
        XCTAssertEqual(revoked.state, .needsAttention)
        XCTAssertEqual(revoked.attentionReason, .revoked)
        XCTAssertEqual(PeerNativeStateMachine.shouldAttemptAutoReceive(status: revoked, now: t2.addingTimeInterval(3600)), false)

        // Manual success clears attention and backoff
        let t3 = t2.addingTimeInterval(60)
        let recovered = try XCTUnwrap(PeerNativeStateMachine.transitionManualResult(previous: revoked, ok: true, now: t3))
        XCTAssertEqual(recovered.state, .synced)
        XCTAssertNil(recovered.attentionReason)
        XCTAssertEqual(recovered.consecutiveFailures, 0)
        XCTAssertEqual(recovered.lastSuccessAt, t3)
    }
}
