import SwiftUI
import LocalAuthentication

@main
struct EidosApp: App {
    @AppStorage(AppLanguage.key, store: AppLanguage.defaults) private var language = "system"
    @Environment(\.scenePhase) private var scenePhase
    @AppStorage("library-appearance") private var appearance = "system"
    @State private var systemLanguages = Locale.preferredLanguages
    init() { BackgroundSync.register() }
    var body: some Scene { WindowGroup {
        SpaceView()
            .preferredColorScheme(LibraryAppearance(rawValue: appearance)?.scheme)
            .environment(\.locale, Locale(identifier: AppLanguage.regionalTag(
                AppLanguage.resolve(language, languages: systemLanguages)
            )))
            .onChange(of: scenePhase) { _, phase in
                if phase == .active { systemLanguages = Locale.preferredLanguages }
            }
    } }
}

struct SpaceView: View {
    @AppStorage(AppLanguage.key, store: AppLanguage.defaults) private var appLanguage = "system"
    @Environment(\.locale) private var appLocale
    @Environment(\.colorScheme) private var colorScheme
    @Environment(\.scenePhase) private var scenePhase
    @StateObject private var controller = EditorController()
    @State private var space: LocalSpace?
    @State private var selection: URL?
    @State private var searchTarget: SearchMatch?
    private enum SpaceAction { case scan, create, delete }
    @State private var pendingSpaceAction: SpaceAction?
    @State private var choosingSpace = false
    @State private var scanRequest = false
    @State private var lastFolders: [URL: (directory: URL, badge: Int)] = [:]
    @State private var folderIndex = 0
    @State private var directory: URL?
    @State private var error: String?
    @State private var catalog: SpaceCatalog?
    @State private var entries: [SpaceEntry] = []
    @State private var currentName = tr("本机 Space")
    @State private var creatingSpace = false
    @State private var creatingForSync = false
    @State private var spaceName = ""
    @State private var pluginPages: [PluginNavigationPage] = []
    @State private var confirmingDeletion = false
    @State private var deletingSpace = false
    @State private var editorGeneration = 0
    var body: some View {
        Group {
            ZStack {
                if let space {
                    SpaceNavigation(space: space, pages: pluginPages, open: { searchTarget = nil; selection = $0 }, onCreateSpace: { spaceName = tr("同步 Space"); creatingForSync = true; creatingSpace = true }, onDownloaded: { entry in
                        do {
                            let updated = try SpaceCatalog()
                            catalog = updated; entries = updated.spaces
                            switchSpace(entry, showSync: true)
                        } catch { self.error = error.localizedDescription }
                    }, onOpenSpace: { entry in
                        do {
                            let updated = try SpaceCatalog()
                            catalog = updated; entries = updated.spaces
                            switchSpace(entry)
                        } catch { self.error = error.localizedDescription }
                    }, initiallySync: creatingForSync, spaceName: currentName, scanRequest: $scanRequest) { openSync in
                        FileBrowser(space: space, onPluginsChanged: refreshPlugins, directory: $directory, folderIndex: $folderIndex, spaceName: currentName, chooseSpace: { choosingSpace = true }, openSync: openSync, scan: { scanRequest = true }, onOpen: { searchTarget = nil; selection = $0 }, onSearch: { searchTarget = $0; selection = $0.file })
                            .id(space.root)
                    }.id(space.root)
                    .allowsHitTesting(selection == nil).accessibilityHidden(selection != nil)
                } else if let error { Text(error).foregroundStyle(.red) }
                else { ProgressView(tr("正在打开本机 Space…")) }
                if let file = selection {
                    NavigationStack {
                        EditorView(file: file, space: space!, dark: colorScheme == .dark, controller: controller, onLeave: { selection = nil }, initialTable: searchTarget?.tableId ?? "", initialQuery: searchTarget?.query ?? "")
                            .id("\(file.path):\(editorGeneration)")
                            .anchorPreference(key: EditorWebBounds.self, value: .bounds) { $0 }
                            .toolbar(controller.hidesNavigation ? .hidden : .visible, for: .navigationBar)
                            .navigationTitle((controller.currentFile ?? file).lastPathComponent)
                            .navigationBarTitleDisplayMode(.inline)
                            .toolbar {
                                ToolbarItem(placement: .topBarLeading) {
                                    Button { controller.leave() } label: {
                                        Image(systemName: "arrow.left").font(.body.weight(.medium))
                                            .foregroundStyle(Color.libraryBlue).frame(width: 44, height: 44)
                                    }.accessibilityLabel(tr("返回"))
                                }
                                ToolbarItem(placement: .topBarTrailing) {
                                    FileRouteMenu(file: controller.currentFile ?? file, space: space!, controller: controller,
                                        renamed: { selection = $0 }, removed: { selection = nil },
                                        refresh: { editorGeneration += 1 })
                                }
                                ToolbarItem(placement: .principal) {
                                    if (controller.currentFile ?? file).pathExtension.lowercased() != "eidos" {
                                        VStack(alignment: .leading, spacing: 1) {
                                            Text((controller.currentFile ?? file).lastPathComponent)
                                                .font(.system(size: 14, weight: .bold)).lineLimit(1).truncationMode(.middle)
                                            Group {
                                                switch controller.markdownSaveState {
                                                case .saving:
                                                    HStack(spacing: 4) {
                                                        ProgressView().controlSize(.mini)
                                                        Text(tr("正在保存…"))
                                                    }.font(.caption2).foregroundStyle(.secondary)
                                                case .saved:
                                                    HStack(spacing: 4) {
                                                        Image(systemName: "checkmark").font(.caption2.weight(.semibold))
                                                        Text(tr("本机版本已保存"))
                                                    }.font(.caption2).foregroundStyle(.secondary)
                                                case .failed:
                                                    Button { controller.retryMarkdownSave() } label: {
                                                        HStack(spacing: 4) {
                                                            Image(systemName: "exclamationmark.circle.fill")
                                                            Text(tr("重试保存"))
                                                        }
                                                    }.font(.caption2.weight(.medium)).foregroundStyle(.red)
                                                    .accessibilityIdentifier("markdown-save-retry")
                                                    .accessibilityLabel(tr("重试保存"))
                                                case .idle:
                                                    Color.clear
                                                }
                                            }
                                            .frame(height: 14, alignment: .leading)
                                            .animation(.easeInOut(duration: 0.18), value: controller.markdownSaveState)
                                        }
                                        .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                                        .accessibilityElement(children: .contain)
                                    } else if let table = controller.tables.first(where: { $0.id == controller.selectedTable }) ?? controller.tables.first {
                                        Button { controller.showTables() } label: {
                                            HStack(spacing: 6) {
                                                Text(table.name).font(.system(.title3, weight: .bold)).lineLimit(1).truncationMode(.middle)
                                                Image(systemName: "chevron.down").font(.caption2.weight(.semibold))
                                                if let count = table.rowCount, count >= 0 {
                                                    Text(tr("{0} 条", count)).font(.caption).monospacedDigit()
                                                        .foregroundStyle(Color(uiColor: .secondaryLabel)).lineLimit(1)
                                                }
                                            }.foregroundStyle(Color(uiColor: .label))
                                                .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                                                .contentShape(Rectangle())
                                        }.buttonStyle(.plain).accessibilityIdentifier("mobile-table-switcher").accessibilityHint(tr("选择数据表"))
                                    } else {
                                        Text((controller.currentFile ?? file).lastPathComponent).font(.headline).lineLimit(1).truncationMode(.middle)
                                    }
                                }
                            }
                    }.overlayPreferenceValue(EditorWebBounds.self) { bounds in
                        EditorHeaderBackdrop(bounds: bounds, controller: controller)
                    }
                        .background(Color(uiColor: .systemBackground))
                }
            }
            .navigationBarTitleDisplayMode(.inline)
            .tint(Color.accentColor)
            .sheet(isPresented: $choosingSpace, onDismiss: finishSpaceAction) { spacePicker }
            .disabled(deletingSpace)
            .overlay { if deletingSpace { ProgressView(tr("正在验证或删除本地 Space…")).padding().background(.regularMaterial, in: RoundedRectangle(cornerRadius: 12)) } }
            .alert(tr("删除「{0}」？", currentName), isPresented: $confirmingDeletion) {
                Button(tr("取消"), role: .cancel) {}
                Button(tr("验证身份并删除"), role: .destructive) { authenticateDeletion() }
            } message: { Text(tr("将永久删除此手机上的文件、版本历史和草稿，无法撤销。电脑上的副本和设备配对会保留。下一步需要通过手机系统解锁验证。")) }
            .onAppear {
                guard space == nil, !deletingSpace else { return }
                do {
                    let catalog = try SpaceCatalog(); self.catalog = catalog
                    entries = catalog.spaces
                    switchSpace(catalog.selected)
                }
                catch { self.error = error.localizedDescription }
            }
            .onChange(of: scenePhase) { _, phase in
                if phase != .active { controller.flush() }
                if phase != .active { PeerAutoSync.cancelActive() }
                if phase == .background { BackgroundSync.schedule() }
            }
            .task(id: scenePhase) {
                guard scenePhase == .active else { return }
                BackgroundSync.schedule()
                while !Task.isCancelled {
                    PeerAutoSync.request(priorityRoot: space?.root)
                    do { try await Task.sleep(for: .seconds(60)) } catch { break }
                }
            }
            .onReceive(NotificationCenter.default.publisher(for: PeerAutoSync.changed)) { notification in
                if notification.object as? URL == space?.root { refreshPlugins() }
            }
            .sheet(isPresented: $creatingSpace) {
                SpaceNameSheet(name: $spaceName, forSync: creatingForSync) { name in
                    guard let catalog else { throw LocalError.message(tr("Space 不存在")) }
                    let entry = try catalog.create(name)
                    entries = catalog.spaces
                    creatingSpace = false
                    switchSpace(entry, showSync: creatingForSync)
                }
            }
            .alert(tr("操作未完成"), isPresented: Binding(get: { error != nil }, set: { if !$0 { error = nil } })) {
                Button(tr("好"), role: .cancel) {}
            } message: { Text(error ?? "") }
        }
    }
    private func refreshPlugins() {
        guard let space else { return }
        pluginPages = (try? MobilePluginService(space: space).navigationPages()) ?? []
    }
    private func authenticateDeletion() {
        guard !deletingSpace, selection == nil, let catalog, let space,
              let entry = entries.first(where: { catalog.root($0) == space.root }) else { return }
        let context = LAContext()
        context.localizedCancelTitle = tr("取消")
        var failure: NSError?
        guard context.canEvaluatePolicy(.deviceOwnerAuthentication, error: &failure) else {
            error = tr("请先在手机系统设置中设置锁屏密码，再删除 Space"); return
        }
        deletingSpace = true
        context.evaluatePolicy(.deviceOwnerAuthentication, localizedReason: tr("验证身份以删除「{0}」的本地数据", entry.name)) { success, _ in
            DispatchQueue.main.async {
                guard success else { deletingSpace = false; return }
                guard self.space?.root == space.root, selection == nil else { deletingSpace = false; return }
                // Detach file and plugin bridges before the queued storage removal.
                self.space = nil
                pluginPages = []
                LocalSpace.io.async {
                    var failure: String?
                    do { try SpaceCatalog().deleteLocal(entry) }
                    catch { failure = error.localizedDescription }
                    DispatchQueue.main.async {
                        deletingSpace = false
                        do {
                            let updated = try SpaceCatalog()
                            self.catalog = updated; entries = updated.spaces
                            switchSpace(updated.selected)
                        } catch { self.error = error.localizedDescription }
                        if let failure { self.error = failure }
                    }
                }
            }
        }
    }
    private func finishSpaceAction() {
        defer { pendingSpaceAction = nil }
        switch pendingSpaceAction {
        case .scan: scanRequest = true
        case .create:
            spaceName = ""
            creatingForSync = false
            creatingSpace = true
        case .delete: confirmingDeletion = true
        case nil: break
        }
    }

    private func request(_ action: SpaceAction) {
        pendingSpaceAction = action
        choosingSpace = false
    }

    private var spacePicker: some View {
        VStack(spacing: 0) {
            HStack(spacing: 0) {
                Text(tr("切换空间")).font(.headline)
                Spacer()
                Menu {
                    Button(tr("删除此 Space 的本地数据"), role: .destructive) { request(.delete) }
                } label: {
                    Image(systemName: "ellipsis").foregroundStyle(.secondary).frame(width: 44, height: 44)
                }.accessibilityLabel(tr("更多"))
                Button { choosingSpace = false } label: {
                    Image(systemName: "xmark").frame(width: 44, height: 44)
                }.accessibilityLabel(tr("关闭"))
            }.padding(.leading, 22).padding(.trailing, 8).padding(.top, 12).padding(.bottom, 8)
            ScrollView {
                LazyVStack(spacing: 0) {
                    ForEach(entries) { entry in
                        spaceRow(entry)
                    }
                }.padding(.horizontal, 20)
            }.scrollBounceBehavior(.basedOnSize)
            VStack(spacing: 0) {
                spaceAction(tr("扫码连接电脑上的空间"), icon: "viewfinder", action: .scan)
                Divider()
                spaceAction(tr("新建本地空间"), icon: "folder.badge.plus", action: .create)
            }.padding(.horizontal, 22).padding(.top, 6)
        }
        .buttonStyle(.plain).tint(Color.libraryBlue)
        .presentationDetents([.height(CGFloat(178 + min(entries.count, 5) * 66)), .large])
        .presentationDragIndicator(.visible)
    }

    private func spaceAction(_ title: String, icon: String, action: SpaceAction) -> some View {
        Button { request(action) } label: {
            HStack(spacing: 10) {
                Image(systemName: icon).frame(width: 22).foregroundStyle(Color.libraryBlue)
                Text(title).font(.subheadline.weight(.semibold))
                Spacer()
                Image(systemName: "chevron.right").font(.caption).foregroundStyle(.secondary)
            }.frame(minHeight: 51).contentShape(Rectangle())
        }
    }

    private func spaceRow(_ entry: SpaceEntry) -> some View {
        let selected = entry.id == catalog?.selected.id
        let lastSync = catalog.flatMap { catalog in
            UserDefaults.standard.object(forKey: "peer-last-sync:" + LocalSpace.storageIdentity(catalog.root(entry))) as? Date
        }
        let subtitle = lastSync.map { tr("上次同步 · {0}", $0.formatted(date: .abbreviated, time: .shortened)) } ?? tr("本机 Space")
        let tint: Color = selected ? .libraryBlue : lastSync == nil ? .purple : .teal
        return Button {
            choosingSpace = false
            if !selected { switchSpace(entry) }
        } label: {
            HStack(spacing: 12) {
                Image(systemName: selected ? "square.3.layers.3d" : lastSync == nil ? "folder" : "cloud")
                    .foregroundStyle(tint).frame(width: 38, height: 38)
                    .background(tint.opacity(0.08), in: RoundedRectangle(cornerRadius: 12))
                VStack(alignment: .leading, spacing: 3) {
                    Text(entry.name).font(.subheadline.weight(.semibold)).lineLimit(1)
                        .foregroundStyle(selected ? Color.libraryBlue : .primary)
                    Text(subtitle).font(.caption).foregroundStyle(.secondary).lineLimit(2)
                }
                Spacer(minLength: 4)
                if selected { Image(systemName: "checkmark").foregroundStyle(Color.libraryBlue) }
            }.padding(.horizontal, 12).frame(minHeight: 66)
                .background(Color.libraryBlue.opacity(selected ? 0.1 : 0), in: RoundedRectangle(cornerRadius: 16))
                .contentShape(Rectangle())
        }.accessibilityLabel(entry.name).accessibilityValue(subtitle)
            .accessibilityAddTraits(selected ? .isSelected : [])
    }

    private func switchSpace(_ entry: SpaceEntry, showSync: Bool = false) {
        guard let catalog else { return }
        do {
            try catalog.select(entry)
            let local = try LocalSpace(root: catalog.root(entry))
            creatingForSync = showSync
            if let space {
                lastFolders[space.root] = directory.map { ($0, folderIndex) }
            }
            space = local
            if let saved = lastFolders[local.root], LocalSpace.isDirectory(saved.directory) {
                directory = saved.directory
                folderIndex = saved.badge
            } else {
                directory = local.root
                folderIndex = 0
            }
            currentName = entry.name
            refreshPlugins()
        } catch { self.error = error.localizedDescription }
    }
}

private struct SpaceNameSheet: View {
    @Binding var name: String
    let forSync: Bool
    let create: (String) throws -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var error: String?

    var body: some View {
        let entered = name.trimmingCharacters(in: .whitespacesAndNewlines)
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                HStack {
                    Text(tr(forSync ? "新建 Space" : "新建本地空间")).font(.headline)
                    Spacer()
                    Button { dismiss() } label: {
                        Image(systemName: "xmark").foregroundStyle(.secondary).frame(width: 44, height: 44)
                    }.accessibilityLabel(tr("关闭"))
                }
                TextField(tr("空间名称"), text: $name)
                    .textInputAutocapitalization(.never).autocorrectionDisabled()
                    .onChange(of: name) { _, _ in error = nil }
                    .submitLabel(.done).onSubmit { submit(entered) }
                    .padding(.horizontal, 14).frame(minHeight: 46)
                    .background(Color.secondary.opacity(0.09), in: RoundedRectangle(cornerRadius: 14))
                if let error {
                    Text(error).font(.subheadline).foregroundStyle(.red)
                } else if !forSync {
                    Text(tr("资料仅保存在这台设备上。")).font(.subheadline).foregroundStyle(.secondary)
                }
                Button { submit(entered) } label: {
                    Text(tr("创建并打开")).font(.headline).frame(maxWidth: .infinity, minHeight: 46)
                }.foregroundStyle(.white).background(Color.libraryBlue, in: RoundedRectangle(cornerRadius: 14))
                    .disabled(entered.isEmpty).opacity(entered.isEmpty ? 0.45 : 1)
            }.padding(.horizontal, 20).padding(.vertical, 14)
        }.buttonStyle(.plain).scrollBounceBehavior(.basedOnSize)
            .presentationDetents([.height(238)]).presentationDragIndicator(.visible)
    }

    private func submit(_ entered: String) {
        guard !entered.isEmpty else { return }
        do { try create(entered) }
        catch { self.error = error.localizedDescription }
    }
}
