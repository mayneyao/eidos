import SwiftUI

private final class SyncCancellation: @unchecked Sendable {
    let id = UUID().uuidString
    private let lock = NSLock()
    private var stopped = false
    var cancelled: Bool { lock.lock(); defer { lock.unlock() }; return stopped }
    func cancel() { lock.lock(); stopped = true; lock.unlock(); SyncHTTP.cancel(id); _ = eidos_ios_cancellation(id, 1) }
}

enum PeerAvailability: Equatable {
    case online(Set<String>), revoked, offline
    var isOnline: Bool { if case .online = self { return true }; return false }
    var isRevoked: Bool { if case .revoked = self { return true }; return false }
    func canSync(_ space: String) -> Bool { if case .online(let spaces) = self { return spaces.contains(space) }; return false }
    func label(_ space: String? = nil) -> String {
        switch self {
        case .offline: return tr("暂不可连接 · 请确认同一 Wi-Fi，且电脑已开启设备同步")
        case .revoked: return tr("设备授权已失效 · 请在电脑生成新配对码并重新配对")
        case .online(let spaces):
            if let space, !spaces.contains(space) { return tr("设备在线 · 此 Space 尚未开放同步") }
            return tr("在线 · 可以同步")
        }
    }
}

func deviceSpaceList(_ fingerprint: String, available: [PeerProfile], downloaded: [PeerProfile]) -> [PeerProfile] {
    let saved = downloaded.filter { $0.fingerprint == fingerprint }
    return saved + available.filter { remote in
        remote.fingerprint == fingerprint && !saved.contains { local in local.space == remote.space }
    }
}

private struct DownloadedPeerSpace {
    let entry: SpaceEntry
    let profile: PeerProfile
    let root: URL
    let synced: Date?
    let unsupportedFiles: [String]
    let status: PeerSpaceSyncStatus?
}

struct SyncView: View {
    @Environment(\.scenePhase) private var scenePhase
    @StateObject private var peerPresence = PeerPresence()
    @State private var availabilityRefreshPending = false
    @AppStorage(AppLanguage.key, store: AppLanguage.defaults) private var appLanguage = "system"
    @Environment(\.locale) private var appLocale
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    let space: LocalSpace
    let onChange: () -> Void
    var embedded = false
    var onCreateSpace: () -> Void = {}
    var onDownloaded: (SpaceEntry) -> Void = { _ in }
    var onOpenSpace: (SpaceEntry) -> Void = { _ in }
    var spaceName = ""
    var scanRequest: Binding<Bool> = .constant(false)
    @Environment(\.dismiss) private var dismiss
    @State private var code = ""
    @State private var profile: PeerProfile?
    @State private var busy = false
    @State private var checking = false
    @State private var message = ""
    @State private var waitingComputer: String?
    @State private var error: String?
    @State private var merge: MergeReview?
    @State private var forget = false
    @State private var forgetComputer: PeerProfile?
    @State private var devices: [PeerProfile] = []
    @State private var downloaded: [DownloadedPeerSpace] = []
    @State private var selectedFingerprint = ""
    @AppStorage("sync-selected-device") private var lastDevice = ""
    @State private var showAll = false
    private var current: PeerProfile? {
        downloaded.first { $0.root.standardizedFileURL == space.root.standardizedFileURL }?.profile
    }
    @State private var choosingDevice = false
    @State private var historySpace: LocalSpace?
    private var selectedDevice: PeerProfile? {
        devices.first { $0.fingerprint == (selectedFingerprint.isEmpty ? (current?.fingerprint ?? lastDevice) : selectedFingerprint) } ?? devices.first
    }
    private var deviceSpaces: [PeerProfile] {
        guard let device = selectedDevice else { return [] }
        return deviceSpaceList(device.fingerprint, available: peerSpaces, downloaded: downloaded.map(\.profile))
    }
    private var focusedSpace: PeerProfile? {
        guard let current, current.fingerprint == selectedDevice?.fingerprint, !showAll else { return nil }
        return current
    }
    private var visibleSpaces: [PeerProfile] {
        if let focusedSpace { return [focusedSpace] }
        return deviceSpaces
    }
    @State private var availability: [String: PeerAvailability] = [:]
    @State private var availabilityCheck: SyncCancellation?
    @State private var peerSpaces: [PeerProfile] = []
    @State private var operation: SyncCancellation?
    @State private var enteringCode = false
    @State private var scanning = false
    @State private var addingComputer = false
    @State private var empty = false
    @State private var lastSynced: Date?
    @State private var history = false
    @State private var operationDevice: String?
    @State private var operationSpace: String?
    @State private var received: Int64 = 0
    @State private var sent: Int64 = 0
    @State private var transferRate: Double = 0
    @State private var lastRateBytes: Int64 = 0
    @State private var lastRateTime = Date.distantPast
    @State private var transfer: PeerTransferProgress?
    var body: some View {
        NavigationStack {
            List {
                if devices.isEmpty {
                    pairingIntro
                        .listRowInsets(EdgeInsets(top: 14, leading: 20, bottom: 10, trailing: 20))
                        .listRowSeparator(.hidden).disabled(busy)
                }
                if operationDevice == nil && (!message.isEmpty || error != nil) {
                    Section { operationStatus }.listRowSeparator(.hidden)
                }
                if let device = selectedDevice {
                    if availability[device.fingerprint]?.isRevoked == true {
                        Section {
                            VStack(alignment: .leading, spacing: 8) {
                                Text(tr("电脑已撤销此设备的同步授权。本机文件已保留，请在电脑生成新的配对码后重新配对。"))
                                    .font(.caption).foregroundStyle(.red)
                                HStack(spacing: 10) {
                                    Button(tr("扫描新配对码")) { scanning = true }
                                        .buttonStyle(.bordered).tint(.primary).disabled(busy)
                                    Button(tr("输入配对码")) { enteringCode = true }
                                        .buttonStyle(.bordered).tint(.primary).disabled(busy)
                                }
                            }.padding(.vertical, 6)
                        }
                    }
                    Section {
                        ForEach(visibleSpaces, id: \.space) { remote in
                            let local = downloaded.first { $0.profile.fingerprint == device.fingerprint && $0.profile.space == remote.space }
                            HStack(spacing: 12) {
                                Image(systemName: "folder").foregroundStyle(.secondary)
                                VStack(alignment: .leading, spacing: 5) {
                                    Text(local?.entry.name ?? remote.spaceName ?? remote.space).font(.subheadline).fontWeight(.medium)
                                    Text(spaceSubtitle(local: local))
                                        .font(.caption).foregroundStyle(.secondary)
                                    if let statusLine = spaceStatusLine(local: local) {
                                        Text(statusLine.text)
                                            .font(.caption)
                                            .foregroundStyle(statusLine.isAttention ? Color.orange : Color.secondary)
                                    }
                                    if local != nil, case .online(let offered)? = availability[device.fingerprint], !offered.contains(remote.space) {
                                        Text(tr("电脑尚未开放此 Space")).font(.caption).foregroundStyle(.secondary)
                                    }
                                    if let local, !local.unsupportedFiles.isEmpty {
                                        Text(local.unsupportedFiles.joined(separator: "、") + tr(" 已保留，需要电脑端支持的功能，暂无法在本机打开。"))
                                            .font(.caption).foregroundStyle(.secondary)
                                    }
                                }.frame(maxWidth: .infinity, alignment: .leading)
                                Button(local == nil ? tr("下载") : tr("同步")) {
                                    if let local { syncDownloaded(local) } else { download(remote) }
                                }.buttonStyle(.bordered).tint(.primary)
                                    .disabled(busy || availability[device.fingerprint]?.canSync(remote.space) != true)
                                if let local {
                                    Menu {
                                        Button(tr("打开文件")) { onOpenSpace(local.entry) }
                                        Button(tr("本地版本")) {
                                            do { historySpace = try LocalSpace(root: local.root); history = true }
                                            catch { self.error = error.localizedDescription }
                                        }
                                    } label: { Image(systemName: "ellipsis").frame(minWidth: 32, minHeight: 44) }
                                    .accessibilityLabel(local.entry.name + tr(" 操作")).disabled(busy)
                                }
                            }.padding(.vertical, 10)
                            if operationDevice == device.fingerprint && operationSpace == remote.space { operationStatus }
                        }
                        if visibleSpaces.isEmpty {
                            Text(checking && availability[device.fingerprint] == nil ? tr("正在读取 Spaces…") : availability[device.fingerprint]?.isOnline == true ? tr("电脑尚未开放 Space") : tr("暂无可用 Space，请确认电脑已开放设备同步。"))
                                .font(.subheadline).foregroundStyle(.secondary)
                        }
                        if current?.fingerprint == device.fingerprint && deviceSpaces.count > 1 {
                            Button { showAll.toggle() } label: {
                                Label(showAll ? tr("当前 Space") : tr("这台电脑的 Spaces"), systemImage: showAll ? "chevron.up" : "chevron.down")
                            }.disabled(busy)
                        }
                    } header: { Text(focusedSpace == nil ? tr("这台电脑的 Spaces") : tr("当前 Space")).textCase(nil) }
                    Section {
                        Text(tr("已下载的 Space 可在「资料」中离线使用。")).font(.caption).foregroundStyle(.secondary)

                    }.listRowSeparator(.hidden)
                }
                NavigationLink {
                    CustomSyncView(space: space, spaceName: spaceName, onChange: onChange, onDownloaded: onDownloaded)
                } label: {
                    HStack(spacing: 12) {
                        Image(systemName: "server.rack").foregroundStyle(.secondary)
                        VStack(alignment: .leading, spacing: 4) {
                            Text(tr("自定义服务器")).font(.subheadline.weight(.semibold))
                            Text(tr("连接自建 Graft 服务器，无需 Eidos 账号")).font(.caption).foregroundStyle(.secondary)
                        }
                    }.padding(.vertical, 6)
                }.accessibilityIdentifier("custom-server-entry").disabled(busy)
            }.listStyle(.plain).listItemTint(.primary).scrollContentBackground(.hidden)
                .environment(\.defaultMinListRowHeight, 48)
                .background(Color(uiColor: .systemBackground))
                .safeAreaInset(edge: .top, spacing: 0) {
                    VStack(alignment: .leading, spacing: 8) {
                        if let device = selectedDevice {
                            HStack(spacing: 0) {
                                Button { choosingDevice = true } label: {
                                    HStack(spacing: 12) {
                                        Image(systemName: "laptopcomputer").foregroundStyle(.secondary)
                                        VStack(alignment: .leading, spacing: 4) {
                                            Text(device.name).font(.subheadline.weight(.medium)).lineLimit(2)
                                            Text(availability[device.fingerprint]?.label() ?? tr("正在检测连接…"))
                                                .font(.caption).foregroundStyle(.secondary)
                                        }.frame(maxWidth: .infinity, alignment: .leading)
                                        Image(systemName: "chevron.down").font(.caption).foregroundStyle(.secondary)
                                    }.padding(.vertical, 12).contentShape(Rectangle())
                                }.buttonStyle(.plain).accessibilityIdentifier("sync-device-selector").disabled(busy)
                                Button { scanning = true } label: {
                                    Image(systemName: "qrcode.viewfinder").frame(width: 44, height: 44)
                                }.accessibilityLabel(tr("扫码打开 Space")).disabled(busy)
                                Menu {
                                    Button(tr("使用配对码")) { enteringCode = true }
                                    Button(tr("刷新设备状态"), systemImage: "arrow.clockwise") { refreshAvailability() }.disabled(checking)
                                    Button(tr("解除配对"), role: .destructive) { forgetComputer = device }
                                } label: { Image(systemName: "ellipsis").frame(width: 44, height: 44).contentShape(Rectangle()) }
                                    .accessibilityLabel(tr("设备操作")).disabled(busy)
                            }
                            Divider()

                        }
                    }.padding(.horizontal, 16).padding(.bottom, 8).background(Color(uiColor: .systemBackground))
                }
                .navigationTitle(tr("同步")).navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    if busy, let operation { Button(tr("停止")) { operation.cancel(); message = tr("正在停止，请稍候…") } }
                    else if !embedded { Button(tr("完成")) { dismiss(); onChange() } }
                }
                .interactiveDismissDisabled(busy)
                .task { refreshConnection(); if scenePhase == .active { peerPresence.start() } }
                .onReceive(NotificationCenter.default.publisher(for: PeerAutoSync.changed)) { _ in
                    if !busy { refreshConnection() }
                }
                .onChange(of: peerPresence.revision) { _, _ in refreshAvailability() }
                .onChange(of: scenePhase) { _, phase in
                    if phase == .active { peerPresence.start() }
                    else { peerPresence.stop(); availabilityCheck?.cancel() }
                }
                .onChange(of: selectedFingerprint) { _, value in lastDevice = value }
                .onChange(of: busy) { _, value in
                    if !value && availabilityRefreshPending { refreshAvailability() }
                }
                .onDisappear { peerPresence.stop(); availabilityCheck?.cancel(); availabilityRefreshPending = false }
                .fullScreenCover(isPresented: $addingComputer) { pairingFlow }
                .sheet(isPresented: Binding(get: { enteringCode && !addingComputer }, set: { enteringCode = $0 })) { manualPairing }
                .onChange(of: scanRequest.wrappedValue, initial: true) { _, requested in
                    if requested {
                        scanRequest.wrappedValue = false
                        scanning = true
                    }
                }
                .sheet(isPresented: $history) { if let historySpace { HistoryView(space: historySpace) } }
                .sheet(isPresented: $choosingDevice) {
                    NavigationStack {
                        List {
                            ForEach(devices, id: \.fingerprint) { device in
                                Button {
                                    selectedFingerprint = device.fingerprint; choosingDevice = false
                                    message = ""; error = nil
                                } label: {
                                    HStack(spacing: 12) {
                                        Image(systemName: "laptopcomputer").foregroundStyle(.secondary)
                                        VStack(alignment: .leading, spacing: 4) {
                                            Text(device.name)
                                            Text(availability[device.fingerprint]?.label() ?? tr("正在检测连接…")).font(.caption).foregroundStyle(.secondary)
                                        }
                                        Spacer()
                                        if device.fingerprint == selectedDevice?.fingerprint { Image(systemName: "checkmark") }
                                    }.padding(.vertical, 8)
                                }.tint(.primary)
                            }
                        }.listStyle(.plain).navigationTitle(tr("选择设备")).navigationBarTitleDisplayMode(.inline)
                            .safeAreaInset(edge: .bottom) {
                                Button(tr("连接新设备"), systemImage: "plus") { choosingDevice = false; message = ""; error = nil; operationDevice = nil; operationSpace = nil; addingComputer = true }
                                    .buttonStyle(.plain).frame(maxWidth: .infinity, minHeight: 44).padding()
                                    .background(Color(uiColor: .systemBackground))
                            }
                    }.presentationDetents([.medium, .large]).presentationDragIndicator(.visible)
                }
                .fullScreenCover(isPresented: Binding(get: { scanning && !addingComputer }, set: { scanning = $0 })) {
                    PeerScannerView(onCode: { value in code = value; pair() }, onManualCode: { enteringCode = true })
                }
                .alert(tr("解除与「{0}」的配对？", forgetComputer?.name ?? tr("电脑")), isPresented: Binding(get: { forgetComputer != nil }, set: { if !$0 { forgetComputer = nil } }), presenting: forgetComputer) { device in
                    Button(tr("取消"), role: .cancel) { forgetComputer = nil }
                    Button(tr("解除配对"), role: .destructive) {
                        // Alert dismissal clears forgetComputer before this action runs.
                        // Discard pending availability results before removing the device.
                        availabilityCheck?.cancel()
                        run(success: tr("已解除配对"), initialMessage: tr("正在解除配对")) { _ in
                            try PeerSync.forgetDevice(device.fingerprint)
                        }
                    }
                } message: { _ in Text(tr("本机文件和历史版本会保留。重新连接需要再次配对。")) }
                .alert(tr("断开此 Space 的连接？"), isPresented: $forget) {
                    Button(tr("取消"), role: .cancel) {}
                    Button(tr("断开"), role: .destructive) {
                        do {
                            try DeviceSecrets.remove(PeerSync.key(space)); profile = nil; lastSynced = nil; message = ""
                            UserDefaults.standard.removeObject(forKey: "peer-last-sync:" + LocalSpace.storageIdentity(space.root))
                        } catch { self.error = error.localizedDescription }
                    }
                } message: { Text(tr("本机文件和历史版本会保留。")) }
        }
    }
    private var operationStatus: some View {
        VStack(alignment: .leading, spacing: 6) {
            if let waitingComputer {
                Text(tr("等待电脑授权")).font(.title2).fontWeight(.medium)
                Text(waitingComputer).font(.headline)
            }
            if let error { Text(error.replacingOccurrences(of: "Space is closed", with: tr("电脑已关闭此 Space。请重新打开并开启设备同步。"))).foregroundStyle(.red) }
            else if !message.isEmpty { Text(tr(message)) }
            if busy {
                if let value = transfer?.transfer(for: message), let fraction = value.fraction, let total = value.total {
                    ProgressView(value: fraction)
                    let speedSuffix = transferRate >= 1024 ? " · \(ByteCountFormatter.string(fromByteCount: Int64(transferRate), countStyle: .file))/s" : ""
                    Text("\(tr(message == PeerSyncStage.uploading.label ? "上传" : "下载")) \(Int(fraction * 100))% · \(ByteCountFormatter.string(fromByteCount: value.transferred, countStyle: .file)) / \(ByteCountFormatter.string(fromByteCount: total, countStyle: .file))\(speedSuffix)")
                        .monospacedDigit().foregroundStyle(.secondary)
                } else {
                    ProgressView().frame(maxWidth: .infinity, alignment: .leading)
                    if message == PeerSyncStage.planningDownload.label { Text(tr("正在计算本次下载总量")).foregroundStyle(.secondary) }
                    if received > 0 || sent > 0 {
                        let speedSuffix = transferRate >= 1024 ? " · \(ByteCountFormatter.string(fromByteCount: Int64(transferRate), countStyle: .file))/s" : ""
                        Text(tr("已接收 {0} · 已发送 {1}", ByteCountFormatter.string(fromByteCount: received, countStyle: .file), ByteCountFormatter.string(fromByteCount: sent, countStyle: .file)) + speedSuffix)
                            .foregroundStyle(.secondary)
                    }
                }
            }
        }.font(waitingComputer == nil ? .caption : .body)
            .task(id: operation?.id) {
                guard let operation else { return }
                while !Task.isCancelled {
                    transfer = PeerTransferProgress.read(operation.id)
                    message = transfer?.stage(for: message) ?? message
                    try? await Task.sleep(for: .milliseconds(250))
                }
            }
    }
    private var pairingIntro: some View {
        VStack(alignment: .leading, spacing: 14) {
            Text(tr("扫码连接空间")).font(.title.bold()).accessibilityAddTraits(.isHeader)
            Text(tr("在电脑上打开目标空间，选择「在手机上打开」。"))
                .font(.subheadline).foregroundStyle(.secondary)
            Button { scanning = true } label: {
                RoundedRectangle(cornerRadius: 22)
                    .fill(Color(red: 0.10, green: 0.14, blue: 0.23))
                    .frame(maxWidth: .infinity, minHeight: 302, maxHeight: 302)
                    .overlay {
                        ZStack {
                            RoundedRectangle(cornerRadius: 16)
                                .strokeBorder(.white, lineWidth: 5)
                                .mask {
                                    VStack {
                                        HStack { Color.white.frame(width: 34); Spacer(); Color.white.frame(width: 34) }.frame(height: 34)
                                        Spacer()
                                        HStack { Color.white.frame(width: 34); Spacer(); Color.white.frame(width: 34) }.frame(height: 34)
                                    }
                                }
                            Capsule().fill(.white).frame(width: 82, height: 5)
                        }.frame(width: 144, height: 144)
                    }
            }.buttonStyle(.plain).accessibilityHidden(true).padding(.top, 10).padding(.bottom, 22)
            Button { scanning = true } label: {
                Text(tr("扫描配对二维码")).font(.headline)
                    .frame(maxWidth: .infinity, minHeight: 46)
                    .foregroundStyle(.white).background(Color.libraryBlue, in: RoundedRectangle(cornerRadius: 14))
            }.buttonStyle(.plain)
            Button { enteringCode = true } label: {
                Text(tr("使用配对码")).font(.headline)
                    .frame(maxWidth: .infinity, minHeight: 46)
                    .foregroundStyle(Color.libraryBlue).background(Color.libraryBlue.opacity(0.07), in: RoundedRectangle(cornerRadius: 14))
            }.buttonStyle(.plain)
        }.disabled(busy)
    }
    private var pairingFlow: some View {
        NavigationStack {
            ScrollView { pairingIntro.padding(24); if operationDevice == nil { operationStatus.padding(.horizontal, 24) } }
                .navigationTitle(tr("连接新设备")).navigationBarTitleDisplayMode(.inline)
                .toolbar { Button(tr("返回同步")) { operation?.cancel(); addingComputer = false } }
                .interactiveDismissDisabled(busy)
                .sheet(isPresented: $enteringCode) { manualPairing }
                .fullScreenCover(isPresented: $scanning) { PeerScannerView(onCode: { value in code = value; pair() }, onManualCode: { enteringCode = true }) }
        }
    }
    private var manualPairing: some View {
        let canConnect = !code.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && !busy
        return VStack(alignment: .leading, spacing: 0) {
            HStack {
                Text(tr("输入配对码")).font(.headline)
                Spacer()
                Button {
                    if busy { operation?.cancel() }
                    enteringCode = false
                } label: {
                    Image(systemName: "xmark").frame(width: 44, height: 44).foregroundStyle(.secondary)
                }.accessibilityLabel(busy ? tr("取消配对") : tr("返回"))
            }.padding(.leading, 20).padding(.trailing, 8).padding(.top, 12)
            ScrollView {
                VStack(alignment: .leading, spacing: 14) {
                    Text(tr("粘贴电脑显示的配对码，连接后在电脑上允许此设备。"))
                        .font(.subheadline).foregroundStyle(.secondary)
                    HStack(spacing: 10) {
                        TextField(tr("配对码"), text: $code, axis: .vertical)
                            .lineLimit(1...3).autocorrectionDisabled().textInputAutocapitalization(.never)
                            .accessibilityIdentifier("peer-pairing-code")
                        PasteButton(payloadType: String.self) { values in
                            if let value = values.first { code = value }
                        }.labelStyle(.iconOnly).tint(Color.libraryBlue)
                    }.padding(.horizontal, 14).padding(.vertical, 6).frame(minHeight: 56)
                        .background(Color.secondary.opacity(0.09), in: RoundedRectangle(cornerRadius: 14))
                        .disabled(busy)
                    if operationDevice == nil { operationStatus }
                }.padding(.horizontal, 20).padding(.vertical, 6)
            }.scrollBounceBehavior(.basedOnSize).scrollDismissesKeyboard(.interactively)
            Button { pair() } label: {
                Text(tr("连接电脑")).font(.headline).frame(maxWidth: .infinity, minHeight: 46)
                    .foregroundStyle(canConnect ? Color.white : Color.secondary)
                    .background(canConnect ? Color.libraryBlue : Color.secondary.opacity(0.14), in: RoundedRectangle(cornerRadius: 14))
            }.buttonStyle(.plain).disabled(!canConnect).padding(.horizontal, 20).padding(.vertical, 10)
        }.interactiveDismissDisabled(busy)
            .presentationDetents(busy || error != nil || dynamicTypeSize.isAccessibilitySize ? [.medium, .large] : [.height(254)])
            .presentationDragIndicator(.visible)
    }

    private func formattedSyncTime(_ date: Date) -> String {
        date.formatted(Date.FormatStyle(date: .abbreviated, time: .shortened).locale(Locale(identifier: AppLanguage.localeTag)))
    }

    private func spaceSubtitle(local: DownloadedPeerSpace?) -> String {
        guard let local else { return tr("尚未下载到手机") }
        let lastSuccess = local.status?.lastSuccessAt ?? local.synced
        if let lastSuccess {
            return tr("已下载 · 上次成功 ") + formattedSyncTime(lastSuccess)
        }
        return tr("已下载 · 等待同步")
    }

    private func spaceStatusLine(local: DownloadedPeerSpace?) -> (text: String, isAttention: Bool)? {
        guard let status = local?.status else { return nil }
        switch status.state {
        case .synced:
            return nil
        case .pendingUpload:
            return (tr("有本机更改待上传 · 点击「同步」发送"), false)
        case .offlineBackoff:
            let attempt = status.lastAttemptAt.map { tr(" · 最近尝试 ") + formattedSyncTime($0) } ?? ""
            return (tr("自动接收暂缓（连续失败 {0} 次）", status.consecutiveFailures) + attempt, false)
        case .needsAttention:
            switch status.attentionReason {
            case .revoked:
                return (tr("授权已失效 · 请在电脑生成新配对码并重新配对"), true)
            case .spaceClosed:
                return (tr("电脑已关闭此 Space · 请重新打开并开启设备同步"), true)
            case .diverged:
                return (tr("版本已分叉 · 请点击「同步」处理"), true)
            case .incompatibleGateway:
                return (tr("电脑端版本较旧 · 请更新电脑端后再同步"), true)
            case .seedRefused, .payloadTooLarge, .peerChanged, .other, .none:
                return (status.detail ?? tr("需要处理 · 请点击「同步」重试"), true)
            }
        }
    }

    private func refreshConnection() {
        LocalSpace.io.async {
            do {
                let saved = try PeerSync.load(space), review = try MergeReview.load(space)
                let paired = try PeerSync.pairedDevices()
                let catalog = try SpaceCatalog()
                let localSpaces = try catalog.spaces.compactMap { entry -> DownloadedPeerSpace? in
                    let root = catalog.root(entry)
                    let local = try LocalSpace(root: root)
                    guard let link = try PeerSync.downloadedProfile(local, entry: entry, catalog: catalog, devices: paired) else { return nil }
                    return DownloadedPeerSpace(entry: entry, profile: link, root: root,
                        synced: UserDefaults.standard.object(forKey: "peer-last-sync:" + LocalSpace.storageIdentity(root)) as? Date,
                        unsupportedFiles: PeerSync.downloadWarnings(local),
                        status: PeerSpaceSyncStatusStore.load(for: root))
                }
                let vacant = try space.files().isEmpty && !FileManager.default.fileExists(atPath: space.root.appendingPathComponent(".graft").path)
                let date = UserDefaults.standard.object(forKey: "peer-last-sync:" + LocalSpace.storageIdentity(space.root)) as? Date
                DispatchQueue.main.async {
                    profile = saved; merge = review; devices = paired; downloaded = localSpaces; empty = vacant; lastSynced = date
                    if !busy && paired.contains(where: { availability[$0.fingerprint] == nil }) { refreshAvailability() }
                }
            } catch { DispatchQueue.main.async { self.error = error.localizedDescription } }
        }
    }
    private func run(success: String = tr("已同步，可离线使用"), initialMessage: String = tr("正在连接…"), synced: Bool = false, target: LocalSpace? = nil, cancellation: SyncCancellation = SyncCancellation(), _ action: @escaping (@escaping (String) -> Void) throws -> Void) {
        guard !busy else { return }; busy = true; error = nil; message = initialMessage
        let targetSpace = target ?? space
        operation = cancellation; received = 0; sent = 0; transferRate = 0; lastRateBytes = 0; lastRateTime = Date(); transfer = nil
        SyncHTTP.begin(cancellation.id)
        _ = eidos_ios_cancellation(cancellation.id, 0)
        var bgTask: UIBackgroundTaskIdentifier = .invalid
        bgTask = UIApplication.shared.beginBackgroundTask(withName: "EidosPeerSync") {
            cancellation.cancel()
            if bgTask != .invalid {
                UIApplication.shared.endBackgroundTask(bgTask)
                bgTask = .invalid
            }
        }
        LocalSpace.io.async {
            Runtime.cancellation = cancellation.id
            Runtime.peerTransfer = { rx, tx in DispatchQueue.main.async {
                received = max(received, rx); sent = max(sent, tx)
                let total = received + sent
                let now = Date()
                let dt = now.timeIntervalSince(lastRateTime)
                if dt >= 0.25 {
                    let inst = Double(max(0, total - lastRateBytes)) / dt
                    transferRate = transferRate > 0 ? transferRate * 0.6 + inst * 0.4 : inst
                    lastRateBytes = total
                    lastRateTime = now
                }
            } }
            defer {
                Runtime.cancellation = nil; Runtime.peerTransfer = nil; SyncHTTP.end(cancellation.id); _ = eidos_ios_cancellation(cancellation.id, 2)
                DispatchQueue.main.async {
                    if bgTask != .invalid {
                        UIApplication.shared.endBackgroundTask(bgTask)
                        bgTask = .invalid
                    }
                }
            }
            var failure: Error?
            do {
                guard !cancellation.cancelled else { throw LocalError.message(tr("已停止")) }
                try action { value in DispatchQueue.main.async { message = value } }
            }
            catch { failure = error }
            let next = try? MergeReview.load(targetSpace)
            let saved = try? PeerSync.load(targetSpace)
            let cancelled = cancellation.cancelled
            let text = cancelled ? nil : failure?.localizedDescription
            DispatchQueue.main.async {
                busy = false; operation = nil; profile = saved; merge = next; error = text; waitingComputer = nil
                if cancelled { message = operationDevice == nil ? tr("配对已取消") : tr("已停止。本机文件已保留，可重新同步。") }
                else if text == nil {
                    message = success
                    if synced {
                        if let saved { if case .online(var spaces)? = availability[saved.fingerprint] { spaces.insert(saved.space); availability[saved.fingerprint] = .online(spaces) } }
                        lastSynced = Date()
                        UserDefaults.standard.set(lastSynced, forKey: "peer-last-sync:" + LocalSpace.storageIdentity(targetSpace.root))
                        onChange()
                    }
                }
                refreshConnection()
            }
        }
    }
    private func pair() {
        guard !busy else { return }
        operationDevice = nil; operationSpace = nil
        let entered = code
        let deviceName = String(decoding: UIDevice.current.name.utf16.prefix(80), as: UTF16.self)
        let cancellation = SyncCancellation()
        let invitation: PeerInvitation
        do { invitation = try PeerInvitation.parse(entered) }
        catch { self.error = error.localizedDescription; return }
        run(success: invitation.openSpace == true ? tr("已同步，可离线使用") : tr("请选择要下载的 Space"), cancellation: cancellation) { progress in
            let address = try invitation.resolvedURL()
            let tunnel = try PeerTunnel(url: address, fingerprint: invitation.fingerprint)
            defer { tunnel.close() }
            var accepted = false
            defer {
                if !accepted {
                    // Cancellation stops normal requests; this bounded cleanup still
                    // uses the QR-pinned tunnel to dismiss the pending desktop prompt.
                    let previous = Runtime.cancellation
                    Runtime.cancellation = nil
                    _ = try? tunnel.call("/pair/cancel", token: invitation.ticket, timeout: 3)
                    Runtime.cancellation = previous
                }
            }
            let deadline = Date().addingTimeInterval(300)
            var request = ["name": deviceName.isEmpty ? "iOS · Eidos" : deviceName]
            if invitation.openSpace == true,
               let known = try PeerSync.pairedDevices().first(where: { $0.fingerprint == invitation.fingerprint }) {
                request["existingToken"] = known.token
            }
            var token: String?
            while Date() < deadline {
                guard !cancellation.cancelled else { throw LocalError.message(tr("已停止配对")) }
                let result: [String: Any]
                do { result = try tunnel.call("/pair", token: invitation.ticket, body: request, timeout: 10) }
                catch { if error.localizedDescription == "Pairing code expired" { throw LocalError.message(tr("配对码已过期，请在电脑上生成新的配对码")) }; throw error }
                if result["state"] as? String == "approved" { token = result["token"] as? String; accepted = true; break }
                if result["state"] as? String == "rejected" { throw LocalError.message(tr("电脑已拒绝此设备，请在电脑上生成新的配对码后重试")) }
                DispatchQueue.main.async { waitingComputer = invitation.name }
                progress(tr("请到「{0}」的 Eidos Lite 配对弹窗点击「接受」。若未看到弹窗，请点击系统通知，或打开「设置 → 设备」。", invitation.name))
                Thread.sleep(forTimeInterval: 1)
            }
            guard let token, !token.isEmpty else { throw LocalError.message(tr("设备配对超时，请重新生成配对码")) }
            let profile = PeerProfile(url: address, fingerprint: invitation.fingerprint, token: token, name: invitation.name, space: invitation.space)
            PeerEndpointCache.invalidate(profile.fingerprint)
            try PeerSync.saveDevice(profile)
            PeerSpaceSyncStatusStore.resetDevice(profile.fingerprint)
            let available = try PeerSync.availableSpaces(profile)
            DispatchQueue.main.async { peerSpaces = peerSpaces.filter { $0.fingerprint != profile.fingerprint } + available; selectedFingerprint = profile.fingerprint; showAll = invitation.openSpace != true; availability[profile.fingerprint] = .online(Set(available.map(\.space))); enteringCode = false; addingComputer = false; code = "" }
            if let remote = try invitation.target(in: available) {
                try SyncHTTP.checkCancellation(cancellation.id)
                let entry = try PeerSync.download(remote, progress: progress)
                DispatchQueue.main.async {
                    if !cancellation.cancelled { onOpenSpace(entry) }
                }
            }
        }
    }
    private func refreshAvailability() {
        guard scenePhase == .active, peerPresence.isRunning else { return }
        guard !checking && !busy else { availabilityRefreshPending = true; return }
        availabilityRefreshPending = false
        checking = true
        let cancellation = SyncCancellation()
        availabilityCheck = cancellation
        SyncHTTP.begin(cancellation.id)
        let paired = devices.sorted { $0.fingerprint == selectedDevice?.fingerprint && $1.fingerprint != selectedDevice?.fingerprint }
        let group = DispatchGroup()
        for device in paired {
            group.enter()
            peerPresence.checks.addOperation {
                defer { group.leave() }
                guard !cancellation.cancelled else { return }
                do {
                    let spaces = try PeerSync.availableSpaces(device, cancellation: cancellation.id, saveEndpoint: false)
                    DispatchQueue.main.async {
                        guard !cancellation.cancelled, devices.contains(where: { $0.fingerprint == device.fingerprint }) else { return }
                        availability[device.fingerprint] = .online(Set(spaces.map(\.space)))
                        peerSpaces = peerSpaces.filter { $0.fingerprint != device.fingerprint } + spaces
                    }
                } catch {
                    DispatchQueue.main.async {
                        guard !cancellation.cancelled, devices.contains(where: { $0.fingerprint == device.fingerprint }) else { return }
                        availability[device.fingerprint] = isPeerUnauthorizedError(error) ? .revoked : .offline
                    }
                }
            }
        }
        group.notify(queue: .main) {
            SyncHTTP.end(cancellation.id)
            _ = eidos_ios_cancellation(cancellation.id, 2)
            checking = false; availabilityCheck = nil
            if availabilityRefreshPending && scenePhase == .active { refreshAvailability() }
        }
    }
    private func syncDownloaded(_ item: DownloadedPeerSpace) {
        operationDevice = item.profile.fingerprint; operationSpace = item.profile.space
        do {
            let target = try LocalSpace(root: item.root)
            PeerSpaceSyncStatusStore.resetForManualOrRepair(for: target.root)
            run(success: item.entry.name + tr(" 已同步，可离线使用"), synced: true, target: target) { progress in
                defer {
                    if target.root != space.root {
                        _ = try? Runtime.call(target.root, "graft:close")
                        _ = try? Runtime.call(target.root, "close")
                    }
                }
                try PeerSync.sync(target, profile: item.profile, progress: progress)
            }
        } catch { self.error = error.localizedDescription }
    }
    private func download(_ remote: PeerProfile) {
        operationDevice = remote.fingerprint; operationSpace = remote.space
        run { progress in
            let entry = try PeerSync.download(remote, progress: progress)
            DispatchQueue.main.async { onDownloaded(entry) }
        }
    }
}
