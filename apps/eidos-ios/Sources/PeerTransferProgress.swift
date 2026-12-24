import Foundation

enum PeerSyncStage: String, CaseIterable, Equatable {
    case connecting = "connecting"
    case checkpointing = "checkpointing"
    case uploading = "uploading"
    case merging = "merging"
    case planningDownload = "planning_download"
    case downloading = "downloading"
    case applying = "applying"
    case finalizing = "finalizing"
    case refreshing = "refreshing"
    case completed = "completed"
    case review = "review"
    case failed = "failed"

    var wireId: String { rawValue }

    var label: String {
        switch self {
        case .connecting: return "正在寻找并连接电脑"
        case .checkpointing: return "保存本机版本"
        case .uploading: return "发送本机版本"
        case .merging: return "电脑正在合并版本"
        case .planningDownload: return "获取清单"
        case .downloading: return "下载数据"
        case .applying: return "写入文件"
        case .finalizing: return "正在完成下载"
        case .refreshing: return "正在刷新本地文件列表"
        case .completed: return "completed"
        case .review: return "review"
        case .failed: return "failed"
        }
    }

    var activity: String {
        switch self {
        case .completed: return "completed"
        case .review: return "review"
        case .failed: return "failed"
        default: return "syncing"
        }
    }

    init?(label: String) {
        if let byWireId = PeerSyncStage(rawValue: label) {
            self = byWireId
            return
        }
        switch label {
        case "正在寻找并连接电脑", "正在查找已配对电脑": self = .connecting
        case "保存本机版本", "保存本地版本": self = .checkpointing
        case "发送本机版本": self = .uploading
        case "电脑正在合并版本": self = .merging
        case "获取清单": self = .planningDownload
        case "下载数据": self = .downloading
        case "写入文件": self = .applying
        case "正在完成下载": self = .finalizing
        case "正在刷新本地文件列表": self = .refreshing
        default: return nil
        }
    }

    func resolveDownloadStage(planned: Bool) -> PeerSyncStage {
        guard self == .planningDownload || self == .downloading else { return self }
        return planned ? .downloading : .planningDownload
    }
}

struct PeerTransferProgress: Decodable {
    struct Transfer: Decodable {
        let transferred: Int64
        let total: Int64?
        var planned: Bool? = nil
        var fraction: Double? {
            guard planned == true, let total, total > 0 else { return nil }
            return min(1, max(0, Double(transferred) / Double(total)))
        }
    }
    let download: Transfer?
    let upload: Transfer?

    static func read(_ identity: String) -> Self? {
        guard let pointer = eidos_ios_transfer_progress(identity) else { return nil }
        defer { eidos_ios_free(pointer) }
        return try? JSONDecoder().decode(Self.self, from: Data(String(cString: pointer).utf8))
    }

    func transfer(for stage: String) -> Transfer? {
        switch PeerSyncStage(label: stage) {
        case .downloading: return download
        case .uploading: return upload
        default: return nil
        }
    }

    func stage(for current: String) -> String {
        guard let parsed = PeerSyncStage(label: current) else { return current }
        if let resolved = PeerNativeStateMachine.resolveStage(current: current, downloadPlanned: download?.planned == true) {
            return resolved.label
        }
        return parsed.resolveDownloadStage(planned: download?.planned == true).label
    }
}
