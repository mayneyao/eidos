import SwiftUI
import UniformTypeIdentifiers

extension Color {
    static let libraryBlue = Color(uiColor: UIColor { traits in
        traits.userInterfaceStyle == .dark ? UIColor(red: 0.48, green: 0.65, blue: 1, alpha: 1)
            : UIColor(red: 0.21, green: 0.38, blue: 0.98, alpha: 1)
    })
}

private struct ExportFile: Identifiable { let id = UUID(); let url: URL }
private struct NameAction: Identifiable {
    let id = UUID()
    let source: URL?
    var markdown: Bool? = nil
    var title: String {
        if source != nil { return tr("重命名") }
        if let markdown { return markdown ? tr("新建笔记") : tr("新建 .eidos 文件") }
        return tr("新建文件夹")
    }
}
private struct FileActionTarget: Identifiable { let url: URL; var id: String { url.path } }
private struct PluginFileTarget: Identifiable { let file: URL; let view: PluginNavigationPage; var id: String { file.path + view.id } }

struct FileBrowser: View {
    @AppStorage(AppLanguage.key, store: AppLanguage.defaults) private var appLanguage = "system"
    @Environment(\.locale) private var appLocale
    let space: LocalSpace
    var onPluginsChanged: () -> Void = {}
    @Binding var directory: URL?
    @Binding var folderIndex: Int
    var spaceName = tr("本机 Space")
    let chooseSpace: () -> Void
    let openSync: () -> Void
    var scan: () -> Void = {}
    let onOpen: (URL) -> Void
    var onSearch: ((SearchMatch) -> Void)? = nil
    @Environment(\.scenePhase) private var scenePhase
    @State private var files: [URL] = []
    @State private var search = ""
    @State private var searching = false
    @AppStorage("file-sort-by") private var sortBy = "name"
    @AppStorage("file-sort-descending") private var sortDescending = false
    @State private var metadata: [URL: URLResourceValues] = [:]
    @State private var busy = false
    @State private var waitingForPeerUpdate = false
    @State private var error: String?
    @State private var importing = false
    @State private var importingFolder = false
    @State private var nameAction: NameAction?
    @State private var name = ""
    @State private var namingError: String?
    @FocusState private var editingName: Bool
    @State private var export: ExportFile?
    @State private var history = false
    @State private var trash = false
    @State private var plugins = false
    @State private var merge: MergeReview?
    @State private var checkingMerge = true
    @State private var filePlugin: PluginFileTarget?
    @State private var activity = FileActivity()
    @State private var inbox = false
    @State private var languageSettings = false
    @State private var showingSettings = false
    @State private var scope = "文件"
    @State private var creating = false
    @State private var pending: (() -> Void)?
    @State private var moving: FileActionTarget?
    @State private var discarding: FileActionTarget?
    @State private var actionTarget: FileActionTarget?
    var body: some View {
        let atRoot = directory == nil || directory == space.root
        let favorites = atRoot ? activity.files(activity.favorites, space: space) : []
        let recent = atRoot ? activity.files(activity.recent, space: space) : []
        let scopes = ["文件"] + (recent.isEmpty ? [] : ["最近使用"]) + (favorites.isEmpty ? [] : ["收藏"])
        let selection = scopes.contains(scope) ? scope : "文件"
        let ordered = sortedFiles
        let folders = atRoot && selection == "文件" ? Array(ordered.lazy.filter { LocalSpace.isDirectory($0) }.prefix(4)) : []
        List {
            if atRoot { libraryHeader(folders).listRowSeparator(.hidden) }
            if !folders.isEmpty && ordered.count > folders.count && scopes.count == 1 {
                Text(tr("文件")).font(.headline).listRowSeparator(.hidden)
            }
            if scopes.count > 1 {
                Picker(tr("资料"), selection: Binding(get: { selection }, set: { scope = $0 })) {
                    ForEach(scopes, id: \.self) { label in Text(tr(label)).tag(label) }
                }.pickerStyle(.segmented).listRowSeparator(.hidden)
            }
            if selection != "文件" {
                ForEach(selection == "收藏" ? favorites : recent, id: \.self) { file in
                    fileRow(file, showPath: true)
                }
            } else {
                if let directory, !atRoot {
                    directoryHeader(directory).listRowSeparator(.hidden)
                }
                ForEach(ordered.filter { !folders.contains($0) }, id: \.self) { file in
                    fileRow(file)
                }
                if files.isEmpty {
                    LibraryEmptyState(icon: "folder.badge.plus", title: tr("从一份资料开始"),
                                      hint: tr("可以新建笔记、表格或导入文件。")) {
                        creationMenu(expanded: true)
                        if atRoot {
                            Button(action: scan) {
                                Text(tr("扫码连接电脑上的空间")).font(.headline)
                                    .frame(maxWidth: .infinity, minHeight: 46)
                                    .background(Color.libraryBlue.opacity(0.08), in: RoundedRectangle(cornerRadius: 14))
                            }.foregroundStyle(Color.libraryBlue)
                        }
                    }.listRowSeparator(.hidden)
                }
            }
            Color.clear.frame(height: 72).listRowSeparator(.hidden).accessibilityHidden(true)
        }
        .listStyle(.plain).scrollContentBackground(.hidden)
        .onChange(of: directory) { _, _ in scope = "文件" }
        .background(Color(uiColor: .systemBackground))
        .disabled(busy || checkingMerge || merge != nil)
        .navigationTitle("")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .topBarLeading) {
                HStack(spacing: 4) {
                    if let directory, directory != space.root {
                        Button {
                            self.directory = directory.deletingLastPathComponent()
                            search = ""
                            reload()
                        } label: {
                            Image(systemName: "arrow.left").frame(width: 40, height: 44)
                        }.accessibilityLabel(tr("上一级")).disabled(busy)
                    }
                    Button(action: chooseSpace) {
                        HStack(spacing: 7) {
                            if atRoot {
                                Image(systemName: "square.3.layers.3d").foregroundStyle(Color.libraryBlue)
                                    .frame(width: 32, height: 32)
                                    .background(Color.libraryBlue.opacity(0.1), in: RoundedRectangle(cornerRadius: 10))
                            }
                            Text(spaceName).font(.headline).lineLimit(1)
                            Image(systemName: "chevron.down").font(.caption)
                        }.frame(minHeight: 44).contentShape(Rectangle())
                    }.accessibilityLabel(tr("切换空间")).accessibilityValue(spaceName)
                }.buttonStyle(.plain).foregroundStyle(Color(uiColor: .label))
            }
            if !atRoot {
                ToolbarItem(placement: .topBarTrailing) {
                    Button { searching = true } label: {
                        Image(systemName: "magnifyingglass").foregroundStyle(Color(uiColor: .label))
                    }.accessibilityLabel(tr("搜索")).disabled(busy)
                }
            }
            ToolbarItem(placement: .topBarTrailing) {
                if atRoot {
                    Button { showingSettings = true } label: {
                        Image(systemName: "gearshape").foregroundStyle(Color(uiColor: .label))
                    }.accessibilityLabel(tr("设置")).disabled(busy)
                } else {
                    folderMenu
                }
            }
        }
        .accessibilityHidden(showingSettings)
        .fullScreenCover(isPresented: $showingSettings, onDismiss: finishMenu) {
            librarySettings
        }
        .overlay(alignment: .bottomTrailing) {
            creationMenu().padding(18).disabled(busy || checkingMerge || merge != nil)
        }
        .overlay(alignment: .bottom) { if busy { ProgressView(tr("正在处理…")).padding().background(.regularMaterial).clipShape(.capsule) } }
        .sheet(isPresented: $languageSettings) { LanguageSettings() }
        .alert(tr("操作未完成"), isPresented: Binding(get: { error != nil }, set: { if !$0 { error = nil } })) { Button(tr("好"), role: .cancel) {} } message: { Text(error ?? "") }
        .fileImporter(isPresented: $importing, allowedContentTypes: [.data], allowsMultipleSelection: false) { result in
            switch result {
            case .success(let urls): if let url = urls.first { operate { let file = try space.importFile(url, in: directory); return { open(file) } } }
            case .failure(let failure): error = failure.localizedDescription
            }
        }
        .sheet(item: $nameAction, onDismiss: { namingError = nil }) { action in
            namingSheet(action)
        }
        .fileImporter(isPresented: $importingFolder, allowedContentTypes: [.folder]) { result in
            switch result {
            case .success(let source): operate { _ = try space.importFolder(source, in: directory); return {} }
            case .failure(let failure): error = failure.localizedDescription
            }
        }
        .sheet(item: $export, onDismiss: clearExports) { item in ShareFileView(url: item.url) }
        .fullScreenCover(isPresented: $searching) {
            SpaceSearchView(space: space, spaceName: spaceName) { match in
                searching = false
                DispatchQueue.main.async {
                    if let onSearch, match.tableId != nil { onSearch(match) }
                    else { open(match.file) }
                }
            }
        }
        .sheet(isPresented: $history) { HistoryView(space: space) }
        .sheet(isPresented: $inbox, onDismiss: reload) { ShareInboxView(space: space, initialDirectory: directory ?? space.root, onSaved: reload) }
        .fullScreenCover(isPresented: Binding(get: { merge != nil }, set: { _ in })) {
            if let merge { MergeReviewView(space: space, onFinish: { self.merge = nil; reload() }, review: merge) }
        }
        .sheet(isPresented: $trash, onDismiss: reload) { TrashView(space: space) }
        .fullScreenCover(isPresented: $plugins, onDismiss: { reload(); onPluginsChanged() }) {
            NavigationStack {
                NativePluginManagerView(space:space, spaceName:spaceName) { file in
                    plugins = false
                    DispatchQueue.main.asyncAfter(deadline:.now()+0.3) { onOpen(file) }
                }
                .navigationTitle(tr("插件")).navigationBarTitleDisplayMode(.inline)
                .toolbar { ToolbarItem(placement:.cancellationAction) { Button(tr("返回")) { plugins = false } } }
            }
        }
        .sheet(isPresented: $creating, onDismiss: finishMenu) {
            let parent = directory ?? space.root
            menuSheet(tr("新建到「{0}」", parent.path == space.root.path ? spaceName : parent.lastPathComponent), height: 296, close: { creating = false }) {
                action(tr("新建笔记"), icon: "doc.badge.plus") { create(markdown: true) }
                action(tr("新建 .eidos 文件"), icon: "tablecells") { create(markdown: false) }
                action(tr("新建文件夹"), icon: "folder.badge.plus") { name = ""; nameAction = NameAction(source: nil) }
                action(tr("导入文件"), icon: "square.and.arrow.down") { importing = true }
                action(tr("导入文件夹"), icon: "folder") { importingFolder = true }
            }
        }
        .sheet(item: $actionTarget, onDismiss: finishMenu) { target in
            menuSheet(target.url.lastPathComponent, height: LocalSpace.isDirectory(target.url) ? 359 : 407, close: { actionTarget = nil }) {
                fileActions(target.url, inSheet: true)
            }
        }
        .sheet(item: $moving, onDismiss: finishMenu) { target in
            MoveDestination(space: space, spaceName: spaceName, source: target.url) { parent in
                pending = { operate { _ = try space.move(target.url, into: parent); return {} } }
                moving = nil
            }
        }
        .sheet(item: $discarding, onDismiss: finishMenu) { target in
            TrashConfirmation(file: target.url, cancel: { discarding = nil }) {
                pending = { operate { try space.trash(target.url); return {} } }
                discarding = nil
            }
        }
        .onAppear(perform: reload)
        .onReceive(NotificationCenter.default.publisher(for: PeerAutoSync.changed)) { notification in
            if notification.object as? URL == space.root && !busy {
                waitingForPeerUpdate = false
                if let directory, !FileManager.default.fileExists(atPath: directory.path) { self.directory = space.root }
                reload()
            }
        }
        .onReceive(NotificationCenter.default.publisher(for: PeerAutoSync.settled)) { notification in
            if let root = notification.object as? URL, LocalSpace.storageIdentity(root) == LocalSpace.storageIdentity(space.root) && waitingForPeerUpdate {
                waitingForPeerUpdate = false
                if let directory, !FileManager.default.fileExists(atPath: directory.path) { self.directory = space.root }
                reload()
            }
        }
        .onReceive(NotificationCenter.default.publisher(for: FileActivity.changed).receive(on: RunLoop.main)) { notification in
            guard notification.object as? URL == space.root else { return }
            if let updated = try? FileActivity.load(space) { activity = updated }
        }
        .fullScreenCover(item: $filePlugin, onDismiss: reload) { target in
            MobilePluginCover(space: space, title: target.file.lastPathComponent, plugin: target.view.plugin,
                view: target.view.view, filePath: FileActivity.path(target.file, space: space),
                open: { file in filePlugin = nil; onOpen(file) }, close: { filePlugin = nil })
        }
        .onChange(of: scenePhase) { _, phase in if phase == .active && !busy { reload() } }
    }
    private func namingSheet(_ action: NameAction) -> some View {
        let entered = name.trimmingCharacters(in: .whitespacesAndNewlines)
        let parent = directory ?? space.root
        let destination = parent == space.root ? spaceName : FileActivity.path(parent, space: space)
        return ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                HStack {
                    Text(action.title).font(.headline)
                    Spacer()
                    Button { nameAction = nil } label: {
                        Image(systemName: "xmark").frame(width: 44, height: 44)
                    }.foregroundStyle(.secondary).accessibilityLabel(tr("取消"))
                }
                HStack {
                    TextField(tr("名称"), text: $name).focused($editingName)
                        .autocorrectionDisabled().textInputAutocapitalization(.never)
                        .onChange(of: name) { _, _ in namingError = nil }
                    if let markdown = action.markdown {
                        let suffix = markdown ? ".md" : ".eidos"
                        if !entered.lowercased().hasSuffix(suffix) { Text(suffix).foregroundStyle(.secondary) }
                    }
                }.padding(.horizontal, 14).frame(minHeight: 48)
                    .background(Color.secondary.opacity(0.09), in: RoundedRectangle(cornerRadius: 14))
                if let namingError {
                    Text(namingError).font(.subheadline).foregroundStyle(.red)
                } else {
                    Text(tr("保存到 {0}", destination)).font(.subheadline).foregroundStyle(.secondary)
                        .lineLimit(2).truncationMode(.head)
                }
                Button {
                    saveName(action, entered: entered, parent: parent)
                } label: {
                    Text(action.markdown == nil ? tr("保存") : tr("创建"))
                        .font(.headline).frame(maxWidth: .infinity, minHeight: 46)
                }.foregroundStyle(.white).background(Color.libraryBlue, in: RoundedRectangle(cornerRadius: 14))
                    .disabled(entered.isEmpty).opacity(entered.isEmpty ? 0.45 : 1)
            }.padding(.horizontal, 20).padding(.vertical, 14)
        }.disabled(busy).interactiveDismissDisabled(busy)
            .presentationDetents([.height(238), .large]).presentationDragIndicator(.visible)
            .onAppear { editingName = true }
    }

    private func saveName(_ action: NameAction, entered: String, parent: URL) {
        guard !busy, !entered.isEmpty else { return }
        busy = true
        LocalSpace.io.async {
            do {
                var created: URL?
                if let source = action.source {
                    _ = try space.rename(source, to: entered)
                } else if let markdown = action.markdown {
                    created = try space.create(markdown: markdown, in: parent, named: entered)
                } else {
                    _ = try space.createFolder(entered, in: parent)
                }
                DispatchQueue.main.async { [created] in
                    busy = false
                    nameAction = nil
                    reload()
                    if let created { openFile(created) }
                }
            } catch {
                DispatchQueue.main.async { busy = false; namingError = error.localizedDescription }
            }
        }
    }

    private func creationMenu(expanded: Bool = false) -> some View {
        Button { creating = true } label: {
            if expanded {
                Text(tr("新建资料")).font(.headline).foregroundStyle(.white)
                    .frame(maxWidth: .infinity, minHeight: 46)
                    .background(Color.libraryBlue, in: RoundedRectangle(cornerRadius: 14))
            } else {
                Image(systemName: "plus").font(.title2.weight(.medium)).frame(width: 54, height: 54)
                    .foregroundStyle(.white).background(Color.libraryBlue, in: Circle())
                    .shadow(color: .blue.opacity(0.23), radius: 7, y: 4)
            }
        }.accessibilityLabel(expanded ? tr("新建资料") : tr("添加文件"))
    }

    private var folderMenu: some View {
        Menu {
            Menu(tr("排序"), systemImage: "arrow.up.arrow.down") { sortOptions }
            Button(tr("本地版本"), systemImage: "clock.arrow.circlepath") { history = true }
            Button(tr("插件"), systemImage: "puzzlepiece.extension") { plugins = true }
            Button(tr("语言"), systemImage: "globe") { languageSettings = true }
            Button(tr("回收站"), systemImage: "trash") { trash = true }
            Button(tr("接收分享"), systemImage: "tray.and.arrow.down") { inbox = true }
            Button(tr("导出 Space"), systemImage: "square.and.arrow.up") { share(space.root) }
        } label: { Image(systemName: "ellipsis").foregroundStyle(Color(uiColor: .label)) }
            .accessibilityLabel(tr("Space 操作")).disabled(busy)
    }

    private var librarySettings: some View {
        LibrarySettings(spaceName: spaceName, route: { destination in
            pending = {
                switch destination {
                case .spaces: chooseSpace()
                case .sync: openSync()
                case .plugins: plugins = true
                case .history: history = true
                case .importFile: importing = true
                case .importFolder: importingFolder = true
                case .export: share(space.root)
                case .trash: trash = true
                case .inbox: inbox = true
                }
            }
            showingSettings = false
        }) { sortOptions }
    }

    private var sortOptions: some View {
        Group {
            Picker(tr("排序依据"), selection: $sortBy) {
                Text(tr("名称")).tag("name")
                Text(tr("修改时间")).tag("modified")
                Text(tr("类型")).tag("type")
            }
            Picker(tr("排序方向"), selection: $sortDescending) {
                Text(tr("升序")).tag(false)
                Text(tr("降序")).tag(true)
            }
            Text(tr("文件夹始终置顶"))
        }
    }

    private func folderBadge(_ index: Int, size: CGFloat = 56) -> some View {
        let colors: [Color] = [
            Color(red: 0.22, green: 0.39, blue: 0.97), Color(red: 0.96, green: 0.43, blue: 0.22),
            Color(red: 0.04, green: 0.53, blue: 0.43), Color(red: 0.49, green: 0.32, blue: 0.84)
        ]
        let symbols = ["map", "book", "square.grid.2x2", "cup.and.saucer"]
        return Image(systemName: "folder.fill").resizable().scaledToFit()
            .foregroundStyle(colors[index % colors.count].gradient)
            .frame(width: size, height: size * 0.84)
            .overlay {
                Image(systemName: symbols[index % symbols.count])
                    .font(.system(size: size * 0.31, weight: .medium))
                    .foregroundStyle(.white).offset(y: size * 0.08)
            }.accessibilityHidden(true)
    }

    private func directoryHeader(_ folder: URL) -> some View {
        let parent = folder.deletingLastPathComponent()
        return VStack(alignment: .leading, spacing: 12) {
            HStack(spacing: 8) {
                Button(tr("资料库")) { directory = space.root; search = ""; reload() }
                Text("/").accessibilityHidden(true)
                if parent.standardizedFileURL.path != space.root.standardizedFileURL.path {
                    Button(FileActivity.path(parent, space: space)) { directory = parent; search = ""; reload() }
                        .lineLimit(1).truncationMode(.head)
                } else {
                    Text(tr("文件夹"))
                }
            }.font(.subheadline).foregroundStyle(.secondary).frame(minHeight: 36)
            HStack {
                Text(folder.lastPathComponent).font(.largeTitle.bold()).lineLimit(2).truncationMode(.middle)
                Spacer(minLength: 12)
                folderBadge(folderIndex, size: 66)
            }
            HStack {
                Text(tr("{0} 个项目", files.count)).font(.headline)
                Spacer()
                Menu { sortOptions } label: {
                    Image(systemName: "arrow.up.arrow.down").frame(width: 44, height: 44)
                }.accessibilityLabel(tr("排序"))
            }
        }.buttonStyle(.plain)
    }

    private func libraryHeader(_ folders: [URL]) -> some View {
        return VStack(alignment: .leading, spacing: 16) {
            Text(tr("资料库")).font(.title.bold()).padding(.top, 6)
            HStack(spacing: 0) {
                Button { searching = true } label: {
                    Label(tr("搜索资料与记录"), systemImage: "magnifyingglass")
                        .foregroundStyle(.secondary).font(.subheadline).padding(.leading, 14)
                        .frame(maxWidth: .infinity, minHeight: 46, alignment: .leading).contentShape(Rectangle())
                }
                Button(action: scan) {
                    Image(systemName: "qrcode.viewfinder").font(.title3).foregroundStyle(.tint).frame(width: 48, height: 46)
                }.accessibilityLabel(tr("扫码打开 Space"))
            }.background(Color.secondary.opacity(0.085), in: RoundedRectangle(cornerRadius: 14))
            if !folders.isEmpty {
                Text(tr("文件夹")).font(.headline)
                LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 12), count: 4)) {
                    ForEach(Array(folders.enumerated()), id: \.element) { index, folder in
                        Button { open(folder, badge: index) } label: {
                            VStack(spacing: 7) {
                                folderBadge(index)
                                Text(folder.lastPathComponent).font(.subheadline.weight(.semibold)).lineLimit(1).truncationMode(.middle)
                            }.frame(maxWidth: .infinity)
                        }.accessibilityIdentifier(folder.lastPathComponent).contextMenu { fileActions(folder) }.accessibilityAction(named: Text(tr("更多 ") + folder.lastPathComponent)) { actionTarget = FileActionTarget(url: folder) }
                    }
                }
            }
        }.buttonStyle(.plain).padding(.bottom, 6)
    }

    private func fileRow(_ file: URL, showPath: Bool = false) -> some View {
        let folder = metadata[file]?.isDirectory ?? LocalSpace.isDirectory(file)
        let ext = file.pathExtension.lowercased()
        let photo = UTType(filenameExtension: ext)?.conforms(to: .image) == true
        let color: Color = folder ? .orange : ext == "eidos" || photo ? .libraryBlue :
            ["md", "markdown"].contains(ext) ? .orange : ext == "pdf" ? .red : .purple
        let kind = folder ? tr("文件夹") : ext == "eidos" ? "Eidos" : ["md", "markdown"].contains(ext) ? "Markdown" : ext.uppercased()
        let symbol = folder ? "folder" : ext == "eidos" ? "tablecells" : photo ? "photo" : "doc.text"
        return HStack(spacing: 12) {
            Button { open(file) } label: {
                HStack(spacing: 16) {
                    Image(systemName: symbol)
                        .font(.title3).frame(width: 40, height: 40)
                        .foregroundStyle(color)
                        .background(color.opacity(0.1), in: RoundedRectangle(cornerRadius: 12))
                    VStack(alignment: .leading, spacing: 4) {
                        Text(folder || ext.isEmpty ? file.lastPathComponent : file.deletingPathExtension().lastPathComponent).fontWeight(.medium).lineLimit(1).truncationMode(.middle)
                        if showPath {
                            Text(FileActivity.path(file, space: space))
                                .font(.caption).foregroundStyle(.secondary).lineLimit(1)
                        } else if let date = metadata[file]?.contentModificationDate {
                            HStack(spacing: 7) {
                                if !kind.isEmpty { Text(kind); Text("·") }
                                Text(date, style: Calendar.current.isDateInToday(date) ? .time : .date)
                            }.font(.caption).foregroundStyle(.secondary)
                        }
                    }.frame(maxWidth: .infinity, alignment: .leading)
                }.frame(minHeight: 44).contentShape(Rectangle())
            }.buttonStyle(.plain).accessibilityIdentifier(showPath ? "recent-" + file.path : file.lastPathComponent)
                // The native context menu cooperates with List scrolling on
                // iOS 17; a custom long-press recognizer consumes row drags.
                .contextMenu { fileActions(file) }
            Button { actionTarget = FileActionTarget(url: file) } label: {
                Image(systemName: "ellipsis").font(.subheadline).foregroundStyle(.secondary).frame(width: 44, height: 44).contentShape(Rectangle())
            }.buttonStyle(.plain).accessibilityLabel(tr("更多 ") + file.lastPathComponent)
        }.foregroundStyle(.primary).listRowSeparator(.visible, edges: .bottom)
    }
    private func finishMenu() {
        let completion = pending
        pending = nil
        completion?()
    }

    private func afterMenu(inSheet: Bool, _ perform: @escaping () -> Void) {
        guard inSheet else { perform(); return }
        pending = perform
        creating = false
        actionTarget = nil
    }

    private func action(_ title: String, icon: String, inSheet: Bool = true, destructive: Bool = false, perform: @escaping () -> Void) -> some View {
        Button(role: destructive ? .destructive : nil) { afterMenu(inSheet: inSheet, perform) } label: {
            if inSheet {
                HStack(spacing: 12) {
                    Image(systemName: icon).foregroundStyle(destructive ? Color.red : Color.libraryBlue).frame(width: 22)
                    Text(title).font(.body.weight(.medium)).foregroundStyle(destructive ? Color.red : Color.primary)
                    Spacer()
                    Image(systemName: "chevron.right").font(.caption.weight(.medium)).foregroundStyle(.secondary)
                }.frame(minHeight: 48).contentShape(Rectangle()).overlay(alignment: .bottom) { Rectangle().fill(Color.secondary.opacity(0.16)).frame(height: 0.5) }.padding(.horizontal, 22)
            } else {
                Label(title, systemImage: icon)
            }
        }
    }
    @ViewBuilder private func fileActions(_ file: URL, inSheet: Bool = false) -> some View {
        if !LocalSpace.isDirectory(file) {
            let service = MobilePluginService(space: space)
            Menu {
                Button(tr("内置打开方式"), systemImage: "doc") {
                    afterMenu(inSheet: inSheet) { open(file, builtIn: true) }
                }
                ForEach((try? service.fileViews(file)) ?? []) { view in
                    Button(view.title, systemImage: "puzzlepiece.extension") {
                        afterMenu(inSheet: inSheet) { filePlugin = PluginFileTarget(file: file, view: view) }
                    }
                }
                if service.hasFileDefault(file) {
                    Button(tr("为 {0} 文件恢复内置打开方式", "." + file.pathExtension.lowercased()), systemImage: "arrow.counterclockwise") {
                        service.clearFileDefault(file)
                        actionTarget = nil
                    }
                }
            } label: {
                Label { Text(tr("打开方式")).font(.body.weight(.medium)) } icon: {
                    Image(systemName: "arrow.up.forward.app").foregroundStyle(Color.libraryBlue)
                }.frame(maxWidth: .infinity, alignment: .leading).frame(minHeight: 48)
                    .overlay(alignment: .bottom) { Rectangle().fill(Color.secondary.opacity(0.16)).frame(height: 0.5) }
                    .padding(.horizontal, 22)
            }
        }
        action(activity.favorites.contains(FileActivity.path(file, space: space)) ? tr("取消收藏") : tr("收藏"), icon: "star", inSheet: inSheet) {
            do {
                let path = FileActivity.path(file, space: space)
                if activity.favorites.contains(path) { activity.favorites.removeAll { $0 == path } } else { activity.favorites.append(path) }
                try activity.save(space)
            } catch { self.error = error.localizedDescription }
        }
        action(tr("重命名"), icon: "pencil", inSheet: inSheet) { name = file.lastPathComponent; nameAction = NameAction(source: file) }
        action(tr("移动到…"), icon: "folder", inSheet: inSheet) { moving = FileActionTarget(url: file) }
        action(tr("制作副本"), icon: "square.on.square", inSheet: inSheet) { operate { _ = try space.duplicate(file); return {} } }
        action(LocalSpace.isDirectory(file) ? tr("导出文件夹") : tr("导出文件"), icon: "square.and.arrow.up", inSheet: inSheet) { share(file) }
        action(tr("移到回收站"), icon: "trash", inSheet: inSheet, destructive: true) { discarding = FileActionTarget(url: file) }
    }
    private func open(_ file: URL, builtIn: Bool = false, badge: Int? = nil) {
        do {
            let path = FileActivity.path(file, space: space)
            activity.recent.removeAll { $0 == path }; activity.recent.insert(path, at: 0)
            activity.recent = Array(activity.recent.prefix(12)); try activity.save(space)
        } catch { self.error = error.localizedDescription; return }
        if LocalSpace.isDirectory(file) {
            if directory == nil || directory == space.root { folderIndex = badge ?? 0 }
            directory = file
            search = ""
            reload()
        } else { openFile(file, builtIn: builtIn) }
    }
    private func openFile(_ file: URL, builtIn: Bool = false) {
        if !builtIn, let view = MobilePluginService(space: space).defaultFileView(file) {
            filePlugin = PluginFileTarget(file: file, view: view)
        } else if ["md", "markdown", "eidos"].contains(file.pathExtension.lowercased()) { onOpen(file) }
        else { share(file) }
    }
    private func share(_ file: URL) { operate { let copy = try space.exportSnapshot(file); return { export = ExportFile(url: copy) } } }
    private func reload() {
        // Foreground resume can race an expiring background checkout. Keep the
        // ready list until its serialized IO boundary has finished recovering.
        waitingForPeerUpdate = !PeerAutoSync.withBrowseRead {
            do {
                activity = try FileActivity.load(space)
                files = try space.files(in: directory)
                metadata = Dictionary(uniqueKeysWithValues: files.map { ($0, (try? $0.resourceValues(forKeys: [.isDirectoryKey, .contentModificationDateKey])) ?? URLResourceValues()) })
            } catch { self.error = error.localizedDescription }
        }
        checkingMerge = true
        LocalSpace.io.async {
            do {
                let review = try MergeReview.load(space)
                DispatchQueue.main.async { merge = review; checkingMerge = false }
            } catch { DispatchQueue.main.async { self.error = error.localizedDescription; checkingMerge = false } }
        }
    }
    private var sortedFiles: [URL] {
        files.sorted { left, right in
            let leftDirectory = metadata[left]?.isDirectory == true
            let rightDirectory = metadata[right]?.isDirectory == true
            if leftDirectory != rightDirectory { return leftDirectory }
            var comparison = ComparisonResult.orderedSame
            if sortBy == "modified" {
                comparison = (metadata[left]?.contentModificationDate ?? .distantPast).compare(metadata[right]?.contentModificationDate ?? .distantPast)
            } else if sortBy == "type" && !leftDirectory {
                comparison = left.pathExtension.localizedStandardCompare(right.pathExtension)
            }
            if comparison == .orderedSame { comparison = left.lastPathComponent.localizedStandardCompare(right.lastPathComponent) }
            if comparison == .orderedSame { comparison = left.path.compare(right.path) }
            return sortDescending ? comparison == .orderedDescending : comparison == .orderedAscending
        }
    }
    private func create(markdown: Bool) {
        name = ""
        nameAction = NameAction(source: nil, markdown: markdown)
    }
    private func operate(_ action: @escaping () throws -> (() -> Void)) {
        guard !busy else { return }; busy = true
        LocalSpace.io.async {
            do { let completion = try action(); DispatchQueue.main.async { busy = false; reload(); completion() } }
            catch { DispatchQueue.main.async { busy = false; self.error = error.localizedDescription } }
        }
    }
    private func clearExports() {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent("Exports")
        LocalSpace.io.async { try? FileManager.default.removeItem(at: root) }
    }
}

struct LibraryEmptyState<Actions: View>: View {
    let icon: String
    let title: String
    let hint: String
    @ViewBuilder let actions: () -> Actions

    var body: some View {
        VStack(spacing: 0) {
            Image(systemName: icon).font(.system(size: 42, weight: .light))
                .foregroundStyle(Color.libraryBlue).frame(height: 44).accessibilityHidden(true)
            Text(title).font(.title2.bold()).padding(.top, 28)
            Text(hint).font(.subheadline).foregroundStyle(.secondary).padding(.top, 14)
            VStack(spacing: 14) { actions() }.padding(.top, 57)
        }.buttonStyle(.plain).multilineTextAlignment(.center)
            .frame(maxWidth: .infinity).padding(.top, 28).padding(.bottom, 24)
    }
}

struct ShareFileView: UIViewControllerRepresentable {
    let url: URL
    func makeUIViewController(context: Context) -> UIActivityViewController { UIActivityViewController(activityItems: [url], applicationActivities: nil) }
    func updateUIViewController(_ controller: UIActivityViewController, context: Context) {}
}

private struct MoveDestination: View {
    let space: LocalSpace
    let spaceName: String
    let source: URL
    let move: (URL) -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var parent: URL?
    @State private var folders: [URL] = []
    @State private var error: String?

    var body: some View {
        let current = parent ?? space.root
        VStack(spacing: 0) {
            HStack {
                Text(tr("移动 {0}", source.lastPathComponent)).font(.headline).lineLimit(1).truncationMode(.middle)
                Spacer()
                Button { dismiss() } label: {
                    Image(systemName: "xmark").foregroundStyle(.secondary).frame(width: 44, height: 44)
                }.accessibilityLabel(tr("取消"))
            }.padding(.top, 16)
            Button { parent = current.deletingLastPathComponent() } label: {
                HStack {
                    if current.path != space.root.path { Image(systemName: "chevron.left") }
                    Text(current.path == space.root.path ? spaceName : FileActivity.path(current, space: space))
                        .lineLimit(1).truncationMode(.head)
                }.font(.subheadline).frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
            }.disabled(current.path == space.root.path)
            ScrollView {
                if let error { Text(error).foregroundStyle(.red) }
                LazyVStack(spacing: 0) {
                    ForEach(folders, id: \.path) { folder in
                        Button { parent = folder } label: {
                            HStack {
                                Image(systemName: "folder").foregroundStyle(Color.libraryBlue)
                                Text(folder.lastPathComponent).foregroundStyle(.primary)
                                Spacer()
                                Image(systemName: "chevron.right").font(.caption).foregroundStyle(.secondary)
                            }.frame(minHeight: 52).contentShape(Rectangle()).overlay(alignment: .bottom) { Rectangle().fill(Color.secondary.opacity(0.16)).frame(height: 0.5) }
                        }.buttonStyle(.plain).accessibilityIdentifier("move-" + folder.lastPathComponent)
                    }
                }
            }.id(current.path)
            Button { move(current) } label: {
                Text(tr("移动到此处")).font(.headline).frame(maxWidth: .infinity, minHeight: 38)
            }.buttonStyle(.borderedProminent).buttonBorderShape(.roundedRectangle(radius: 14))
                .disabled(error != nil || current.path == source.deletingLastPathComponent().path)
                .padding(.vertical, 10)
        }.padding(.horizontal, 22).tint(.libraryBlue).presentationDetents([.medium, .large]).presentationDragIndicator(.visible)
        .onChange(of: current, initial: true) { _, url in
            do {
                folders = try space.files(in: url).filter { LocalSpace.isDirectory($0) && $0.path != source.path }
                error = nil
            } catch { folders = []; self.error = error.localizedDescription }
        }
    }
}

private func menuSheet<Content: View>(_ title: String, height: CGFloat, close: @escaping () -> Void, @ViewBuilder content: () -> Content) -> some View {
    ScrollView {
        VStack(alignment: .leading, spacing: 0) {
            HStack {
                Text(title).font(.headline).lineLimit(2)
                Spacer()
                Button(action: close) {
                    Image(systemName: "xmark").foregroundStyle(.secondary).frame(width: 44, height: 44)
                }.accessibilityLabel(tr("关闭"))
            }.padding(.leading, 22).padding(.trailing, 8).padding(.top, 12).padding(.bottom, 2)
            content()
        }
    }.buttonStyle(.plain).presentationDetents([.height(height), .large]).presentationDragIndicator(.visible)
}

struct TrashConfirmation: View {
    let file: URL
    let cancel: () -> Void
    let confirm: () -> Void

    var body: some View {
        let folder = LocalSpace.isDirectory(file)
        menuSheet(folder ? tr("删除这个文件夹？") : tr("删除这份文件？"), height: 278, close: cancel) {
            VStack(spacing: 12) {
                Text(tr(folder ? "「{0}」及其内容将从当前空间删除，下次同步时会从其他设备删除。" : "「{0}」将从当前空间删除，下次同步时会从其他设备删除。", file.lastPathComponent))
                    .font(.subheadline).foregroundStyle(.secondary).frame(maxWidth: .infinity, alignment: .leading).padding(.vertical, 10)
                Button(action: confirm) {
                    Text(tr("确认删除")).frame(maxWidth: .infinity, minHeight: 50)
                        .foregroundStyle(.white).background(.red, in: RoundedRectangle(cornerRadius: 14))
                }
                Button(action: cancel) {
                    Text(tr("取消")).frame(maxWidth: .infinity, minHeight: 50)
                        .foregroundStyle(.tint).background(Color.secondary.opacity(0.08), in: RoundedRectangle(cornerRadius: 14))
                }
            }.font(.headline).padding(.horizontal, 22)
        }
    }
}
