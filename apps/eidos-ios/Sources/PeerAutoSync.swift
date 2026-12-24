import Foundation

enum PeerSpaceSyncState: String, Codable, Equatable {
    case synced
    case pendingUpload
    case offlineBackoff
    case needsAttention

    var wireId: String {
        switch self {
        case .synced: return "synced"
        case .pendingUpload: return "pending_upload"
        case .offlineBackoff: return "offline_backoff"
        case .needsAttention: return "needs_attention"
        }
    }

    init?(wireId: String) {
        switch wireId {
        case "synced": self = .synced
        case "pending_upload": self = .pendingUpload
        case "offline_backoff": self = .offlineBackoff
        case "needs_attention": self = .needsAttention
        default: return nil
        }
    }
}

enum PeerAttentionReason: String, Codable, Equatable {
    case revoked
    case spaceClosed
    case diverged
    case peerChanged
    case incompatibleGateway
    case seedRefused
    case payloadTooLarge
    case other

    var wireId: String {
        switch self {
        case .revoked: return "revoked"
        case .spaceClosed: return "space_closed"
        case .diverged: return "diverged"
        case .peerChanged: return "peer_changed"
        case .incompatibleGateway: return "incompatible_gateway"
        case .seedRefused: return "seed_refused"
        case .payloadTooLarge: return "payload_too_large"
        case .other: return "other"
        }
    }

    init?(wireId: String) {
        switch wireId {
        case "revoked": self = .revoked
        case "space_closed": self = .spaceClosed
        case "diverged": self = .diverged
        case "peer_changed": self = .peerChanged
        case "incompatible_gateway": self = .incompatibleGateway
        case "seed_refused": self = .seedRefused
        case "payload_too_large": self = .payloadTooLarge
        case "other": self = .other
        default: return nil
        }
    }

    var isNonTransient: Bool {
        switch self {
        case .revoked, .spaceClosed, .diverged, .incompatibleGateway:
            return true
        case .peerChanged, .seedRefused, .payloadTooLarge, .other:
            return false
        }
    }
}

struct PeerSpaceSyncStatus: Codable, Equatable {
    var lastAttemptAt: Date?
    var lastSuccessAt: Date?
    var pendingUpload: Bool
    var state: PeerSpaceSyncState
    var attentionReason: PeerAttentionReason?
    var detail: String?
    var consecutiveFailures: Int
    var nextRetryAt: Date?

    func shouldAttemptAutoReceive(now: Date = Date()) -> Bool {
        if state == .needsAttention, attentionReason?.isNonTransient == true {
            return false
        }
        if let nextRetryAt, nextRetryAt > now {
            return false
        }
        return true
    }
}

func peerOfflineBackoffInterval(failures: Int) -> TimeInterval {
    if let ms = PeerNativeStateMachine.backoffMillis(consecutiveFailures: failures) {
        return Double(ms) / 1000.0
    }
    let schedule: [TimeInterval] = [30, 60, 120, 300, 600]
    guard failures > 0 else { return 0 }
    return schedule[min(failures - 1, schedule.count - 1)]
}

enum PeerSpaceSyncStatusStore {
    static func key(for root: URL) -> String {
        "peer-space-status:" + LocalSpace.storageIdentity(root)
    }

    static func load(for root: URL, defaults: UserDefaults = .standard) -> PeerSpaceSyncStatus? {
        guard let data = defaults.data(forKey: key(for: root)) else { return nil }
        return try? JSONDecoder().decode(PeerSpaceSyncStatus.self, from: data)
    }

    static func save(_ status: PeerSpaceSyncStatus, for root: URL, defaults: UserDefaults = .standard) {
        if let data = try? JSONEncoder().encode(status) {
            defaults.set(data, forKey: key(for: root))
        }
    }

    static func clear(for root: URL, defaults: UserDefaults = .standard) {
        defaults.removeObject(forKey: key(for: root))
    }

    @discardableResult
    static func recordSuccess(for root: URL, now: Date = Date(), defaults: UserDefaults = .standard) -> PeerSpaceSyncStatus {
        let status = PeerSpaceSyncStatus(
            lastAttemptAt: now,
            lastSuccessAt: now,
            pendingUpload: false,
            state: .synced,
            attentionReason: nil,
            detail: nil,
            consecutiveFailures: 0,
            nextRetryAt: nil
        )
        save(status, for: root, defaults: defaults)
        return status
    }

    @discardableResult
    static func recordPendingUpload(for root: URL, now: Date = Date(), detail: String? = nil, defaults: UserDefaults = .standard) -> PeerSpaceSyncStatus {
        let existing = load(for: root, defaults: defaults)
        let status = PeerSpaceSyncStatus(
            lastAttemptAt: now,
            lastSuccessAt: existing?.lastSuccessAt,
            pendingUpload: true,
            state: .pendingUpload,
            attentionReason: nil,
            detail: detail,
            consecutiveFailures: 0,
            nextRetryAt: nil
        )
        save(status, for: root, defaults: defaults)
        return status
    }

    @discardableResult
    static func recordOfflineFailure(for root: URL, detail: String? = nil, now: Date = Date(), defaults: UserDefaults = .standard) -> PeerSpaceSyncStatus {
        let existing = load(for: root, defaults: defaults)
        let failures = (existing?.consecutiveFailures ?? 0) + 1
        let delay = peerOfflineBackoffInterval(failures: failures)
        let status = PeerSpaceSyncStatus(
            lastAttemptAt: now,
            lastSuccessAt: existing?.lastSuccessAt,
            pendingUpload: existing?.pendingUpload ?? false,
            state: .offlineBackoff,
            attentionReason: nil,
            detail: detail,
            consecutiveFailures: failures,
            nextRetryAt: now.addingTimeInterval(delay)
        )
        save(status, for: root, defaults: defaults)
        return status
    }

    @discardableResult
    static func recordAttention(for root: URL, reason: PeerAttentionReason, detail: String? = nil, now: Date = Date(), defaults: UserDefaults = .standard) -> PeerSpaceSyncStatus {
        let existing = load(for: root, defaults: defaults)
        let status = PeerSpaceSyncStatus(
            lastAttemptAt: now,
            lastSuccessAt: existing?.lastSuccessAt,
            pendingUpload: existing?.pendingUpload ?? false,
            state: .needsAttention,
            attentionReason: reason,
            detail: detail,
            consecutiveFailures: 0,
            nextRetryAt: nil
        )
        save(status, for: root, defaults: defaults)
        return status
    }

    static func resetForManualOrRepair(for root: URL, defaults: UserDefaults = .standard) {
        guard var existing = load(for: root, defaults: defaults) else { return }
        existing.consecutiveFailures = 0
        existing.nextRetryAt = nil
        existing.attentionReason = nil
        existing.detail = nil
        existing.state = existing.pendingUpload ? .pendingUpload : .synced
        save(existing, for: root, defaults: defaults)
    }

    static func resetDevice(_ fingerprint: String, catalog supplied: SpaceCatalog? = nil, defaults: UserDefaults = .standard) {
        guard let catalog = supplied ?? (try? SpaceCatalog()) else { return }
        for entry in catalog.spaces {
            let root = catalog.root(entry)
            if catalog.peerSpaceID(for: entry, fingerprint: fingerprint) != nil {
                resetForManualOrRepair(for: root, defaults: defaults)
            } else if let space = try? LocalSpace(root: root),
                      (try? PeerSync.load(space))?.fingerprint == fingerprint {
                resetForManualOrRepair(for: root, defaults: defaults)
            }
        }
    }
}

/// Process-local authority only. The IO queue still owns all file replacement.
final class PeerAutoSyncGate {
    private let lock = NSLock()
    private var editors = Set<UUID>()
    private var generation = 0
    private var active: String?
    private var applying = false
    private let cancel: (String) -> Void
    init(cancel: @escaping (String) -> Void) { self.cancel = cancel }
    func hold() -> UUID {
        let id = UUID()
        lock.lock(); editors.insert(id); generation += 1; let operation = active; lock.unlock()
        if let operation { cancel(operation) }
        return id
    }
    func unhold(_ id: UUID) { lock.lock(); editors.remove(id); generation += 1; lock.unlock() }
    func cancelActive() {
        lock.lock(); let operation = active; lock.unlock()
        if let operation { cancel(operation) }
    }
    func acquire(_ operation: String) -> Int? {
        lock.lock(); defer { lock.unlock() }
        guard active == nil, editors.isEmpty else { return nil }
        active = operation
        return generation
    }
    func allowed(_ operation: String, _ lease: Int) -> Bool {
        lock.lock(); defer { lock.unlock() }
        return active == operation && generation == lease && editors.isEmpty
    }
    func release(_ operation: String) {
        lock.lock(); if active == operation { active = nil }; lock.unlock()
    }
    func setApplying(_ value: Bool) { lock.lock(); applying = value; lock.unlock() }
    var isApplying: Bool { lock.lock(); defer { lock.unlock() }; return applying }
    func withBrowseRead(_ body: () -> Void) -> Bool {
        lock.lock(); defer { lock.unlock() }
        guard !applying else { return false }
        body()
        return true
    }
}

/// Scheduling and editor authority live in the Adapter. GraftHost owns the
/// shared clean-worktree, expected-head and fast-forward rules.
enum PeerAutoSync {
    static let changed = Notification.Name("EidosPeerUpdatesApplied")
    static let settled = Notification.Name("EidosPeerCheckoutSettled")
    private static let gate = PeerAutoSyncGate(cancel: cancel)

    final class EditorLease {
        private let id = gate.hold()
        deinit { gate.unhold(id) }
    }
    private static func cancel(_ operation: String) {
        _ = eidos_ios_cancellation(operation, 1); SyncHTTP.cancel(operation)
    }
    static func cancelActive() {
        gate.cancelActive()
    }
    static var isApplying: Bool { gate.isApplying }
    static func withBrowseRead(_ body: () -> Void) -> Bool { gate.withBrowseRead(body) }
    static func withCheckout<T>(_ body: () throws -> T) rethrows -> T {
        gate.setApplying(true)
        defer { gate.setApplying(false) }
        return try body()
    }
    /// Called from the foreground; never takes focus or presents progress/errors.
    static func request(priorityRoot: URL? = nil) {
        let operation = UUID().uuidString
        guard let lease = gate.acquire(operation) else { return }
        guard eidos_ios_cancellation(operation, 0) else { gate.release(operation); return }
        SyncHTTP.begin(operation)
        // Bound discovery/transfer even when the foreground is otherwise idle.
        let timeout = DispatchWorkItem { cancel(operation) }
        DispatchQueue.global().asyncAfter(deadline: .now() + 45, execute: timeout)
        LocalSpace.io.async {
            Runtime.cancellation = operation
            defer {
                Runtime.cancellation = nil; timeout.cancel()
                _ = eidos_ios_cancellation(operation, 2); SyncHTTP.end(operation); gate.release(operation)
            }
            perform(operation, lease: lease, priorityRoot: priorityRoot)
        }
    }
    /// Existing BGProcessingTask supplies cancellation and the serialized IO queue.
    static func background(_ operation: String) {
        guard let lease = gate.acquire(operation) else { return }
        defer { gate.release(operation) }
        perform(operation, lease: lease)
    }
    @discardableResult
    static func applyOutcome(
        _ outcome: PeerAutoPullOutcome,
        for root: URL,
        now: Date = Date(),
        defaults: UserDefaults = .standard
    ) -> PeerSpaceSyncStatus? {
        switch outcome {
        case .updated, .unchanged:
            return PeerSpaceSyncStatusStore.recordSuccess(for: root, now: now, defaults: defaults)
        case .skipped(.drafts), .skipped(.editorOpen), .skipped(.cancelled), .skipped(.notInitialized):
            return PeerSpaceSyncStatusStore.load(for: root, defaults: defaults)
        case .skipped(.localChanges):
            return PeerSpaceSyncStatusStore.recordPendingUpload(
                for: root,
                now: now,
                detail: tr("本机有未上传的更改，请手动同步"),
                defaults: defaults
            )
        case .skipped(.diverged):
            return PeerSpaceSyncStatusStore.recordAttention(
                for: root,
                reason: .diverged,
                detail: tr("电脑与本机版本已分叉，请手动同步以合并更改"),
                now: now,
                defaults: defaults
            )
        case .skipped(.peerChanged):
            return PeerSpaceSyncStatusStore.recordAttention(
                for: root,
                reason: .peerChanged,
                detail: tr("电脑端版本或配对信息已变化，请手动同步"),
                now: now,
                defaults: defaults
            )
        case .skipped(.incompatibleGateway):
            return PeerSpaceSyncStatusStore.recordAttention(
                for: root,
                reason: .incompatibleGateway,
                detail: tr("请更新电脑端后再同步"),
                now: now,
                defaults: defaults
            )
        case .failed(.revoked, let detail):
            return PeerSpaceSyncStatusStore.recordAttention(
                for: root,
                reason: .revoked,
                detail: detail,
                now: now,
                defaults: defaults
            )
        case .failed(.spaceClosed, let detail):
            return PeerSpaceSyncStatusStore.recordAttention(
                for: root,
                reason: .spaceClosed,
                detail: detail,
                now: now,
                defaults: defaults
            )
        case .failed(.offline, let detail), .failed(.other, let detail):
            return PeerSpaceSyncStatusStore.recordOfflineFailure(
                for: root,
                detail: detail,
                now: now,
                defaults: defaults
            )
        }
    }

    private static func perform(_ operation: String, lease: Int, priorityRoot: URL? = nil) {
        guard let catalog = try? SpaceCatalog() else { return }
        // Rotate the first candidate so one unavailable/large Space cannot
        // monopolize every bounded foreground or OS background opportunity,
        // while keeping the currently active foreground Space first.
        let spaces = catalog.spaces
        let start = UserDefaults.standard.integer(forKey: "peer-auto-cursor") % max(1, spaces.count)
        UserDefaults.standard.set((start + 1) % max(1, spaces.count), forKey: "peer-auto-cursor")
        var ordered = Array(spaces.dropFirst(start)) + Array(spaces.prefix(start))
        if let priorityRoot {
            let targetPath = priorityRoot.standardizedFileURL.path
            if let index = ordered.firstIndex(where: { catalog.root($0).standardizedFileURL.path == targetPath }) {
                let active = ordered.remove(at: index)
                ordered.insert(active, at: 0)
            }
        }
        let now = Date()
        for entry in ordered {
            guard gate.allowed(operation, lease), (try? SyncHTTP.checkCancellation(operation)) != nil else { break }
            let root = catalog.root(entry)
            if let existingStatus = PeerSpaceSyncStatusStore.load(for: root), !existingStatus.shouldAttemptAutoReceive(now: now) {
                DispatchQueue.main.async { NotificationCenter.default.post(name: settled, object: root) }
                continue
            }
            var updated = false
            defer {
                if !updated { DispatchQueue.main.async { NotificationCenter.default.post(name: settled, object: root) } }
            }
            do {
                let space = try LocalSpace(root: root)
                guard let profile = try PeerSync.load(space),
                      catalog.peerSpaceID(for: entry, fingerprint: profile.fingerprint) == profile.space else { continue }
                let outcome = PeerSync.pullUpdatesDetailed(space, profile: profile) { gate.allowed(operation, lease) }
                applyOutcome(outcome, for: space.root, now: now)
                if outcome == .updated {
                    updated = true
                    UserDefaults.standard.set(Date(), forKey: "peer-last-sync:" + LocalSpace.storageIdentity(space.root))
                    DispatchQueue.main.async { NotificationCenter.default.post(name: changed, object: space.root) }
                }
            } catch { /* Space could not be opened: skip without blocking other Spaces. */ }
        }
    }
}
