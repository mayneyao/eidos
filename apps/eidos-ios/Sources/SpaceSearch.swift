import SwiftUI

struct SearchMatch: Identifiable {
    let file: URL
    let detail: String
    var tableId: String? = nil
    var query: String = ""
    var id: String { file.path + "\n" + detail }
}

extension LocalSpace {
    func search(_ text: String, cancelled: () -> Bool) throws -> (matches: [SearchMatch], skipped: [String]) {
        let query = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !query.isEmpty else { return ([], []) }
        var matches: [SearchMatch] = []; var skipped: [String] = []
        func visit(_ directory: URL) throws {
            for file in try files(in: directory) {
                if cancelled() || matches.count >= 100 { return }
                if Self.isDirectory(file) { try visit(file); continue }
                do {
                    let relative = String(file.path.dropFirst(root.path.count + 1))
                    var matched = file.lastPathComponent.localizedCaseInsensitiveContains(query)
                    if ["md", "markdown", "txt"].contains(file.pathExtension.lowercased()),
                       (try file.resourceValues(forKeys: [.fileSizeKey]).fileSize ?? Int.max) <= 2 * 1024 * 1024 {
                        let contents = try String(contentsOf: file, encoding: .utf8)
                        matched = matched || contents.localizedCaseInsensitiveContains(query)
                    }
                    if matched { matches.append(SearchMatch(file: file, detail: relative)) }
                    guard file.pathExtension.lowercased() == "eidos" else { continue }
                    let schema = try Runtime.call(file, "searchSchema") as? [String: Any] ?? [:]
                    let objects = schema["objects"] as? [[String: Any]] ?? []
                    for table in objects where table["object"] as? String == "table" {
                        if cancelled() || matches.count >= 100 { return }
                        guard let id = table["id"] as? String, let label = table["labelFieldId"] as? String else { continue }
                        guard let batches = table["searchFieldBatches"] as? [[String]] else {
                            throw CocoaError(.fileReadCorruptFile)
                        }
                        for fields in batches {
                            if cancelled() { return }
                            let result = try Runtime.call(file, "searchRows", ["tableId": id, "limit": 1, "query": ["search": ["text": query, "fields": fields]], "projection": ["fields": [label], "resolveRelations": []]]) as? [String: Any] ?? [:]
                            if let rows = result["rows"] as? [[String: Any]], let row = rows.first {
                                let value = (row["values"] as? [Any])?.first.map { String(describing: $0) } ?? ""
                                matches.append(SearchMatch(file: file, detail: "\(table["name"] as? String ?? "数据表") · \(value)", tableId: id, query: query))
                                break
                            }
                        }
                    }
                } catch { skipped.append(file.lastPathComponent) }
            }
        }
        try visit(root)
        return (matches, skipped)
    }
}

private final class SearchCancellation: @unchecked Sendable {
    private let lock = NSLock()
    private var value = false
    func cancel() { lock.lock(); value = true; lock.unlock() }
    var cancelled: Bool { lock.lock(); defer { lock.unlock() }; return value }
}

struct SpaceSearchView: View {
    @AppStorage(AppLanguage.key, store: AppLanguage.defaults) private var appLanguage = "system"
    @Environment(\.locale) private var appLocale
    let space: LocalSpace
    let spaceName: String
    let onOpen: (SearchMatch) -> Void
    @Environment(\.dismiss) private var dismiss
    @FocusState private var editing: Bool
    @State private var query = ""
    @State private var matches: [SearchMatch] = []
    @State private var error: String?
    @State private var busy = false
    @State private var cancellation = SearchCancellation()
    var body: some View {
        NavigationStack {
            VStack(spacing: 0) {
                VStack(alignment: .leading, spacing: 16) {
                    Text(tr("搜索")).font(.title.bold())
                    searchField
                }.padding(.horizontal, 20).padding(.top, 17).padding(.bottom, 17)
                results
            }
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .topBarLeading) {
                        Button { dismiss() } label: {
                            HStack(spacing: 12) {
                                Image(systemName: "arrow.left")
                                Text(spaceName).font(.headline).lineLimit(1)
                            }.foregroundStyle(Color(uiColor: .label)).frame(minHeight: 44)
                        }.accessibilityLabel(tr("返回"))
                    }
                    ToolbarItem(placement: .topBarTrailing) {
                        Button(tr("完成")) { dismiss() }
                    }
                }
                .onChange(of: query) { _, _ in search() }
                .onDisappear { cancellation.cancel() }
        }.tint(.libraryBlue)
    }

    private var results: some View {
        List {
            if !matches.isEmpty { Text(tr("搜索结果")).font(.headline).listRowSeparator(.hidden) }
            if busy { ProgressView(tr("搜索中…")) }
            if let error { Text(error).foregroundStyle(.secondary) }
            ForEach(matches) { match in
                Button { dismiss(); onOpen(match) } label: {
                    HStack(spacing: 14) {
                        let database = match.file.pathExtension.lowercased() == "eidos"
                        let color: Color = match.tableId != nil ? .teal : database ? .libraryBlue : .orange
                        Image(systemName: database ? "tablecells" : "doc.text")
                            .font(.title3).frame(width: 40, height: 40).foregroundStyle(color)
                            .background(color.opacity(0.1), in: RoundedRectangle(cornerRadius: 12))
                        VStack(alignment: .leading, spacing: 4) {
                            Text(match.file.deletingPathExtension().lastPathComponent).font(.body.weight(.medium))
                            Text(match.detail).font(.caption).foregroundStyle(.secondary).lineLimit(2)
                        }
                    }.frame(maxWidth: .infinity, minHeight: 48, alignment: .leading).contentShape(Rectangle())
                }.buttonStyle(.plain)
            }
            if !busy && error == nil && !entered.isEmpty && matches.isEmpty {
                LibraryEmptyState(icon: "magnifyingglass", title: tr("没有找到资料"),
                                  hint: tr("换一个关键词试试")) {
                    Button(action: clear) {
                        Text(tr("清空搜索")).font(.headline).foregroundStyle(.white)
                            .frame(maxWidth: .infinity, minHeight: 46)
                            .background(Color.libraryBlue, in: RoundedRectangle(cornerRadius: 14))
                    }.accessibilityIdentifier("search-empty-clear")
                }.listRowSeparator(.hidden)
            }
        }.listStyle(.plain).scrollDismissesKeyboard(.interactively)
    }
    private var entered: String { query.trimmingCharacters(in: .whitespacesAndNewlines) }

    private var searchField: some View {
        HStack(spacing: 10) {
            Image(systemName: "magnifyingglass").foregroundStyle(.secondary)
            TextField(tr("搜索文件、笔记与记录"), text: $query)
                .autocorrectionDisabled().textInputAutocapitalization(.never)
                .submitLabel(.search).focused($editing)
            if !query.isEmpty {
                Button(action: clear) {
                    Image(systemName: "xmark").foregroundStyle(.secondary).frame(width: 44, height: 44)
                }.accessibilityLabel(tr("清空搜索")).accessibilityIdentifier("search-field-clear")
            }
        }.buttonStyle(.plain).padding(.leading, 14).frame(minHeight: 46)
            .background(Color.secondary.opacity(0.085), in: RoundedRectangle(cornerRadius: 14))
    }

    private func clear() {
        query = ""
        editing = true
    }

    private func search() {
        cancellation.cancel()
        let token = SearchCancellation(); cancellation = token
        let entered = self.entered
        busy = !entered.isEmpty; error = nil; matches = []
        if entered.isEmpty { return }
        LocalSpace.io.asyncAfter(deadline: .now() + 0.25) {
            guard !token.cancelled else { return }
            do {
                let result = try space.search(entered, cancelled: { token.cancelled })
                DispatchQueue.main.async {
                    guard !token.cancelled else { return }
                    matches = result.matches; busy = false
                    error = result.skipped.isEmpty ? nil : tr("{0} 个文件未能搜索", result.skipped.count)
                }
            } catch { DispatchQueue.main.async { if !token.cancelled { self.error = error.localizedDescription; busy = false } } }
        }
    }
}
