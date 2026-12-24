import SwiftUI
import WebKit
import UniformTypeIdentifiers

private struct ManagedPlugin: Identifiable {
    let manifest: [String:Any]
    let enabled: Bool
    var id: String { manifest["id"] as? String ?? "" }
    var name: String { manifest["name"] as? String ?? id }
    var version: String { manifest["version"] as? String ?? "" }
    var isTheme: Bool { manifest["kind"] as? String == "theme" }
}

private struct PluginInstallReview {
    let manifest: [String: Any]
    let revision: String
    let origin: String
    let fileExtensions: [String]
}

private struct PluginInstallCheckbox: ToggleStyle {
    func makeBody(configuration: Configuration) -> some View {
        Button { configuration.isOn.toggle() } label: {
            HStack(alignment: .firstTextBaseline, spacing: 10) {
                Image(systemName: configuration.isOn ? "checkmark.square.fill" : "square")
                    .foregroundStyle(configuration.isOn ? Color.accentColor : Color.secondary)
                    .accessibilityHidden(true)
                configuration.label
            }
            .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityRepresentation {
            Toggle(isOn: configuration.$isOn) { configuration.label }
                .toggleStyle(.switch)
        }
    }
}

private struct PluginPermission: Identifiable {
    let symbol: String
    let title: String
    let explanation: String
    var id: String { symbol }
    init(_ symbol: String, _ title: String, _ explanation: String) {
        self.symbol = symbol
        self.title = title
        self.explanation = explanation
    }
}

private func permissionRows(_ manifest: [String:Any]) -> [PluginPermission] {
    let writes = ["views","actions","hooks"].contains { key in
        (manifest[key] as? [[String:Any]] ?? []).contains { $0["access"] as? String == "write" }
    }
    var rows = [PluginPermission("doc.text", writes ? tr("读写所选资料") : tr("读取所选资料"),
                                 writes ? tr("可读取和修改所选文件或数据表。") : tr("可读取所选文件或数据表。"))]
    if let files = (manifest["workspace"] as? [String:Any])?["files"], files as? Bool == true || files is [String:Any] {
        let write = files as? Bool == true || (files as? [String:Any])?["write"] as? Bool == true
        rows.append(PluginPermission("folder", write ? tr("读写空间文件") : tr("读取空间文件"),
                                     write ? tr("可读取和修改当前 Space 的普通文件。") : tr("可读取当前 Space 的普通文件。")))
    }
    if !(manifest["hooks"] as? [[String:Any]] ?? []).isEmpty {
        rows.append(PluginPermission("arrow.triangle.2.circlepath", tr("自动处理"), tr("会在本地保存或重命名后自动处理当前文档。")))
    }
    if manifest["connections"] != nil {
        rows.append(PluginPermission("link", tr("外部连接"), tr("可通过已配置的连接发送资料；密钥由本机保管。")))
    }
    let browser = manifest["browser"] as? [String:Any]
    let origins = browser?["networkOrigins"] as? [String] ?? []
    rows.append(PluginPermission("globe", tr("网络访问"),
                                 origins.isEmpty ? tr("不允许联网") : origins.map { tr("允许联网：") + $0 }.joined(separator:"\n")))
    if browser?["workers"] as? Bool == true {
        rows.append(PluginPermission("cpu", tr("本地计算"), tr("允许本地 Worker")))
    }
    return rows
}

private struct PluginPermissionList: View {
    let manifest: [String:Any]
    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Text(tr("需要的权限")).font(.headline).padding(.top, 18).padding(.bottom, 6)
            ForEach(permissionRows(manifest)) { row in
                HStack(spacing: 12) {
                    Image(systemName: row.symbol).foregroundStyle(.secondary).frame(width: 21)
                    VStack(alignment:.leading, spacing:3) {
                        Text(row.title).font(.subheadline.weight(.semibold))
                        Text(row.explanation).font(.caption).foregroundStyle(.secondary).fixedSize(horizontal:false, vertical:true)
                    }
                }.padding(.vertical, 11)
                Divider()
            }
        }
    }
}

@MainActor
private final class NativePluginManagerModel: ObservableObject {
    @Published var installed: [ManagedPlugin] = []
    @Published var market: [[String:Any]] = []
    @Published var busy = false
    /// Plugin whose install/update is in flight (prepare/download or final install);
    /// only that plugin's button shows inline activity. Cleared when the operation
    /// finishes, fails, or is abandoned, restoring its button.
    @Published var activeInstallID: String?
    @Published var loadingMarket = false
    @Published var marketLoaded = false
    @Published var marketError: String?
    @Published var marketSource: MarketRegistrySource?
    @Published var error: String?
    @Published var review: PluginInstallReview?
    @Published var importProblem: String?
    @Published var completedID: String?
    @Published var setFileDefaults = false
    var marketNotice: String? {
        guard marketLoaded, marketError == nil else { return nil }
        switch marketSource {
        case .cache:
            return tr("暂时无法获取最新目录，正在显示上次缓存的目录。")
        case .bundled:
            return tr("暂时无法获取最新目录，正在显示应用内置的插件目录。")
        case .preview, .network, nil:
            return nil
        }
    }
    private let service: MobilePluginService
    private let queue = DispatchQueue(label:"space.eidos.plugins.manager")
    init(space: LocalSpace) { service = MobilePluginService(space:space) }
    private func background<T>(_ operation: @escaping () throws -> T) async throws -> T {
        try await withCheckedThrowingContinuation { continuation in
            queue.async {
                do { continuation.resume(returning:try operation()) }
                catch { continuation.resume(throwing:error) }
            }
        }
    }
    private func call(_ method: String, _ params: [String:Any] = [:]) async throws -> Any {
        try await background { try self.service.handle(method,params) }
    }
    func refresh() async throws {
        installed = (try await call("list") as? [[String:Any]] ?? []).compactMap { record in
            guard let manifest = record["manifest"] as? [String:Any] else { return nil }
            return ManagedPlugin(manifest:manifest,enabled:record["enabled"] as? Bool == true)
        }
    }
    func run(installing installID: String? = nil, refreshAfter: Bool = true, _ operation: @escaping () async throws -> Void) {
        guard !busy else { return }; busy = true; error = nil
        if let installID { activeInstallID = installID }
        Task {
            defer { busy = false; activeInstallID = nil }
            do { try await operation(); if refreshAfter { try await refresh() } }
            catch { self.error = error.localizedDescription }
        }
    }
    func browse() {
        guard !loadingMarket else { return }; loadingMarket = true; marketError = nil
        Task {
            defer { loadingMarket = false }
            do { try await loadMarket(); marketLoaded = true }
            catch { self.marketError = error.localizedDescription }
        }
    }
    private func loadMarket() async throws {
        let result = try await background { try self.service.registryResult() }
        let entries = result.entries
        var seen = Set<String>()
        let mapped = try entries.map { entry -> [String: Any] in
            let release = try MobileMarketRelease(entry)
            guard seen.insert(release.id).inserted else { throw LocalError.message(tr("无效市场条目")) }
            var display = entry
            if let labels = entry["localization"] as? [String: Any],
               let messages = labels["messages"] as? [String: [String: String]],
               let strings = messages[AppLanguage.localeTag] ?? messages[AppLanguage.locale] {
                for field in ["name", "description"] {
                    guard let token = labels[field] as? String,
                          let text = strings[token.trimmingCharacters(in: CharacterSet(charactersIn: "%"))],
                          !text.isEmpty else { continue }
                    display[field] = String(text.prefix(field == "name" ? 128 : 1024))
                }
            }
            return display
        }
        market = mapped
        marketSource = result.source
    }
    func prepare(entry: [String: Any]) {
        let pluginID = entry["id"] as? String ?? ""
        run(installing: pluginID.isEmpty ? nil : pluginID) {
            let release = try MobileMarketRelease(entry)
            let prepared = try await self.background { try self.service.prepareMarket(release) }
            try await self.reviewPackage(prepared)
        }
    }
    func importFile(_ url: URL) {
        run {
            let access = url.startAccessingSecurityScopedResource()
            defer { if access { url.stopAccessingSecurityScopedResource() } }
            do {
                let prepared = try await self.background { try self.service.prepareImport(url) }
                try await self.reviewPackage(prepared)
            } catch let issue as NativePluginValidator.Rejected {
                self.importProblem = issue.localizedDescription
            } catch let issue as LocalError {
                self.importProblem = issue.localizedDescription
            } catch {
                self.importProblem = tr("文件无法读取或插件包无效。")
            }
        }
    }
    private func reviewPackage(_ value: Any) async throws {
        guard let prepared = value as? [String:Any], let raw = prepared["raw"] as? String, let revision = prepared["revision"] as? String else { throw LocalError.message(tr("无效插件包")) }
        let manifest = try await NativePluginValidator().validate(raw)
        let fileExtensions = try await background { try self.service.reviewManifest(manifest, revision: revision) }
        setFileDefaults = false
        review = PluginInstallReview(manifest: manifest, revision: revision, origin: prepared["origin"] as? String ?? "", fileExtensions: fileExtensions)
    }
    func install() {
        guard let review else { return }
        let setFileDefaults = self.setFileDefaults && !review.fileExtensions.isEmpty
        run(installing: review.manifest["id"] as? String, refreshAfter:false) {
            _ = try await self.call("install", ["revision": review.revision, "setFileDefaults": setFileDefaults])
            try await self.refresh()
            self.completedID = review.manifest["id"] as? String
            self.review = nil
        }
    }
    func enable(_ plugin: ManagedPlugin, _ enabled: Bool) {
        run { _ = try await self.call("enable",["id":plugin.id,"enabled":enabled]) }
    }
    func uninstall(_ plugin: ManagedPlugin) {
        run { _ = try await self.call("uninstall",["id":plugin.id]) }
    }
}

struct NativePluginManagerView: View {
    @AppStorage(AppLanguage.key, store: AppLanguage.defaults) private var appLanguage = "system"
    @Environment(\.locale) private var appLocale
    let space: LocalSpace
    let spaceName: String
    let open: (URL) -> Void
    @StateObject private var model: NativePluginManagerModel
    @Environment(\.colorScheme) private var colorScheme
    @State private var importing = false
    @State private var retryImport = false
    @State private var confirmChange = false
    @State private var enabling: ManagedPlugin?
    @State private var disabling: ManagedPlugin?
    @State private var removing: ManagedPlugin?
    @State private var details: ManagedPlugin?
    @State private var justInstalled = false
    @State private var preview: ManagedPlugin?
    @State private var pendingInstall: [String: Any]?
    @State private var opened: ManagedPlugin?
    @State private var detailAction: (plugin: ManagedPlugin, remove: Bool)?
    init(space: LocalSpace, spaceName: String, open: @escaping (URL) -> Void) {
        self.space = space; self.spaceName = spaceName; self.open = open
        _model = StateObject(wrappedValue:NativePluginManagerModel(space:space))
    }
    @State private var discover = false
    @FocusState private var searchFocused: Bool
    @State private var query = ""
    @State private var category = "全部"
    var body: some View {
        VStack(spacing:0) {
            HStack(spacing: 0) {
                tab(tr("发现"), market: true)
                tab(tr("已安装"), market: false)
            }.padding(3).background(Color(uiColor: .secondarySystemBackground), in: RoundedRectangle(cornerRadius: 13))
                .padding(.horizontal, 18).padding(.vertical, 8)
            if let error = model.error { Text(error).font(.caption).foregroundStyle(.red).padding(.horizontal,20) }
            if discover { marketPane } else { installedPane }
        }
        .overlay(alignment: .bottom) {
            // Global pill is reserved for browsing the catalog and other
            // non-install operations. Install/update show inline activity
            // only in the active plugin's button (see `busy` below), so
            // they never surface here.
            if model.loadingMarket || (model.busy && model.activeInstallID == nil) {
                HStack(spacing:10) {
                    ProgressView().controlSize(.small)
                    if model.loadingMarket { Text(tr("正在获取插件市场…")) }
                }.font(.subheadline).padding(.horizontal,16).padding(.vertical,12)
                    .background(.regularMaterial,in:Capsule()).padding(.bottom,16)
                    .allowsHitTesting(false)
            }
        }
        .toolbar { ToolbarItem(placement:.topBarTrailing) {
            Menu {
                Button(tr("导入插件包"),systemImage:"square.and.arrow.down") { importing = true }.accessibilityIdentifier("mobile-import-menu")
                Button(tr("检查更新"),systemImage:"arrow.clockwise") { discover = true; model.browse() }
            } label: { Image(systemName:"ellipsis") }.accessibilityLabel(tr("插件更多操作")).disabled(model.busy)
        } }
        .fileImporter(isPresented:$importing,allowedContentTypes:[.data]) { result in
            switch result { case .success(let url): model.importFile(url); case .failure(let error): model.error = error.localizedDescription }
        }
        .sheet(isPresented:Binding(get:{ model.importProblem != nil },set:{ if !$0 { model.importProblem = nil } }),onDismiss:{
            if retryImport { retryImport = false; importing = true }
        }) {
            VStack(alignment:.leading, spacing:18) {
                HStack {
                    Text(tr("无法安装")).font(.headline)
                    Spacer()
                    Button(tr("关闭")) { model.importProblem = nil }
                }
                notice(model.importProblem ?? "",warning:true)
                Button { retryImport = true; model.importProblem = nil } label: {
                    Text(tr("重新选择文件")).font(.headline).frame(maxWidth:.infinity,minHeight:34)
                }.buttonStyle(.borderedProminent).buttonBorderShape(.roundedRectangle(radius:13))
            }.padding(20).presentationDetents([.height(264),.medium,.large]).presentationDragIndicator(.visible)
        }
        .task { do { try await model.refresh() } catch { model.error = error.localizedDescription } }
        .sheet(isPresented:Binding(get:{ model.review != nil },set:{ if !$0 { model.review = nil } }), onDismiss: {
            guard let id = model.completedID else { return }
            model.completedID = nil
            discover = false
            justInstalled = true
            details = model.installed.first { $0.id == id }
        }) { reviewSheet }
        .sheet(item:$preview, onDismiss: {
            if let entry = pendingInstall {
                pendingInstall = nil
                model.prepare(entry:entry)
            }
        }) { plugin in previewSheet(plugin) }
        .sheet(item:$details,onDismiss:{
            justInstalled = false
            guard let action = detailAction else { return }
            detailAction = nil
            if action.remove { removing = action.plugin } else { opened = action.plugin }
        }) { plugin in detailSheet(plugin) }
        .fullScreenCover(item:$opened,onDismiss:{ Task { try? await model.refresh() } }) { plugin in
            MobilePluginCover(space: space, title: plugin.name, plugin: plugin.id, open: open, close: { opened = nil })
        }
        .alert(tr("停用"),isPresented:Binding(get:{ disabling != nil },set:{ if !$0 { disabling = nil } })) {
            Button(tr("取消"), role:.cancel) { disabling = nil }
            Button(tr("停用")) { if let plugin = disabling { model.enable(plugin, false) }; disabling = nil }
        } message: { Text(tr("仅在「{0}」中停用。其他空间不受影响。", spaceName)) }
        .alert(tr("启用插件"),isPresented:Binding(get:{ enabling != nil },set:{ if !$0 { enabling = nil } })) {
            Button(tr("取消"),role:.cancel) { enabling = nil }
            Button(tr("启用")) { if let plugin = enabling { model.enable(plugin,true) }; enabling = nil }
        } message: { Text(enabling.map { permissionRows($0.manifest).map(\.explanation).joined(separator:"\n") } ?? "") }
        .alert(tr("卸载插件"),isPresented:Binding(get:{ removing != nil },set:{ if !$0 { removing = nil } })) {
            Button(tr("取消"),role:.cancel) { removing = nil }
            Button(tr("卸载"),role:.destructive) { if let plugin = removing { model.uninstall(plugin) }; removing = nil }
        } message: { Text(tr("将从此设备的所有 Space 移除该插件，本地资料不会被删除。")) }
    }
    private func tab(_ title: String, market: Bool) -> some View {
        Button {
            searchFocused = false
            discover = market
            if market && !model.marketLoaded { model.browse() }
        } label: {
            HStack(spacing: 6) {
                Text(title)
                if !market && !model.installed.isEmpty { Text(String(model.installed.count)).font(.caption) }
            }.font(.subheadline.weight(.semibold)).frame(maxWidth: .infinity, minHeight: 40)
                .foregroundStyle(discover == market ? Color.accentColor : .secondary)
                .background(discover == market ? Color(uiColor: .systemBackground) : Color.clear,
                            in: RoundedRectangle(cornerRadius: 10))
                .contentShape(Rectangle())
        }.buttonStyle(.plain).accessibilityLabel(title)
            .accessibilityAddTraits(discover == market ? .isSelected : [])
    }
    private func glyph(_ id: String) -> some View {
        let symbol = ["eidos.canvas":"square.3.layers.3d","eidos.markmap":"point.3.connected.trianglepath.dotted",
                      "eidos.chart":"chart.bar","eidos.map":"map","eidos.gpx-viewer":"mountain.2",
                      "eidos.markdown-title-sync":"doc.text","eidos.journals":"book.closed","eidos.smart-actions":"bolt"][id] ?? "puzzlepiece.extension"
        let ink: Color = ["eidos.map":Color.teal,"eidos.chart":.teal,"eidos.gpx-viewer":.green,
                          "eidos.journals":.orange,"eidos.smart-actions":.purple,"eidos.markdown-title-sync":.orange][id] ?? .accentColor
        return Image(systemName:symbol).font(.system(size:22,weight:.medium))
            .frame(width:44,height:44).foregroundStyle(ink)
            .background(ink.opacity(0.11), in:RoundedRectangle(cornerRadius:13)).accessibilityHidden(true)
    }
    private func heading(_ title: String, _ count: Int) -> some View {
        HStack {
            Text(title).font(.headline)
            Spacer()
            Text(tr("{0} 个插件", count)).font(.caption).foregroundStyle(.secondary)
        }.padding(.vertical, 12)
    }

    private func emptyPane(_ symbol: String, _ title: String, _ subtitle: String,
                           _ actionTitle: String, action: @escaping () -> Void) -> some View {
        VStack(spacing: 12) {
            Image(systemName: symbol).font(.system(size: 32, weight: .regular)).foregroundStyle(Color.accentColor)
                .padding(.bottom, 5).accessibilityHidden(true)
            Text(title).font(.headline)
            Text(subtitle).font(.subheadline).foregroundStyle(.secondary).multilineTextAlignment(.center)
            Button(action: action) {
                Text(actionTitle).font(.body.weight(.semibold)).frame(maxWidth: .infinity, minHeight: 34)
            }.buttonStyle(.borderedProminent).buttonBorderShape(.roundedRectangle(radius: 13)).padding(.top, 6)
        }.frame(maxWidth: .infinity).padding(.top, 40)
    }

    private var installedPane: some View {
        ScrollView {
            LazyVStack(alignment:.leading,spacing:0) {
                HStack {
                    Label(spaceName, systemImage: "square.3.layers.3d").font(.headline).lineLimit(1)
                    Spacer()
                    Text(tr("当前空间")).font(.caption).foregroundStyle(.secondary)
                }.padding(.vertical,14)
                Divider()
                Text(tr("开关仅影响当前 Space")).font(.caption).foregroundStyle(.secondary).padding(.top,4).padding(.bottom,14)
                if model.installed.isEmpty {
                    emptyPane("puzzlepiece.extension", tr("还没有安装插件"), tr("从发现页选择插件，或导入本地插件包。"), tr("浏览插件市场")) {
                        discover = true
                        if !model.marketLoaded { model.browse() }
                    }
                } else { heading(tr("本机插件"), model.installed.count) }
                ForEach(model.installed) { plugin in
                    HStack(spacing:12) {
                        Button { details = plugin } label: {
                            HStack(spacing:12) {
                                glyph(plugin.id)
                                VStack(alignment:.leading,spacing:4) {
                                    Text(plugin.name).font(.subheadline.weight(.semibold)).foregroundStyle(.primary)
                                    Text(plugin.isTheme ? tr("移动端不支持主题") : (plugin.enabled ? tr("已启用") : tr("未启用")) + " · " + plugin.version)
                                        .font(.caption).foregroundStyle(.secondary)
                                }.frame(maxWidth:.infinity,alignment:.leading)
                            }.padding(.vertical,13).contentShape(Rectangle())
                        }.buttonStyle(.plain)
                            .accessibilityLabel(tr("管理 ") + plugin.name)
                            .accessibilityIdentifier("mobile-manage-" + plugin.id)
                        Toggle(tr("启用 ") + plugin.name,isOn:Binding(get:{ plugin.enabled },set:{ value in
                            if value { enabling = plugin } else { disabling = plugin }
                        })).labelsHidden().accessibilityLabel(tr("启用 ") + plugin.name).disabled(model.busy || plugin.isTheme).tint(.accentColor)
                            .accessibilityIdentifier("mobile-enable-" + plugin.id)
                    }
                    Divider()
                }
                Button { importing = true } label: {
                    Label(tr("导入插件包"), systemImage: "square.and.arrow.down")
                        .frame(maxWidth:.infinity, minHeight: 48, alignment: model.installed.isEmpty ? .center : .leading)
                }.disabled(model.busy).padding(.top, 6).accessibilityIdentifier("mobile-import-local")
            }.padding(.horizontal,20).padding(.bottom,24)
        }
    }
    private func categoryName(_ entry: [String:Any]) -> String {
        ["knowledge-and-writing":"知识记录","data-visualization":"数据视图","automation":"自动化"][entry["category"] as? String ?? ""] ?? "其他"
    }
    private var marketPane: some View {
        VStack(spacing:0) {
            HStack(spacing:10) {
                Image(systemName:"magnifyingglass").foregroundStyle(.secondary)
                TextField(tr("搜索插件"),text:$query).focused($searchFocused).submitLabel(.search).textInputAutocapitalization(.never).autocorrectionDisabled().accessibilityLabel(tr("搜索插件")).accessibilityIdentifier("mobile-market-search")
                if !query.isEmpty { Button { query = "" } label: { Image(systemName:"xmark.circle.fill").foregroundStyle(.secondary) }.accessibilityLabel(tr("清空插件搜索")) }
            }.padding(12).background(Color.primary.opacity(0.045),in:RoundedRectangle(cornerRadius:12)).padding(.horizontal,18).padding(.vertical,8)
            ScrollView(.horizontal,showsIndicators:false) {
                HStack(spacing:8) {
                    ForEach(["全部","知识记录","数据视图","自动化","其他"],id:\.self) { title in
                        Button { category = title } label: {
                            Text(tr(title)).font(.caption.weight(category == title ? .semibold : .regular)).padding(.horizontal,12).padding(.vertical,9)
                                .background(category == title ? Color.accentColor : Color(uiColor: .secondarySystemBackground),in:Capsule())
                                .foregroundStyle(category == title ? Color.white : Color.primary)
                        }.buttonStyle(.plain).accessibilityAddTraits(category == title ? .isSelected : [])
                    }
                }.padding(.horizontal,20)
            }
            ScrollView {
                let needle = query.trimmingCharacters(in: .whitespacesAndNewlines)
                let matches = model.market.filter { entry in
                    let text = ["name","description","id"].compactMap { entry[$0] as? String }.joined(separator:" ")
                    return (category == "全部" || categoryName(entry) == category) && (needle.isEmpty || text.localizedCaseInsensitiveContains(needle))
                }
                LazyVStack(alignment:.leading,spacing:0) {
                    if let error = model.marketError {
                        if model.market.isEmpty {
                            emptyPane("icloud.slash", tr("暂时无法连接市场"), error, tr("重新加载")) { model.browse() }
                            Button(tr("已安装")) { discover = false }.frame(maxWidth:.infinity, minHeight:48)
                        } else {
                            Label(tr("刷新失败，仍显示上次加载的目录。"), systemImage:"info.circle")
                                .font(.subheadline).padding(12).frame(maxWidth:.infinity, alignment:.leading)
                                .background(Color.orange.opacity(0.12), in: RoundedRectangle(cornerRadius: 13))
                            Button(tr("重试")) { model.browse() }.padding(.vertical,8)
                        }
                    }
                    if let notice = model.marketNotice {
                        Label(notice, systemImage:"info.circle")
                            .font(.subheadline).padding(12).frame(maxWidth:.infinity, alignment:.leading)
                            .background(Color.orange.opacity(0.12), in: RoundedRectangle(cornerRadius: 13))
                        Button(tr("重试")) { model.browse() }.padding(.vertical,8)
                    }
                    if !matches.isEmpty {
                        heading(needle.isEmpty ? (category == "全部" ? tr("全部插件") : tr(category)) : tr("搜索结果"), matches.count)
                    }
                    if model.marketLoaded && !model.loadingMarket && model.marketError == nil && matches.isEmpty {
                        if needle.isEmpty && category == "全部" && model.market.isEmpty {
                            emptyPane("puzzlepiece.extension", tr("插件市场暂无插件"), tr("插件市场目录中没有可用插件。"), tr("重新加载")) { model.browse() }
                        } else {
                            emptyPane("magnifyingglass", tr("没有匹配的插件"), tr("换个关键词，或清除分类筛选。"), tr("清除筛选")) {
                                searchFocused = false; query = ""; category = "全部"
                            }
                        }
                    }
                    ForEach(matches.indices,id:\.self) { index in
                        let entry = matches[index]
                        let pluginID = entry["id"] as? String ?? ""
                        HStack(spacing:12) {
                            glyph(pluginID)
                            Button { searchFocused = false; preview = ManagedPlugin(manifest:entry,enabled:false) } label: {
                                VStack(alignment:.leading,spacing:4) {
                                    Text(entry["name"] as? String ?? tr("插件")).font(.subheadline.weight(.semibold))
                                    Text(entry["description"] as? String ?? "").font(.caption).foregroundStyle(.secondary).lineLimit(1)
                                }.frame(maxWidth:.infinity,alignment:.leading).contentShape(Rectangle())
                            }.buttonStyle(.plain).accessibilityIdentifier("mobile-market-details-" + pluginID)
                            let activeInstall = model.activeInstallID == pluginID && !pluginID.isEmpty
                            Button {
                                if marketAction(entry) == tr("已安装") { details = model.installed.first { $0.id == pluginID } }
                                else { searchFocused = false; model.prepare(entry:entry) }
                            } label: {
                                ZStack {
                                    Text(marketAction(entry) == tr("已安装") ? tr("管理") : marketAction(entry))
                                        .opacity(activeInstall ? 0 : 1)
                                    if activeInstall {
                                        // Indeterminate: prepareMarket reports no byte
                                        // progress, so no determinate bar/percentage.
                                        ProgressView().controlSize(.small).accessibilityLabel(tr("正在下载安装包…"))
                                    }
                                }
                            }.font(.subheadline.weight(.semibold)).buttonStyle(.bordered).buttonBorderShape(.capsule)
                                .frame(minWidth: 72)
                                .disabled(activeInstall || model.busy)
                                .accessibilityIdentifier("mobile-market-install-" + pluginID)
                        }.frame(minHeight: 80)
                        Divider()
                    }
                }.padding(.horizontal,20).padding(.bottom,24)
            }
        }
    }
    private func marketAction(_ entry: [String:Any]) -> String {
        guard let plugin = model.installed.first(where:{ $0.id == entry["id"] as? String }) else { return tr("安装") }
        return plugin.version == entry["version"] as? String ? tr("已安装") : tr("更新")
    }
    private func identity(_ plugin: ManagedPlugin) -> some View {
        HStack(spacing: 14) {
            glyph(plugin.id).scaleEffect(1.32).frame(width:60,height:60)
            VStack(alignment:.leading, spacing:5) {
                Text(plugin.name).font(.title3.bold())
                HStack(spacing: 8) {
                    if let entry = model.market.first(where:{ $0["id"] as? String == plugin.id }) {
                        Text(tr(categoryName(entry)))
                        Text("·")
                    }
                    Text(plugin.version)
                }.font(.caption).foregroundStyle(.secondary)
            }
        }.padding(.vertical,16)
    }

    private func notice(_ text: String, warning: Bool = false) -> some View {
        let ink = warning ? Color.orange : Color.accentColor
        return Label(text, systemImage:warning ? "info.circle" : "checkmark.circle")
            .font(.subheadline).foregroundStyle(ink).padding(13)
            .frame(maxWidth:.infinity, alignment:.leading)
            .background(ink.opacity(0.09), in: RoundedRectangle(cornerRadius:13))
    }

    private func info(_ title:String, _ symbol:String, _ value:String) -> some View {
        VStack(spacing:0) {
            HStack(spacing:12) {
                Image(systemName:symbol).frame(width:21).foregroundStyle(.secondary)
                Text(title).font(.subheadline.weight(.semibold))
                Spacer()
                Text(value).font(.caption).foregroundStyle(.secondary)
            }.frame(minHeight:54)
            Divider()
        }
    }

    private func primary(_ title: String, showsActivity: Bool = false, action: @escaping () -> Void) -> some View {
        Button(action:action) {
            ZStack {
                // Kept at full opacity/size so the button never resizes
                // while its spinner replaces the title visually.
                Text(title).font(.headline).opacity(showsActivity ? 0 : 1)
                if showsActivity {
                    ProgressView().controlSize(.small).accessibilityLabel(tr("正在下载安装包…"))
                }
            }.frame(maxWidth:.infinity, minHeight:34)
        }.buttonStyle(.borderedProminent).buttonBorderShape(.roundedRectangle(radius:13))
            .disabled(model.busy || showsActivity).padding(.horizontal,18).padding(.vertical,10).background(.bar)
            .accessibilityLabel(showsActivity ? tr("正在下载安装包…") : title)
    }

    private func instructions(_ plugin: ManagedPlugin) -> some View {
        NavigationLink {
            MobilePluginView(space:space,dark:colorScheme == .dark,open:open,pluginId:plugin.id,readme:true)
                .navigationTitle(plugin.name).navigationBarTitleDisplayMode(.inline)
        } label: {
            HStack {
                Label(tr("使用说明"), systemImage:"book").font(.subheadline.weight(.semibold))
                Spacer()
                Image(systemName:"chevron.right").font(.caption).foregroundStyle(.secondary)
            }.frame(minHeight:54).contentShape(Rectangle())
        }
    }

    private func previewSheet(_ plugin: ManagedPlugin) -> some View {
        NavigationStack {
            ScrollView {
                VStack(alignment:.leading,spacing:0) {
                    identity(plugin)
                    Text(plugin.manifest["description"] as? String ?? "").font(.subheadline).padding(.bottom,16)
                    if plugin.id == "eidos.canvas" && plugin.manifest["repo"] as? String == "eidos-space/eidos-canvas" {
                        CanvasPreview()
                        Text(tr("如何使用")).font(.headline).padding(.top,20).padding(.bottom,6)
                        Text(tr("打开 .canvas 文件，在画布上整理想法、移动卡片和连接相关笔记。")).font(.subheadline)
                    }
                    instructions(plugin)
                    Divider()
                    info(tr("标识"),"puzzlepiece.extension",plugin.id)
                    info(tr("版本"),"clock",plugin.version)
                }.padding(.horizontal,20)
            }.navigationTitle(tr("插件详情")).navigationBarTitleDisplayMode(.inline)
                .toolbar { ToolbarItem(placement:.cancellationAction) { Button(tr("返回")) { preview = nil } } }
                .safeAreaInset(edge:.bottom) {
                    let action = marketAction(plugin.manifest)
                    primary(action, showsActivity: model.activeInstallID == plugin.id) {
                        pendingInstall = plugin.manifest
                        preview = nil
                    }.disabled(action == tr("已安装") || model.activeInstallID == plugin.id).accessibilityIdentifier("mobile-market-detail-install")
                }
        }
    }

    private var reviewSheet: some View {
        NavigationStack {
            if let review = model.review {
                let plugin = ManagedPlugin(manifest:review.manifest,enabled:false)
                let previous = model.installed.first { $0.id == plugin.id }
                let local = review.origin == tr("本地文件（未通过市场校验）")
                ScrollView {
                    VStack(alignment:.leading, spacing:0) {
                        identity(plugin)
                        notice(review.origin, warning:local)
                        if let previous {
                            notice(tr("将替换 {0}。版本内容变化后需重新在其他 Space 启用。", previous.version),warning:true)
                                .padding(.top,8)
                        }
                        info(tr("启用空间"),"square.3.layers.3d",spaceName)
                        if let previous {
                            info(tr("版本"),"clock",previous.version + " → " + plugin.version)
                        }
                        PluginPermissionList(manifest:review.manifest)
                        if !review.fileExtensions.isEmpty {
                            Toggle(tr("设为此 Space 中 {0} 文件的默认打开方式", review.fileExtensions.joined(separator: ", ")), isOn: $model.setFileDefaults)
                                .toggleStyle(PluginInstallCheckbox()).font(.subheadline)
                                .accessibilityIdentifier("plugin-install-file-defaults")
                                .disabled(model.busy).padding(.top,8)
                        }
                        Text(plugin.id).font(.caption).foregroundStyle(.secondary).padding(.vertical,12)
                        if let error = model.error { Text(error).foregroundStyle(.red) }
                    }.padding(.horizontal,20)
                }.navigationTitle(previous != nil ? tr("确认更新") : local ? tr("导入插件包") : tr("确认安装")).navigationBarTitleDisplayMode(.inline)
                .safeAreaInset(edge:.bottom) {
                    primary(previous == nil ? tr("安装并启用") : tr("更新并启用"), showsActivity: model.activeInstallID == plugin.id) { model.install() }
                }
                .toolbar { ToolbarItem(placement:.cancellationAction) { Button(tr("取消")) { model.review = nil }.disabled(model.busy) } }
            }
        }.interactiveDismissDisabled(model.busy)
    }

    private func detailSheet(_ original: ManagedPlugin) -> some View {
        let plugin = model.installed.first { $0.id == original.id } ?? original
        let extensions = MobilePluginService.fileHandlers(plugin.manifest).keys.sorted()
        let page = (plugin.manifest["views"] as? [[String:Any]] ?? []).contains { $0["kind"] as? String == "page" }
        return NavigationStack {
            ScrollView {
                VStack(alignment:.leading, spacing:0) {
                    identity(plugin)
                    if justInstalled { notice(tr("安装完成，已在发起安装的 Space 启用。")) }
                    Toggle(spaceName, isOn:Binding(get:{ plugin.enabled },set:{ _ in confirmChange = true }))
                        .font(.subheadline.weight(.semibold)).tint(.accentColor)
                        .disabled(model.busy || plugin.isTheme).frame(minHeight:60)
                        .accessibilityIdentifier("mobile-detail-enable")
                        .alert(plugin.enabled ? tr("停用「{0}」？",plugin.name) : tr("启用插件"),isPresented:$confirmChange) {
                            Button(tr("取消"),role:.cancel) {}
                            Button(plugin.enabled ? tr("停用") : tr("启用")) {
                                justInstalled = false
                                model.enable(plugin,!plugin.enabled)
                            }
                        } message:{
                            Text(plugin.enabled ? tr("仅在「{0}」中停用。其他空间不受影响。",spaceName)
                                 : permissionRows(plugin.manifest).map(\.explanation).joined(separator:"\n"))
                        }
                    if let error = model.error { Text(error).font(.caption).foregroundStyle(.red) }
                    Divider()
                    instructions(plugin)
                    Divider()
                    PluginPermissionList(manifest:plugin.manifest)
                    Button(role:.destructive) {
                        detailAction = (plugin,true)
                        details = nil
                    } label: {
                        Label(tr("卸载插件"),systemImage:"trash").frame(minHeight:52)
                    }
                }.padding(.horizontal,20)
            }.navigationTitle(justInstalled ? tr("安装完成") : tr("管理插件")).navigationBarTitleDisplayMode(.inline)
                .toolbar { ToolbarItem(placement:.cancellationAction) { Button(tr("关闭")) { details = nil } } }
                .safeAreaInset(edge:.bottom) {
                    if plugin.enabled && !page && !extensions.isEmpty {
                        NavigationLink {
                            List {
                                Section(tr("从文件的「打开方式」中使用此插件。")) {
                                    ForEach(extensions,id:\.self) { value in
                                        LabeledContent(value, value:plugin.name)
                                    }
                                }
                            }.navigationTitle(tr("打开方式")).navigationBarTitleDisplayMode(.inline)
                        } label: {
                            Text(tr("查看打开方式")).font(.headline).frame(maxWidth:.infinity,minHeight:34)
                        }.buttonStyle(.borderedProminent).padding(.horizontal,18).padding(.vertical,10).background(.bar)
                    } else if plugin.enabled {
                        primary(tr("打开插件")) { detailAction = (plugin,false); details = nil }
                    }
                }
        }
    }
}

private struct CanvasPreview: View {
    private func card(_ title: String, _ ink: Color) -> some View {
        Text(title).font(.caption.weight(.semibold)).foregroundStyle(ink).padding(10)
            .background(ink.opacity(0.1), in: RoundedRectangle(cornerRadius:9))
            .overlay(RoundedRectangle(cornerRadius:9).stroke(ink.opacity(0.22)))
            .background(Color(uiColor:.systemBackground), in: RoundedRectangle(cornerRadius:9))
    }
    var body: some View {
        HStack {
            card(tr("城市漫游"), .accentColor)
            Spacer()
            VStack(alignment:.trailing,spacing:22) {
                card(tr("独立书店"), .primary)
                card(tr("周末路线"), .orange)
            }
        }.padding(22).frame(maxWidth:.infinity)
        .background {
            Canvas { context,size in
                for x in stride(from: CGFloat(0), through:size.width, by:11) {
                    for y in stride(from: CGFloat(0), through:size.height, by:11) {
                        context.fill(Path(ellipseIn:CGRect(x:x,y:y,width:1.6,height:1.6)), with:.color(.secondary.opacity(0.2)))
                    }
                }
                for y in [size.height * 0.28, size.height * 0.72] {
                    var path = Path()
                    path.move(to:CGPoint(x:58,y:size.height/2))
                    path.addCurve(to:CGPoint(x:size.width-60,y:y),
                                  control1:CGPoint(x:size.width/2,y:size.height/2),
                                  control2:CGPoint(x:size.width/2,y:y))
                    context.stroke(path,with:.color(.accentColor.opacity(0.65)),lineWidth:1.5)
                }
            }
        }.background(Color.accentColor.opacity(0.035)).clipShape(RoundedRectangle(cornerRadius:15))
    }
}

/** Validates package source with the shared parser without displaying or running a plugin. */
final class NativePluginValidator: NSObject, WKURLSchemeHandler, WKNavigationDelegate {
    struct Rejected: LocalizedError {
        let message: String
        var errorDescription: String? { message }
    }
    private var web: WKWebView?
    private var reply: CheckedContinuation<[String:Any],Error>?
    private var raw = ""
    private var timeout: DispatchWorkItem?
    @discardableResult @MainActor func validate(_ raw: String) async throws -> [String:Any] {
        try await withCheckedThrowingContinuation { continuation in
            self.raw = raw; reply = continuation
            let configuration = WKWebViewConfiguration()
            configuration.websiteDataStore = .nonPersistent()
            configuration.setURLSchemeHandler(self,forURLScheme:"eidos")
            let web = WKWebView(frame:.zero,configuration:configuration)
            self.web = web; web.navigationDelegate = self
            let timeout = DispatchWorkItem { [weak self] in self?.finish(.failure(LocalError.message(tr("插件校验超时")))) }
            self.timeout = timeout; DispatchQueue.main.asyncAfter(deadline:.now()+30,execute:timeout)
            web.load(URLRequest(url:URL(string:"eidos://app/editor/plugins.html")!))
        }
    }
    private func finish(_ result: Result<[String:Any],Error>) {
        let reply = self.reply; self.reply = nil
        timeout?.cancel(); timeout = nil; web?.stopLoading(); web = nil; raw = ""
        reply?.resume(with:result)
    }
    func webView(_ web: WKWebView,didFinish navigation: WKNavigation!) {
        Task { @MainActor in
            do {
                let result = try await web.callAsyncJavaScript("""
                    if (!window.eidosMobileValidate) await new Promise(resolve => addEventListener('eidos-mobile-ready', resolve, {once:true}));
                    try { return {manifest: window.eidosMobileValidate(raw, locale)}; }
                    catch (error) { return {rejected: String(error.message)}; }
                    """,arguments:["raw":raw,"locale":AppLanguage.localeTag],in:nil,contentWorld:.page) as? [String:Any]
                if let message = result?["rejected"] as? String { throw Rejected(message: message) }
                guard let manifest = result?["manifest"] as? [String:Any] else { throw LocalError.message(tr("无效插件包")) }
                finish(.success(manifest))
            } catch { finish(.failure(error)) }
        }
    }
    func webView(_ web: WKWebView,didFailProvisionalNavigation navigation: WKNavigation!,withError error: Error) { finish(.failure(error)) }
    func webView(_ web: WKWebView,start task: WKURLSchemeTask) {
        do {
            guard let url = task.request.url, url.host == "app", url.path.hasPrefix("/editor/"), let root = Bundle.main.resourceURL?.appendingPathComponent("editor") else { throw LocalError.message(tr("资源不存在")) }
            let file = try LocalSpace.resource(String(url.path.dropFirst("/editor/".count)),under:root)
            let data = try Data(contentsOf:file)
            let mime = ["html":"text/html","js":"text/javascript","css":"text/css"][file.pathExtension] ?? "application/octet-stream"
            task.didReceive(URLResponse(url:url,mimeType:mime,expectedContentLength:data.count,textEncodingName:"utf-8")); task.didReceive(data); task.didFinish()
        } catch { task.didFailWithError(error) }
    }
    func webView(_ web: WKWebView,stop task: WKURLSchemeTask) {}
}
