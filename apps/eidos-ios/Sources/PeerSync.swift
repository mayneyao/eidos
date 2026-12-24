import Foundation
import Network
import Security
import CryptoKit

struct PeerInvitation: Codable {
    let version: Int
    let url: String
    let fingerprint: String
    let ticket: String
    let space: String
    let name: String
    var urls: [String]? = nil
    var openSpace: Bool? = nil

    func target(in available: [PeerProfile]) throws -> PeerProfile? {
        guard openSpace == true else { return nil }
        let matches = available.filter { $0.fingerprint == fingerprint && $0.space == space }
        guard matches.count == 1 else { throw LocalError.message(tr("电脑尚未开放此 Space")) }
        return matches.first
    }

    var candidates: [String] {
        var seen = Set<String>()
        return ([url] + (urls ?? [])).filter { seen.insert($0).inserted }
    }

    static func parse(_ code: String) throws -> PeerInvitation {
        let value = code.trimmingCharacters(in: .whitespacesAndNewlines)
        guard value.hasPrefix("eidos-peer:"), value.utf8.count <= 8192 else { throw LocalError.message(tr("请输入电脑显示的设备配对码")) }
        var encoded = String(value.dropFirst("eidos-peer:".count)).replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
        encoded += String(repeating: "=", count: (4 - encoded.count % 4) % 4)
        guard let data = Data(base64Encoded: encoded) else { throw LocalError.message(tr("无效配对码")) }
        let invitation = try JSONDecoder().decode(Self.self, from: data)
        guard invitation.version == 1, invitation.fingerprint.range(of: "^[a-f0-9]{64}$", options: .regularExpression) != nil,
              invitation.ticket.range(of: "^[A-Za-z0-9_-]{43}$", options: .regularExpression) != nil else { throw LocalError.message(tr("无效配对凭据")) }
        guard (invitation.urls?.count ?? 0) <= 8 else { throw LocalError.message(tr("无效设备地址")) }
        for address in invitation.candidates { _ = try PeerTunnel.address(address) }
        return invitation
    }

    /// No ticket is sent until one allowed address verifies the invited certificate.
    func resolvedURL(cancellation: String? = Runtime.cancellation) throws -> String {
        func verify(_ url: String, _ identity: String) throws -> String? {
            let tunnel = try PeerTunnel(url: url, fingerprint: fingerprint)
            defer { tunnel.close() }
            var request = URLRequest(url: URL(string: tunnel.baseURL + "/")!)
            request.httpMethod = "HEAD"
            request.timeoutInterval = 2
            _ = try SyncHTTP.request(request, cancellation: identity, probe: true)
            return url
        }
        let allowed = candidates.filter { (try? PeerTunnel.endpoint($0)) != nil }
        if let address = try PeerRace.first(cancellation: cancellation, probes: allowed.map { url in
            { identity in try verify(url, identity) }
        }) { return address }
        let profile = PeerProfile(url: url, fingerprint: fingerprint, token: "", name: name, space: space)
        if let address = try PeerDiscovery.find(profile, space: space, cancellation: cancellation, verify: { url in
            try SyncHTTP.checkCancellation(cancellation)
            do { return try verify(url, cancellation ?? UUID().uuidString) }
            catch { try SyncHTTP.checkCancellation(cancellation); return nil }
        }) { return address }
        if allowed.isEmpty {
            throw LocalError.message(tr("配对地址 {0} 无法用于局域网连接。请在电脑上重新生成配对码。", URLComponents(string: url)?.host ?? url))
        }
        throw LocalError.message(tr("无法连接电脑。请确认两台设备在同一局域网、电脑已开启设备同步，并允许 Eidos Lite 通过防火墙。"))
    }
}

struct PeerProfile: Codable {
    let url: String
    let fingerprint: String
    let token: String
    let name: String
    let space: String
    var spaceName: String? = nil
}

enum DeviceSecrets {
    static func load(_ key: String) throws -> Data? {
        var result: CFTypeRef?
        let status = SecItemCopyMatching([kSecClass: kSecClassGenericPassword, kSecAttrService: "space.eidos.ios.sync", kSecAttrAccount: key, kSecReturnData: true, kSecMatchLimit: kSecMatchLimitOne] as CFDictionary, &result)
        if status == errSecItemNotFound { return nil }
        guard status == errSecSuccess else { throw LocalError.message(tr("无法读取设备凭据（{0}）", status)) }
        return result as? Data
    }
    static func save(_ key: String, data: Data) throws {
        let query: [CFString: Any] = [kSecClass: kSecClassGenericPassword, kSecAttrService: "space.eidos.ios.sync", kSecAttrAccount: key]
        let updated = SecItemUpdate(query as CFDictionary, [kSecValueData: data] as CFDictionary)
        if updated == errSecSuccess { return }
        guard updated == errSecItemNotFound else { throw LocalError.message(tr("无法保存设备凭据（{0}）", updated)) }
        var entry = query; entry[kSecValueData] = data; entry[kSecAttrAccessible] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        let added = SecItemAdd(entry as CFDictionary, nil)
        guard added == errSecSuccess else { throw LocalError.message(tr("无法保存设备凭据（{0}）", added)) }
    }
    static func remove(_ key: String) throws {
        let status = SecItemDelete([kSecClass: kSecClassGenericPassword, kSecAttrService: "space.eidos.ios.sync", kSecAttrAccount: key] as CFDictionary)
        guard status == errSecSuccess || status == errSecItemNotFound else { throw LocalError.message(tr("无法移除设备凭据（{0}）", status)) }
    }
}

struct PeerEndpointUnreachableError: Error {
    let underlying: Error
}

enum PeerSeedDecision: Equatable {
    case proceed
    case refused(String?)
}

func peerSeedRejectedMessage(_ reason: String?) -> String {
    switch reason {
    case "already_seeded":
        return tr("电脑上已为此设备建立同步基线。请在手机点「同步」继续；若仍失败，请在电脑先完成一次同步再重试。")
    case "not_reviewed":
        return tr("电脑上的基线尚未审阅导出。请在电脑打开此 Space 完成审阅/导出（或先同步一次）后，再从手机重试。本机文件已保留。")
    case "base_not_exported":
        return tr("电脑上此 Space 已有新版本未导出基线。请在电脑完成一次同步或导出后，再从手机重试。本机文件已保留。")
    default:
        return tr("电脑未接受手机的同步基线（可能已为此设备建立过基线，或基线尚未在电脑审阅导出）。本机文件已保留；请先在手机完成一次同步，或在电脑完成一次同步后再重试，不要反复发送大包。")
    }
}

func strictJSONBool(_ value: Any?) -> Bool? {
    guard let num = value as? NSNumber else { return nil }
    guard CFGetTypeID(num) == CFBooleanGetTypeID() else { return nil }
    return num.boolValue
}

func peerSeedDecision(
    seeded: Bool?,
    alreadySeededFlag: Bool,
    seedReason: String?,
    readRemoteIncomingHead: () throws -> String?
) rethrows -> PeerSeedDecision {
    if let native = PeerNativeStateMachine.seedDecision(
        seeded: seeded,
        alreadySeeded: alreadySeededFlag,
        reason: seedReason
    ) {
        switch native.action {
        case "proceed":
            return .proceed
        case "refuse":
            return .refused(native.reason)
        case "probe_incoming_ref":
            return try readRemoteIncomingHead() != nil ? .proceed : .refused(nil)
        default:
            break
        }
    }
    if seeded == true { return .proceed }
    let trimmed = seedReason?.trimmingCharacters(in: .whitespacesAndNewlines)
    let reason = (trimmed?.isEmpty == false) ? trimmed : nil
    if seeded == nil {
        return .refused(reason == "already_seeded" ? nil : reason)
    }
    if alreadySeededFlag || reason == "already_seeded" {
        return .proceed
    }
    if let reason {
        return .refused(reason)
    }
    return try readRemoteIncomingHead() != nil ? .proceed : .refused(nil)
}

func parsePeerIncomingMainRef(status: Int, body: String) throws -> String? {
    if let native = PeerNativeStateMachine.parseIncomingMainRef(status: status, body: body) {
        return try native.get()
    }
    if status == 404 { return nil }
    if status == 401 { throw LocalError.message("Device is not authorized") }
    guard status == 200 else { throw LocalError.message(tr("设备连接失败（{0}）", status)) }
    var bytes = Array(body.utf8)
    guard bytes.count <= 66 else { return nil }
    if bytes.count >= 2 && bytes[bytes.count - 2] == 13 && bytes[bytes.count - 1] == 10 {
        bytes.removeLast(2)
    } else if bytes.count >= 1 && bytes[bytes.count - 1] == 10 {
        bytes.removeLast(1)
    }
    guard bytes.count == 64,
          bytes.allSatisfy({ ($0 >= 0x30 && $0 <= 0x39) || ($0 >= 0x61 && $0 <= 0x66) }) else {
        return nil
    }
    return String(decoding: bytes, as: UTF8.self)
}

enum PeerNativeStateMachine {
    private static let root = URL(fileURLWithPath: "/")

    private static func call(_ operation: String, _ params: [String: Any]) -> [String: Any]? {
        try? Runtime.call(root, "peer:" + operation, params) as? [String: Any]
    }

    private static func dateToMs(_ date: Date?) -> Any {
        guard let date else { return NSNull() }
        return Int64((date.timeIntervalSince1970 * 1000.0).rounded())
    }

    private static func msToDate(_ value: Any?) -> Date? {
        guard let num = value as? NSNumber, CFGetTypeID(num) != CFBooleanGetTypeID() else { return nil }
        return Date(timeIntervalSince1970: Double(num.int64Value) / 1000.0)
    }

    private static func encodeStatus(_ status: PeerSpaceSyncStatus?) -> Any {
        guard let status else { return NSNull() }
        return [
            "lastAttemptAtMs": dateToMs(status.lastAttemptAt),
            "lastSuccessAtMs": dateToMs(status.lastSuccessAt),
            "pendingUpload": status.pendingUpload,
            "state": status.state.wireId,
            "attentionReason": status.attentionReason?.wireId ?? NSNull(),
            "detail": status.detail ?? NSNull(),
            "consecutiveFailures": status.consecutiveFailures,
            "nextRetryAtMs": dateToMs(status.nextRetryAt),
        ] as [String: Any]
    }

    private static func decodeStatus(_ raw: [String: Any]) -> PeerSpaceSyncStatus? {
        guard let stateWire = raw["state"] as? String,
              let state = PeerSpaceSyncState(wireId: stateWire) else { return nil }
        let attention = (raw["attentionReason"] as? String).flatMap(PeerAttentionReason.init(wireId:))
        let failures = (raw["consecutiveFailures"] as? NSNumber)?.intValue ?? 0
        return PeerSpaceSyncStatus(
            lastAttemptAt: msToDate(raw["lastAttemptAtMs"]),
            lastSuccessAt: msToDate(raw["lastSuccessAtMs"]),
            pendingUpload: strictJSONBool(raw["pendingUpload"]) ?? false,
            state: state,
            attentionReason: attention,
            detail: raw["detail"] as? String,
            consecutiveFailures: failures,
            nextRetryAt: msToDate(raw["nextRetryAtMs"])
        )
    }

    static func seedDecision(seeded: Bool?, alreadySeeded: Bool, reason: String?) -> (action: String, reason: String?)? {
        let params: [String: Any] = [
            "seeded": seeded ?? NSNull(),
            "alreadySeeded": alreadySeeded,
            "reason": reason ?? NSNull(),
        ]
        guard let res = call("seedDecision", params),
              let action = res["action"] as? String else { return nil }
        return (action, res["reason"] as? String)
    }

    static func parseIncomingMainRef(status: Int, body: String) -> Result<String?, Error>? {
        guard let res = call("parseIncomingMainRef", ["status": status, "body": body]),
              let ok = strictJSONBool(res["ok"]) else { return nil }
        if ok {
            return .success(res["ref"] as? String)
        }
        if res["errorKind"] as? String == "unauthorized" {
            return .failure(LocalError.message("Device is not authorized"))
        }
        let code = (res["status"] as? NSNumber)?.intValue ?? status
        return .failure(LocalError.message(tr("设备连接失败（{0}）", code)))
    }

    static func backoffMillis(consecutiveFailures: Int) -> Int64? {
        guard let res = call("backoffMillis", ["consecutiveFailures": max(0, consecutiveFailures)]),
              let num = res["backoffMs"] as? NSNumber,
              CFGetTypeID(num) != CFBooleanGetTypeID() else { return nil }
        return num.int64Value
    }

    static func shouldAttemptAutoReceive(status: PeerSpaceSyncStatus, now: Date = Date()) -> Bool? {
        let params: [String: Any] = [
            "state": status.state.wireId,
            "attentionReason": status.attentionReason?.wireId ?? NSNull(),
            "nextRetryAtMs": dateToMs(status.nextRetryAt),
            "nowMs": dateToMs(now),
        ]
        guard let res = call("shouldAttemptAutoReceive", params) else { return nil }
        return strictJSONBool(res["allowed"])
    }

    static func transitionAutoOutcome(
        previous: PeerSpaceSyncStatus?,
        outcome: PeerAutoPullOutcome,
        now: Date = Date()
    ) -> PeerSpaceSyncStatus? {
        var params: [String: Any] = [
            "previous": encodeStatus(previous),
            "nowMs": dateToMs(now),
        ]
        switch outcome {
        case .updated:
            params["outcome"] = "updated"
        case .unchanged:
            params["outcome"] = "unchanged"
        case .skipped(let reason):
            params["outcome"] = "skipped"
            switch reason {
            case .notInitialized: params["skipReason"] = "uninitialized"
            case .drafts: params["skipReason"] = "drafts"
            case .editorOpen: params["skipReason"] = "editor_open"
            case .peerChanged: params["skipReason"] = "peer_changed"
            case .localChanges: params["skipReason"] = "local_changes"
            case .diverged: params["skipReason"] = "diverged"
            case .incompatibleGateway: params["skipReason"] = "incompatible_gateway"
            case .cancelled: params["skipReason"] = "cancelled"
            }
        case .failed(let reason, let detail):
            params["outcome"] = "failed"
            params["detail"] = detail
            switch reason {
            case .revoked: params["failureKind"] = "revoked"
            case .spaceClosed: params["failureKind"] = "space_closed"
            case .offline: params["failureKind"] = "offline"
            case .other: params["failureKind"] = "other"
            }
        }
        guard let res = call("transitionAutoOutcome", params) else { return nil }
        return decodeStatus(res)
    }

    static func transitionManualResult(
        previous: PeerSpaceSyncStatus?,
        ok: Bool,
        errorKind: String? = nil,
        detail: String? = nil,
        now: Date = Date()
    ) -> PeerSpaceSyncStatus? {
        var params: [String: Any] = [
            "previous": encodeStatus(previous),
            "ok": ok,
            "nowMs": dateToMs(now),
        ]
        if let errorKind { params["errorKind"] = errorKind }
        if let detail { params["detail"] = detail }
        guard let res = call("transitionManualResult", params) else { return nil }
        return decodeStatus(res)
    }

    static func resolveStage(current: String, downloadPlanned: Bool) -> (stage: PeerSyncStage, label: String, activity: String)? {
        let params: [String: Any] = [
            "current": current,
            "downloadPlanned": downloadPlanned,
        ]
        guard let res = call("resolveStage", params),
              let wire = res["stage"] as? String,
              let stage = PeerSyncStage(rawValue: wire),
              let label = res["label"] as? String,
              let activity = res["activity"] as? String else { return nil }
        return (stage, label, activity)
    }

    static func classifyError(message: String, status: Int? = nil) -> String? {
        var params: [String: Any] = ["message": message]
        if let status { params["status"] = status }
        guard let res = call("classifyError", params) else { return nil }
        return res["kind"] as? String
    }
}

func formatPeerMiB(_ bytes: Int64) -> String {
    let clamped = max(0, bytes)
    if clamped < 1024 * 1024 {
        return "\((clamped + 512) / 1024) KiB"
    }
    return "\(clamped / (1024 * 1024)) MiB"
}

func peerPublishTooLargeMessage(_ sentBytes: Int64) -> String {
    if sentBytes > 0 {
        return tr("发送包约 {0}，超过电脑单次接收上限（256 MiB）。本机文件已保留，请减小本次同步内容后重试；分片续传将在后续版本提供。", formatPeerMiB(sentBytes))
    }
    return tr("发送包超过电脑单次接收上限（256 MiB）。本机文件已保留，请减小本次同步内容后重试；分片续传将在后续版本提供。")
}

func peerConflictReviewMessage(computerName: String, spaceName: String?) -> String {
    let computer = computerName.trimmingCharacters(in: .whitespacesAndNewlines)
    let trimmedSpace = spaceName?.trimmingCharacters(in: .whitespacesAndNewlines)
    if let trimmedSpace, !trimmedSpace.isEmpty {
        if !computer.isEmpty {
            return tr("双方版本已保留（本机文件已保留）。请到电脑「{0}」打开「{1}」的「同步」处理冲突，完成后回到手机点击「同步」。", computer, trimmedSpace)
        }
        return tr("双方版本已保留（本机文件已保留）。请到电脑打开「{0}」的「同步」处理冲突，完成后回到手机点击「同步」。", trimmedSpace)
    }
    if !computer.isEmpty {
        return tr("双方版本已保留（本机文件已保留）。请到电脑「{0}」的「同步」处理冲突，完成后回到手机点击「同步」。", computer)
    }
    return tr("双方版本已保留（本机文件已保留）。请到电脑的「同步」处理冲突，完成后回到手机点击「同步」。")
}

func peerNeedsMergeMessage(computerName: String, spaceName: String?) -> String {
    let computer = computerName.trimmingCharacters(in: .whitespacesAndNewlines)
    let trimmedSpace = spaceName?.trimmingCharacters(in: .whitespacesAndNewlines)
    if let trimmedSpace, !trimmedSpace.isEmpty {
        if !computer.isEmpty {
            return tr("电脑「{0}」上的「{1}」有新变化，本机文件已保留。请重新同步；如仍有冲突，请到电脑处理冲突。", computer, trimmedSpace)
        }
        return tr("电脑上的「{0}」有新变化，本机文件已保留。请重新同步；如仍有冲突，请到电脑处理冲突。", trimmedSpace)
    }
    if !computer.isEmpty {
        return tr("电脑「{0}」版本有新变化，本机文件已保留。请重新同步；如仍有冲突，请到电脑处理冲突。", computer)
    }
    return tr("电脑版本有新变化，本机文件已保留。请重新同步；如仍有冲突，请到电脑处理冲突。")
}

struct PeerTransferMetrics: Equatable {
    var receivedBytes: Int64 = 0
    var sentBytes: Int64 = 0
}

func classifyPeerError(_ error: Error, sentBytes: Int64 = 0) -> Error {
    let message = error.localizedDescription
    let lower = message.lowercased()
    if message.contains("413") || lower.contains("request too large") ||
        lower.contains("exceeds 256") || lower.contains("too large") {
        return LocalError.message(peerPublishTooLargeMessage(sentBytes))
    }
    if lower.contains("pairing code expired") {
        return LocalError.message(tr("配对码已过期。请在电脑上生成新的配对码后，再用手机扫描重试。"))
    }
    if lower.contains("space is closed") {
        return LocalError.message(tr("电脑已关闭此 Space。请在电脑重新打开此 Space 并开启设备同步，再从手机重试。本机文件已保留。"))
    }
    if lower.contains("device is not authorized") || lower.contains("not authorized") {
        return LocalError.message(tr("电脑尚未授权此手机同步此 Space。请在电脑确认设备仍在已配对列表且此 Space 已开放同步；必要时用电脑上的新配对码重新配对。"))
    }
    return error
}

func isPeerCancelledError(_ error: Error) -> Bool {
    if let urlError = error as? URLError, urlError.code == .cancelled { return true }
    let nsError = error as NSError
    if nsError.domain == NSURLErrorDomain && nsError.code == NSURLErrorCancelled { return true }
    return error.localizedDescription == tr("已停止")
}

func isPeerUnauthorizedError(_ error: Error) -> Bool {
    let message = error.localizedDescription
    let lower = message.lowercased()
    return lower.contains("device is not authorized") ||
        lower.contains("not authorized") ||
        message.contains("电脑尚未授权此手机")
}

func isPeerSpaceClosedError(_ error: Error) -> Bool {
    let message = error.localizedDescription
    let lower = message.lowercased()
    return lower.contains("space is closed") ||
        message.contains("电脑已关闭此 Space")
}

enum PeerAutoSkipReason: String, Equatable {
    case notInitialized
    case drafts
    case editorOpen
    case peerChanged
    case localChanges
    case diverged
    case incompatibleGateway
    case cancelled
}

enum PeerAutoFailureReason: String, Equatable {
    case revoked
    case spaceClosed
    case offline
    case other
}

enum PeerAutoPullOutcome: Equatable {
    case updated
    case unchanged
    case skipped(PeerAutoSkipReason)
    case failed(PeerAutoFailureReason, String)

    var legacyStatus: String {
        switch self {
        case .updated: return "updated"
        case .unchanged: return "unchanged"
        case .skipped: return "skipped"
        case .failed: return "failed"
        }
    }
}

/// A loopback-only byte tunnel keeps credentials and Graft traffic inside pinned TLS.
/// Neither Bonjour metadata nor an IP address grants trust.
final class PeerTunnel {
    private let acceptQueue = DispatchQueue(label: "space.eidos.ios.peer.accept", qos: .userInitiated)
    private let stateLock = NSLock()
    private let slots = DispatchSemaphore(value: 12)
    private let listener: NWListener
    private var connections: [UUID: (NWConnection, NWConnection)] = [:]
    private var isClosed = false
    private var remoteConnectFailed = false
    private var port: UInt16 = 0
    private let onTransfer: (Int64, Int64) -> Void
    private var received: Int64 = 0
    private var sent: Int64 = 0
    private var reported = Date.distantPast
    var remoteURL: String { "graft+http://127.0.0.1:\(port)/peer/space" }
    var baseURL: String { "http://127.0.0.1:\(port)" }
    var hadRemoteConnectFailure: Bool {
        stateLock.lock()
        defer { stateLock.unlock() }
        return remoteConnectFailed
    }
    var sentBytes: Int64 {
        stateLock.lock()
        defer { stateLock.unlock() }
        return sent
    }
    var receivedBytes: Int64 {
        stateLock.lock()
        defer { stateLock.unlock() }
        return received
    }

    static func address(_ text: String) throws -> (String, UInt16) {
        guard let url = URLComponents(string: text), url.scheme == "https", let host = url.host,
              let port = url.port, (1...65535).contains(port), url.user == nil, url.password == nil,
              url.query == nil, url.fragment == nil, url.path.isEmpty else { throw LocalError.message(tr("无效设备地址")) }
        return (host, UInt16(port))
    }
    static func endpoint(_ text: String) throws -> (String, UInt16) {
        let (host, port) = try address(text)
        let parts = host.split(separator: ".", omittingEmptySubsequences: false)
        guard parts.count == 4, parts.allSatisfy({ part in
            !part.isEmpty && part.allSatisfy { $0 >= "0" && $0 <= "9" } &&
                (part.count == 1 || part.first != "0") && UInt8(part) != nil
        }) else { throw LocalError.message(tr("设备同步仅支持局域网 IPv4 地址")) }
        guard let first = UInt8(parts[0]), (1...223).contains(first) else { throw LocalError.message(tr("设备同步仅支持局域网 IPv4 地址")) }
        return (host, port)
    }

    init(url: String, fingerprint: String, onTransfer: @escaping (Int64, Int64) -> Void = { _, _ in }) throws {
        self.onTransfer = onTransfer
        let (host, remotePort) = try Self.endpoint(url)
        let localTcp = NWProtocolTCP.Options()
        localTcp.noDelay = true
        let parameters = NWParameters(tls: nil, tcp: localTcp)
        parameters.requiredLocalEndpoint = .hostPort(host: "127.0.0.1", port: .any)
        listener = try NWListener(using: parameters)
        let ready = DispatchSemaphore(value: 0)
        var failure: Error?
        listener.stateUpdateHandler = { [weak self] state in
            switch state {
            case .ready: self?.port = self?.listener.port?.rawValue ?? 0; ready.signal()
            case .failed(let error): failure = error; ready.signal()
            default: break
            }
        }
        listener.newConnectionHandler = { [weak self] local in
            guard let self else { local.cancel(); return }
            self.slots.wait()
            self.stateLock.lock()
            let stopped = self.isClosed
            self.stateLock.unlock()
            if stopped {
                local.cancel()
                self.slots.signal()
                return
            }
            let connQueue = DispatchQueue(label: "space.eidos.ios.peer.conn", qos: .userInitiated)
            let tls = NWProtocolTLS.Options()
            sec_protocol_options_set_min_tls_protocol_version(tls.securityProtocolOptions, .TLSv12)
            sec_protocol_options_set_verify_block(tls.securityProtocolOptions, { _, trust, complete in
                let value = sec_trust_copy_ref(trust).takeRetainedValue()
                guard let chain = SecTrustCopyCertificateChain(value) as? [SecCertificate], let certificate = chain.first else { complete(false); return }
                let digest = SHA256.hash(data: SecCertificateCopyData(certificate) as Data).map { String(format: "%02x", $0) }.joined()
                guard digest == fingerprint else { complete(false); return }
                SecTrustSetPolicies(value, SecPolicyCreateBasicX509())
                SecTrustSetAnchorCertificates(value, [certificate] as CFArray)
                SecTrustSetAnchorCertificatesOnly(value, true)
                complete(SecTrustEvaluateWithError(value, nil))
            }, connQueue)
            let remoteTcp = NWProtocolTCP.Options()
            remoteTcp.noDelay = true
            remoteTcp.enableKeepalive = true
            remoteTcp.keepaliveIdle = 30
            let remote = NWConnection(host: NWEndpoint.Host(host), port: NWEndpoint.Port(rawValue: remotePort)!, using: NWParameters(tls: tls, tcp: remoteTcp))
            let id = UUID()
            self.stateLock.lock()
            if self.isClosed {
                self.stateLock.unlock()
                local.cancel()
                remote.cancel()
                self.slots.signal()
                return
            }
            self.connections[id] = (local, remote)
            self.stateLock.unlock()

            let closeLock = NSLock()
            var released = false
            let closeConn = { [weak self] in
                closeLock.lock()
                let shouldRelease = !released
                released = true
                closeLock.unlock()
                guard shouldRelease else { return }
                local.cancel()
                remote.cancel()
                if let self {
                    self.stateLock.lock()
                    let removed = self.connections.removeValue(forKey: id)
                    self.stateLock.unlock()
                    if removed != nil { self.slots.signal() }
                }
            }
            local.stateUpdateHandler = { state in
                if case .failed = state { closeConn() }
                else if case .cancelled = state { closeConn() }
            }
            var remoteReady = false
            remote.stateUpdateHandler = { [weak self] state in
                switch state {
                case .failed:
                    if !remoteReady, let self {
                        self.stateLock.lock()
                        if !self.isClosed { self.remoteConnectFailed = true }
                        self.stateLock.unlock()
                    }
                    closeConn()
                case .cancelled:
                    closeConn()
                case .ready:
                    remoteReady = true
                    self?.pipe(local, remote, sending: true, close: closeConn)
                    self?.pipe(remote, local, sending: false, close: closeConn)
                default: break
                }
            }
            local.start(queue: connQueue)
            remote.start(queue: connQueue)
        }
        listener.start(queue: acceptQueue)
        guard ready.wait(timeout: .now() + 10) == .success, port != 0 else { listener.cancel(); throw failure ?? LocalError.message(tr("无法建立设备连接")) }
    }
    private func pipe(_ source: NWConnection, _ destination: NWConnection, sending: Bool, close: @escaping () -> Void) {
        source.receive(minimumIncompleteLength: 1, maximumLength: 262144) { [weak self] data, _, ended, error in
            if error != nil { close(); return }
            if let self, let data {
                var snapshot: (Int64, Int64)?
                self.stateLock.lock()
                if sending { self.sent += Int64(data.count) } else { self.received += Int64(data.count) }
                let now = Date()
                if now.timeIntervalSince(self.reported) >= 0.25 {
                    self.reported = now
                    snapshot = (self.received, self.sent)
                }
                self.stateLock.unlock()
                if let snapshot { self.onTransfer(snapshot.0, snapshot.1) }
            }
            destination.send(content: data, isComplete: ended, completion: .contentProcessed { error in
                if error != nil || ended { close() } else { self?.pipe(source, destination, sending: sending, close: close) }
            })
        }
    }
    func close() {
        stateLock.lock()
        if isClosed {
            stateLock.unlock()
            return
        }
        isClosed = true
        let active = connections
        connections.removeAll()
        let rx = received
        let tx = sent
        stateLock.unlock()
        onTransfer(rx, tx)
        listener.cancel()
        // Removing an entry transfers its slot to this close path. Cancellation callbacks
        // may arrive after deinit, so return each slot before releasing the semaphore.
        for (local, remote) in active.values {
            local.cancel()
            remote.cancel()
            slots.signal()
        }
    }
    deinit { close() }

    func call(_ route: String, token: String, body: [String: Any] = [:], timeout: TimeInterval = 120, cancellation: String? = Runtime.cancellation) throws -> [String: Any] {
        var request = URLRequest(url: URL(string: baseURL + route)!)
        request.httpMethod = "POST"; request.timeoutInterval = timeout
        request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = try JSONSerialization.data(withJSONObject: body)
        return try SyncHTTP.request(request, cancellation: cancellation)
    }

    func readIncomingMainRef(token: String, timeout: TimeInterval = 10, cancellation: String? = Runtime.cancellation) throws -> String? {
        var request = URLRequest(url: URL(string: baseURL + "/peer/incoming/raw/refs/heads/main")!)
        request.httpMethod = "GET"
        request.timeoutInterval = timeout
        request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        request.setValue("1", forHTTPHeaderField: "Graft-Protocol")
        let (status, data) = try SyncHTTP.rawRequest(request, cancellation: cancellation, maxBytes: 66)
        if status != 200 {
            return try parsePeerIncomingMainRef(status: status, body: "")
        }
        if data.count > 66 { return nil }
        return try parsePeerIncomingMainRef(status: status, body: String(decoding: data, as: UTF8.self))
    }
}

final class SyncHTTP: NSObject, URLSessionTaskDelegate {
    private final class RawDataDelegate: NSObject, URLSessionDataDelegate {
        private let maxBytes: Int
        private let done: DispatchSemaphore
        private let lock = NSLock()
        private var statusCode: Int?
        private var buffer = Data()
        private var exceeded = false
        private(set) var outcome: Result<(status: Int, data: Data), Error> = .failure(LocalError.message(tr("请求超时")))

        init(maxBytes: Int, done: DispatchSemaphore) {
            self.maxBytes = maxBytes
            self.done = done
        }

        func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
            completionHandler(nil)
        }

        func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive response: URLResponse, completionHandler: @escaping (URLSession.ResponseDisposition) -> Void) {
            guard let http = response as? HTTPURLResponse else {
                lock.lock()
                outcome = .failure(LocalError.message(tr("服务响应无效")))
                lock.unlock()
                completionHandler(.cancel)
                return
            }
            lock.lock()
            statusCode = http.statusCode
            lock.unlock()
            completionHandler(.allow)
        }

        func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
            lock.lock()
            let remaining = (maxBytes + 1) - buffer.count
            if remaining > 0 {
                buffer.append(data.prefix(remaining))
            }
            let shouldCancel = buffer.count > maxBytes
            if shouldCancel { exceeded = true }
            lock.unlock()
            if shouldCancel {
                dataTask.cancel()
            }
        }

        func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
            defer { done.signal() }
            lock.lock()
            let status = statusCode
            let data = buffer
            let didExceed = exceeded
            lock.unlock()
            if didExceed, let status {
                outcome = .success((status: status, data: data))
                return
            }
            if let error {
                outcome = .failure(error)
                return
            }
            guard let status else {
                outcome = .failure(LocalError.message(tr("服务响应无效")))
                return
            }
            outcome = .success((status: status, data: data))
        }
    }

    private static let lock = NSLock()
    private static var sessions: [UUID: (String, URLSession)] = [:]
    private static var stopped = Set<String>()
    static func begin(_ identity: String) { lock.lock(); stopped.remove(identity); lock.unlock() }
    static func cancel(_ identity: String) {
        lock.lock(); stopped.insert(identity)
        let active = sessions.values.filter { $0.0 == identity }.map { $0.1 }
        lock.unlock()
        active.forEach { $0.invalidateAndCancel() }
    }
    static func end(_ identity: String) { lock.lock(); stopped.remove(identity); lock.unlock() }
    static func checkCancellation(_ identity: String?) throws {
        guard let identity else { return }
        lock.lock(); let cancelled = stopped.contains(identity); lock.unlock()
        if cancelled { throw URLError(.cancelled) }
    }
    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) { completionHandler(nil) }
    static func rawRequest(_ request: URLRequest, cancellation: String? = Runtime.cancellation, maxBytes: Int = 4 * 1024 * 1024) throws -> (status: Int, data: Data) {
        let done = DispatchSemaphore(value: 0)
        let delegate = RawDataDelegate(maxBytes: maxBytes, done: done)
        let session = URLSession(configuration: .ephemeral, delegate: delegate, delegateQueue: nil)
        let id = UUID()
        if let cancellation {
            lock.lock()
            if stopped.contains(cancellation) {
                lock.unlock()
                session.invalidateAndCancel()
                throw URLError(.cancelled)
            }
            sessions[id] = (cancellation, session)
            lock.unlock()
        }
        defer {
            lock.lock()
            sessions.removeValue(forKey: id)
            lock.unlock()
            session.invalidateAndCancel()
        }
        session.dataTask(with: request).resume()
        guard done.wait(timeout: .now() + request.timeoutInterval + 5) == .success else {
            throw LocalError.message(tr("请求超时"))
        }
        return try delegate.outcome.get()
    }
    static func request(_ request: URLRequest, cancellation: String? = Runtime.cancellation, probe: Bool = false) throws -> [String: Any] {
        let done = DispatchSemaphore(value: 0)
        var outcome: Result<[String: Any], Error> = .failure(LocalError.message(tr("请求超时")))
        let session = URLSession(configuration: .ephemeral, delegate: SyncHTTP(), delegateQueue: nil)
        let id = UUID()
        if let cancellation {
            lock.lock()
            if stopped.contains(cancellation) { lock.unlock(); session.invalidateAndCancel(); throw LocalError.message(tr("已停止")) }
            sessions[id] = (cancellation, session); lock.unlock()
        }
        defer { lock.lock(); sessions.removeValue(forKey: id); lock.unlock(); session.invalidateAndCancel() }
        session.dataTask(with: request) { data, response, error in
            defer { done.signal() }
            do {
                if let error { throw error }
                guard let response = response as? HTTPURLResponse else { throw LocalError.message(tr("服务响应无效")) }
                if probe {
                    guard !(300...399).contains(response.statusCode) else { throw LocalError.message(tr("服务响应无效")) }
                    outcome = .success([:]); return
                }
                let parsed = data.flatMap { $0.count <= 4 * 1024 * 1024 ? (try? JSONSerialization.jsonObject(with: $0) as? [String: Any]) : nil }
                guard (200...299).contains(response.statusCode) else {
                    let serverError = parsed?["error"] as? String
                    if response.statusCode == 413 {
                        throw LocalError.message("413 " + (serverError ?? "Request too large"))
                    }
                    if response.statusCode == 401 {
                        throw LocalError.message(serverError ?? "Device is not authorized")
                    }
                    throw LocalError.message(serverError ?? tr("服务请求失败（{0}）", response.statusCode))
                }
                guard let value = parsed else { throw LocalError.message(tr("服务响应无效")) }
                outcome = .success(value)
            } catch { outcome = .failure(error) }
        }.resume()
        guard done.wait(timeout: .now() + request.timeoutInterval + 5) == .success else { throw LocalError.message(tr("请求超时")) }
        return try outcome.get()
    }
}

enum PeerEndpointCache {
    private struct Entry {
        let profile: PeerProfile
        let spaces: [PeerProfile]
        let verifiedAt: Date
    }
    private static let lock = NSLock()
    private static var entries: [String: Entry] = [:]
    private static let ttl: TimeInterval = 15

    static func record(_ profile: PeerProfile, spaces: [PeerProfile]) {
        lock.lock()
        entries[profile.fingerprint] = Entry(profile: profile, spaces: spaces, verifiedAt: Date())
        lock.unlock()
    }

    static func invalidate(_ fingerprint: String) {
        lock.lock()
        entries.removeValue(forKey: fingerprint)
        lock.unlock()
    }

    static func cached(fingerprint: String, space: String?) -> (profile: PeerProfile, spaces: [PeerProfile])? {
        lock.lock()
        defer { lock.unlock() }
        guard let entry = entries[fingerprint], Date().timeIntervalSince(entry.verifiedAt) < ttl else {
            return nil
        }
        guard let space else { return (entry.profile, entry.spaces) }
        guard let match = entry.spaces.first(where: { $0.space == space }) else { return nil }
        return (match, entry.spaces)
    }
}

enum PeerSync {
    static func saveDevice(_ profile: PeerProfile) throws {
        try DeviceSecrets.save("peer-device:" + profile.fingerprint, data: JSONEncoder().encode(profile))
        var fingerprints = UserDefaults.standard.stringArray(forKey: "peer-devices") ?? []
        if !fingerprints.contains(profile.fingerprint) { fingerprints.append(profile.fingerprint) }
        UserDefaults.standard.set(fingerprints, forKey: "peer-devices")
    }
    static func pairedDevices() throws -> [PeerProfile] {
        let catalog = try SpaceCatalog()
        var devices = try (UserDefaults.standard.stringArray(forKey: "peer-devices") ?? []).compactMap { fingerprint in
            try DeviceSecrets.load("peer-device:" + fingerprint).map { try JSONDecoder().decode(PeerProfile.self, from: $0) }
        }
        for entry in catalog.spaces {
            if let profile = try load(LocalSpace(root: catalog.root(entry))),
               !devices.contains(where: { $0.fingerprint == profile.fingerprint }) { devices.append(profile); try saveDevice(profile) }
        }
        return devices
    }
    static func forgetDevice(_ fingerprint: String, catalog supplied: SpaceCatalog? = nil) throws {
        let catalog = try supplied ?? SpaceCatalog()
        for entry in catalog.spaces {
            let space = try LocalSpace(root: catalog.root(entry))
            if try load(space)?.fingerprint == fingerprint { try DeviceSecrets.remove(key(space)) }
        }
        _ = try catalog.discardPendingPeerDownloads(fingerprint: fingerprint)
        try DeviceSecrets.remove("peer-device:" + fingerprint)
        UserDefaults.standard.set((UserDefaults.standard.stringArray(forKey: "peer-devices") ?? []).filter { $0 != fingerprint }, forKey: "peer-devices")
    }
    static func availableSpaces(_ device: PeerProfile, cancellation: String? = Runtime.cancellation, saveEndpoint: Bool = true, useCache: Bool = false) throws -> [PeerProfile] {
        let verified = try reconnectWithSpaces(device, requireSpace: false, cancellation: cancellation, useCache: useCache)
        try SyncHTTP.checkCancellation(cancellation)
        if saveEndpoint { try saveDevice(verified.profile) }
        return verified.spaces
    }
    private static func spaceProfiles(_ result: [String: Any], connected: PeerProfile) throws -> [PeerProfile] {
        return try (result["spaces"] as? [[String: Any]] ?? []).map { item in
            guard let id = item["id"] as? String, let url = item["url"] as? String else { throw LocalError.message(tr("电脑返回了无效 Space")) }
            _ = try PeerTunnel.endpoint(url)
            return PeerProfile(url: url, fingerprint: connected.fingerprint, token: connected.token, name: connected.name, space: id, spaceName: item["name"] as? String ?? id)
        }
    }
    static func key(_ space: LocalSpace) -> String { "peer:" + LocalSpace.storageIdentity(space.root) }
    static func downloadedProfile(_ space: LocalSpace, entry: SpaceEntry, catalog: SpaceCatalog, devices: [PeerProfile]) throws -> PeerProfile? {
        if let saved = try load(space) { return saved }
        // Reuse completed local data only after this computer is paired again.
        // The catalog carries identity, never the revoked connection credential.
        for device in devices {
            if let id = catalog.peerSpaceID(for: entry, fingerprint: device.fingerprint) {
                return PeerProfile(url: device.url, fingerprint: device.fingerprint, token: device.token,
                    name: device.name, space: id, spaceName: entry.name)
            }
        }
        return nil
    }
    static func load(_ space: LocalSpace) throws -> PeerProfile? {
        guard let data = try DeviceSecrets.load(key(space)) else { return nil }
        let profile = try JSONDecoder().decode(PeerProfile.self, from: data)
        if let device = try DeviceSecrets.load("peer-device:" + profile.fingerprint) {
            return PeerProfile(url: profile.url, fingerprint: profile.fingerprint, token: try JSONDecoder().decode(PeerProfile.self, from: device).token, name: profile.name, space: profile.space, spaceName: profile.spaceName)
        }
        return profile
    }
    static func download(_ profile: PeerProfile, catalog suppliedCatalog: SpaceCatalog? = nil, metrics: ((PeerTransferMetrics) -> Void)? = nil, progress: (String) -> Void) throws -> SpaceEntry {
        let catalog = try suppliedCatalog ?? SpaceCatalog()
        let entry = try catalog.preparePeer(profile)
        let destination = try LocalSpace(root: catalog.root(entry))
        defer { _ = try? Runtime.call(destination.root, "graft:close"); _ = try? Runtime.call(destination.root, "close") }
        try sync(destination, profile: profile, allowPublish: false, metrics: metrics, progress: progress)
        try finalizeDownload(destination, progress: progress)
        // Reload at registration so other locally created Spaces stay intact.
        try (suppliedCatalog ?? SpaceCatalog()).completePeer(profile, entry: entry)
        UserDefaults.standard.set(Date(), forKey: "peer-last-sync:" + LocalSpace.storageIdentity(destination.root))
        return entry
    }
    // Finalization checks paths only. File format and host capability checks
    // belong to opening a document, never the download's critical path.
    static func finalizeDownload(_ space: LocalSpace, progress: (String) -> Void) throws {
        progress(PeerSyncStage.finalizing.label)
        let enumerator = FileManager.default.enumerator(at: space.root, includingPropertiesForKeys: [.isSymbolicLinkKey], options: [.skipsHiddenFiles])
        while let file = enumerator?.nextObject() as? URL {
            try SyncHTTP.checkCancellation(Runtime.cancellation)
            let values = try file.resourceValues(forKeys: [.isSymbolicLinkKey])
            guard values.isSymbolicLink != true else { throw LocalError.message(tr("下载包含不支持的符号链接")) }
        }
        UserDefaults.standard.removeObject(forKey: "peer-download-unsupported:" + LocalSpace.storageIdentity(space.root))
    }
    static func downloadWarnings(_ space: LocalSpace) -> [String] {
        UserDefaults.standard.stringArray(forKey: "peer-download-unsupported:" + LocalSpace.storageIdentity(space.root)) ?? []
    }
    static func pullUpdates(_ space: LocalSpace, profile: PeerProfile, allowed: () -> Bool) throws -> String {
        switch pullUpdatesDetailed(space, profile: profile, allowed: allowed) {
        case .updated: return "updated"
        case .unchanged: return "unchanged"
        case .skipped: return "skipped"
        case .failed(_, let message): throw LocalError.message(message)
        }
    }

    static func pullUpdatesDetailed(_ space: LocalSpace, profile: PeerProfile, allowed: () -> Bool) -> PeerAutoPullOutcome {
        func checkSafety() -> PeerAutoSkipReason? {
            // A locked/unreadable recovery directory is unknown state, not clean.
            let recordDrafts = space.privateRoot.appendingPathComponent("RecordDrafts")
            for directory in [DraftStore.shared.root, recordDrafts] {
                do {
                    let entries = try FileManager.default.contentsOfDirectory(atPath: directory.path)
                    if directory == recordDrafts && !entries.isEmpty { return .drafts }
                } catch let error as NSError {
                    if error.domain != NSCocoaErrorDomain || error.code != NSFileReadNoSuchFileError { return .drafts }
                }
            }
            if DraftStore.shared.hasDraft(under: space.root) || RecordDraftStore.hasDraft(space) {
                return .drafts
            }
            if !allowed() { return .editorOpen }
            guard let saved = try? load(space),
                  saved.fingerprint == profile.fingerprint,
                  saved.space == profile.space,
                  saved.token == profile.token else { return .peerChanged }
            guard let catalog = try? SpaceCatalog(),
                  catalog.spaces.contains(where: {
                      LocalSpace.storageIdentity(catalog.root($0)) == LocalSpace.storageIdentity(space.root) &&
                          catalog.peerSpaceID(for: $0, fingerprint: profile.fingerprint) == profile.space
                  }) else { return .peerChanged }
            return nil
        }

        guard FileManager.default.fileExists(atPath: space.root.appendingPathComponent(".graft").path) else {
            return .skipped(.notInitialized)
        }
        if let skip = checkSafety() { return .skipped(skip) }

        let connected: PeerProfile
        do {
            connected = try reconnect(profile)
        } catch {
            if isPeerCancelledError(error) { return .skipped(.cancelled) }
            if isPeerUnauthorizedError(error) { return .failed(.revoked, error.localizedDescription) }
            if isPeerSpaceClosedError(error) { return .failed(.spaceClosed, error.localizedDescription) }
            return .failed(.offline, error.localizedDescription)
        }

        do {
            let tunnel = try PeerTunnel(url: connected.url, fingerprint: connected.fingerprint)
            defer { tunnel.close() }
            _ = try Runtime.call(space.root, "graft:peerConfigure", ["url": tunnel.remoteURL, "token": profile.token])
            let checked = try Runtime.call(space.root, "graft:peerAutoCheck") as? [String: Any] ?? [:]
            guard checked["outcome"] as? String == "ready", let expected = checked["expectedHead"] as? String else {
                let reason = checked["reason"] as? String
                switch reason {
                case "uninitialized": return .skipped(.notInitialized)
                case "diverged": return .skipped(.diverged)
                case "peer_changed": return .skipped(.peerChanged)
                default: return .skipped(.localChanges)
                }
            }
            let remote: [String: Any]
            do {
                remote = try tunnel.call("/updates", token: profile.token, timeout: 10)
            } catch {
                if isPeerCancelledError(error) { return .skipped(.cancelled) }
                if isPeerUnauthorizedError(error) { return .failed(.revoked, classifyPeerError(error).localizedDescription) }
                if isPeerSpaceClosedError(error) { return .failed(.spaceClosed, classifyPeerError(error).localizedDescription) }
                let msg = error.localizedDescription
                if msg.contains("404") || msg.lowercased().contains("not found") {
                    return .skipped(.incompatibleGateway)
                }
                if tunnel.hadRemoteConnectFailure || error is URLError {
                    return .failed(.offline, error.localizedDescription)
                }
                return .failed(.other, error.localizedDescription)
            }
            guard remote["protocol"] as? Int == 1 else { return .skipped(.incompatibleGateway) }
            guard remote["space"] as? String == profile.space else { return .skipped(.peerChanged) }
            guard let target = remote["head"] as? String, !target.isEmpty else { return .skipped(.incompatibleGateway) }
            if target == expected { return .unchanged }
            _ = try Runtime.call(space.root, "graft:peerFetch")
            try SyncHTTP.checkCancellation(Runtime.cancellation)
            return try PeerAutoSync.withCheckout {
                if let skip = checkSafety() { return .skipped(skip) }
                let result = try Runtime.call(space.root, "graft:peerAutoApply", ["expectedHead": expected, "expectedTarget": target]) as? [String: Any] ?? [:]
                let outcome = result["outcome"] as? String ?? "skipped"
                if outcome == "updated" { return .updated }
                if outcome == "unchanged" { return .unchanged }
                let reason = result["reason"] as? String
                switch reason {
                case "diverged": return .skipped(.diverged)
                case "peer_changed": return .skipped(.peerChanged)
                case "uninitialized": return .skipped(.notInitialized)
                default: return .skipped(.localChanges)
                }
            }
        } catch {
            if isPeerCancelledError(error) { return .skipped(.cancelled) }
            if isPeerUnauthorizedError(error) { return .failed(.revoked, classifyPeerError(error).localizedDescription) }
            if isPeerSpaceClosedError(error) { return .failed(.spaceClosed, classifyPeerError(error).localizedDescription) }
            if error is URLError || error is PeerEndpointUnreachableError {
                return .failed(.offline, error.localizedDescription)
            }
            return .failed(.other, error.localizedDescription)
        }
    }
    private static func isRetryableEndpointError(_ error: Error) -> Bool {
        if error is PeerEndpointUnreachableError { return true }
        if let urlError = error as? URLError {
            return urlError.code != .cancelled
        }
        return false
    }
    static func sync(_ space: LocalSpace, profile: PeerProfile, allowPublish: Bool = true, metrics: ((PeerTransferMetrics) -> Void)? = nil, progress: (String) -> Void) throws {
        guard try MergeReview.load(space) == nil else { throw LocalError.message(tr("请先完成或中止当前合并")) }
        let cached = PeerEndpointCache.cached(fingerprint: profile.fingerprint, space: profile.space)?.profile
        do {
            let activeProfile: PeerProfile
            if let cached {
                activeProfile = cached
            } else {
                progress(tr("正在查找已配对电脑"))
                activeProfile = try reconnect(profile)
            }
            try syncWithConnectedProfile(space, profile: activeProfile, allowPublish: allowPublish, metrics: metrics, progress: progress)
            _ = PeerSpaceSyncStatusStore.recordSuccess(for: space.root)
        } catch {
            if cached != nil && isRetryableEndpointError(error) {
                try SyncHTTP.checkCancellation(Runtime.cancellation)
                PeerEndpointCache.invalidate(profile.fingerprint)
                progress(tr("正在查找已配对电脑"))
                do {
                    let fresh = try reconnect(profile, useCache: false)
                    try syncWithConnectedProfile(space, profile: fresh, allowPublish: allowPublish, metrics: metrics, progress: progress)
                    _ = PeerSpaceSyncStatusStore.recordSuccess(for: space.root)
                    return
                } catch {
                    recordManualSyncFailure(error, for: space.root)
                    throw error
                }
            }
            recordManualSyncFailure(error, for: space.root)
            throw error
        }
    }
    private static func recordManualSyncFailure(_ error: Error, for root: URL) {
        guard !isPeerCancelledError(error) else { return }
        let message = error.localizedDescription
        if isPeerUnauthorizedError(error) {
            _ = PeerSpaceSyncStatusStore.recordAttention(for: root, reason: .revoked, detail: message)
        } else if isPeerSpaceClosedError(error) {
            _ = PeerSpaceSyncStatusStore.recordAttention(for: root, reason: .spaceClosed, detail: message)
        } else if message.contains("256 MiB") {
            _ = PeerSpaceSyncStatusStore.recordAttention(for: root, reason: .payloadTooLarge, detail: message)
        } else if message.contains("同步基线") || message.contains("基线") {
            _ = PeerSpaceSyncStatusStore.recordAttention(for: root, reason: .seedRefused, detail: message)
        } else if message.contains("请更新电脑端") {
            _ = PeerSpaceSyncStatusStore.recordAttention(for: root, reason: .incompatibleGateway, detail: message)
        } else if message.contains("处理冲突") || message.contains("电脑版本有新变化") {
            _ = PeerSpaceSyncStatusStore.recordAttention(for: root, reason: .diverged, detail: message)
        } else {
            _ = PeerSpaceSyncStatusStore.recordOfflineFailure(for: root, detail: message)
        }
    }
    private static func syncWithConnectedProfile(_ space: LocalSpace, profile: PeerProfile, allowPublish: Bool = true, metrics: ((PeerTransferMetrics) -> Void)? = nil, progress: (String) -> Void) throws {
        try DeviceSecrets.save(key(space), data: JSONEncoder().encode(profile))
        try saveDevice(profile)
        let tunnel = try PeerTunnel(url: profile.url, fingerprint: profile.fingerprint, onTransfer: Runtime.peerTransfer ?? { _, _ in })
        defer {
            metrics?(PeerTransferMetrics(receivedBytes: tunnel.receivedBytes, sentBytes: tunnel.sentBytes))
            tunnel.close()
        }
        // Saved remotes point at the previous tunnel's ephemeral loopback port.
        // Checkpoint and publish can hydrate history, so update it before either.
        _ = try Runtime.call(space.root, "graft:peerConfigure", ["url": tunnel.remoteURL, "token": profile.token])
        let check = try Runtime.call(space.root, "graft:peerSyncCheck") as? [String: Any] ?? [:]
        let hasHead = check["hasHead"] as? Bool ?? false
        let needsPublish = check["needsPublish"] as? Bool ?? hasHead
        let shouldPublish = allowPublish && needsPublish
        let localClean = check["clean"] as? Bool ?? false
        let localHead = check["currentHead"] as? String
        let peerHead = check["peerHead"] as? String
        if shouldPublish {
            progress(tr(PeerSyncStage.checkpointing.label)); _ = try Runtime.call(space.root, "graft:checkpoint")
            if let peerHead, peerHead.count == 64 {
                let seedResult: [String: Any]
                do {
                    seedResult = try tunnel.call("/incoming/seed", token: profile.token, body: ["baseHead": peerHead], timeout: 10)
                } catch {
                    if isPeerCancelledError(error) { throw error }
                    if tunnel.hadRemoteConnectFailure { throw PeerEndpointUnreachableError(underlying: error) }
                    throw classifyPeerError(error)
                }
                let decision = try peerSeedDecision(
                    seeded: strictJSONBool(seedResult["seeded"]),
                    alreadySeededFlag: strictJSONBool(seedResult["alreadySeeded"]) ?? false,
                    seedReason: seedResult["reason"] as? String,
                    readRemoteIncomingHead: {
                        do {
                            return try tunnel.readIncomingMainRef(token: profile.token, timeout: 10)
                        } catch {
                            if isPeerCancelledError(error) { throw error }
                            if tunnel.hadRemoteConnectFailure { throw PeerEndpointUnreachableError(underlying: error) }
                            throw classifyPeerError(error)
                        }
                    }
                )
                if case .refused(let reason) = decision {
                    throw LocalError.message(peerSeedRejectedMessage(reason))
                }
            }
            progress(PeerSyncStage.uploading.label)
            do {
                _ = try Runtime.call(space.root, "graft:peerPublish", ["url": tunnel.remoteURL.replacingOccurrences(of: "/peer/space", with: "/peer/incoming"), "token": profile.token])
            } catch {
                if isPeerCancelledError(error) { throw error }
                if tunnel.hadRemoteConnectFailure { throw PeerEndpointUnreachableError(underlying: error) }
                throw classifyPeerError(error, sentBytes: tunnel.sentBytes)
            }
        }
        progress(tr(PeerSyncStage.merging.label))
        let prepared: [String: Any]
        do {
            prepared = try tunnel.call("/sync", token: profile.token, body: ["incoming": shouldPublish])
        } catch {
            if isPeerCancelledError(error) { throw error }
            if tunnel.hadRemoteConnectFailure {
                throw PeerEndpointUnreachableError(underlying: error)
            }
            throw classifyPeerError(error, sentBytes: tunnel.sentBytes)
        }
        guard prepared["protocol"] as? Int == 2 else { throw LocalError.message(tr("请更新电脑端后再同步。本机文件已保留。")) }
        let resolvedSpaceName = (prepared["spaceName"] as? String)
            .flatMap { $0.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? nil : $0 } ?? profile.spaceName
        guard prepared["state"] as? String == "ready" else {
            throw LocalError.message(peerConflictReviewMessage(computerName: profile.name, spaceName: resolvedSpaceName))
        }
        if !shouldPublish && localClean, let localHead, !localHead.isEmpty, let remoteHead = prepared["head"] as? String, remoteHead == localHead {
            return
        }
        progress(PeerSyncStage.planningDownload.label)
        do {
            _ = try Runtime.call(space.root, "graft:peerFetch")
        } catch {
            if tunnel.hadRemoteConnectFailure { throw PeerEndpointUnreachableError(underlying: error) }
            throw error
        }
        progress(PeerSyncStage.applying.label)
        let result = try Runtime.call(space.root, "graft:peerFastForward") as? [String: Any] ?? [:]
        guard result["outcome"] as? String != "needs_merge" else {
            throw LocalError.message(peerNeedsMergeMessage(computerName: profile.name, spaceName: resolvedSpaceName))
        }
    }
    static func reconnect(_ profile: PeerProfile, requireSpace: Bool = true, useCache: Bool = true) throws -> PeerProfile {
        try reconnectWithSpaces(profile, requireSpace: requireSpace, cancellation: Runtime.cancellation, useCache: useCache).profile
    }
    private enum ReconnectProbeResult {
        case connected(PeerProfile, [PeerProfile])
        case unauthorized(Error)
        case spaceClosed
    }
    private static func reconnectWithSpaces(_ profile: PeerProfile, requireSpace: Bool, cancellation: String?, useCache: Bool = true) throws -> (profile: PeerProfile, spaces: [PeerProfile]) {
        if useCache, let hit = PeerEndpointCache.cached(fingerprint: profile.fingerprint, space: requireSpace ? profile.space : nil) {
            return hit
        }
        func verify(_ url: String, cancellation: String) throws -> ReconnectProbeResult? {
            try SyncHTTP.checkCancellation(cancellation)
            let tunnel: PeerTunnel
            do {
                tunnel = try PeerTunnel(url: url, fingerprint: profile.fingerprint)
            } catch {
                try SyncHTTP.checkCancellation(cancellation)
                return nil
            }
            defer { tunnel.close() }
            do {
                let result = try tunnel.call("/spaces", token: profile.token, timeout: 2, cancellation: cancellation)
                let connected = PeerProfile(url: url, fingerprint: profile.fingerprint, token: profile.token, name: profile.name, space: profile.space, spaceName: profile.spaceName)
                let spaces = try spaceProfiles(result, connected: connected)
                PeerEndpointCache.record(connected, spaces: spaces)
                if !requireSpace {
                    return .connected(connected, spaces)
                }
                guard let match = spaces.first(where: { $0.space == profile.space }) else {
                    return .spaceClosed
                }
                return .connected(match, spaces)
            } catch {
                try SyncHTTP.checkCancellation(cancellation)
                if !tunnel.hadRemoteConnectFailure && isPeerUnauthorizedError(error) {
                    return .unauthorized(error)
                }
                return nil
            }
        }
        var addresses = [profile.url]
        if let data = try DeviceSecrets.load("peer-device:" + profile.fingerprint) {
            let device = try JSONDecoder().decode(PeerProfile.self, from: data)
            if device.fingerprint == profile.fingerprint, device.url != profile.url { addresses.append(device.url) }
        }
        var probes: [(String) throws -> ReconnectProbeResult?] = addresses.map { url in
            { identity in try verify(url, cancellation: identity) }
        }
        probes.append { identity in
            try PeerDiscovery.find(profile, space: requireSpace ? profile.space : nil, cancellation: identity) { url in
                try verify(url, cancellation: identity)
            }
        }
        if let outcome = try PeerRace.first(cancellation: cancellation, probes: probes) {
            switch outcome {
            case .connected(let connected, let spaces):
                return (connected, spaces)
            case .unauthorized(let error):
                throw classifyPeerError(error)
            case .spaceClosed:
                throw classifyPeerError(LocalError.message("Space is closed"))
            }
        }
        throw LocalError.message(tr("未找到已配对电脑，请确认同一局域网且电脑已开启此 Space 的设备同步"))
    }
}
