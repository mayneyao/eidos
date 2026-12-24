import SwiftUI

enum LibraryDestination { case spaces, sync, plugins, history, importFile, importFolder, export, trash, inbox }

struct LibrarySettings<Sort: View>: View {
    let spaceName: String
    let route: (LibraryDestination) -> Void
    @ViewBuilder let sort: () -> Sort
    @Environment(\.dismiss) private var dismiss
    @AppStorage("library-appearance") private var appearance = "system"
    @AppStorage(AppLanguage.key, store: AppLanguage.defaults) private var language = "system"
    @State private var choosingAppearance = false
    @State private var choosingLanguage = false

    var body: some View {
        let current = LibraryAppearance(rawValue: appearance) ?? .system
        VStack(spacing: 0) {
            HStack(spacing: 6) {
                Button { dismiss() } label: {
                    Image(systemName: "arrow.left").frame(width: 44, height: 44)
                }.accessibilityLabel(tr("返回")).accessibilityIdentifier("settings-back")
                Button { route(.spaces) } label: {
                    HStack(spacing: 6) {
                        Text(spaceName).font(.headline).lineLimit(1)
                        Image(systemName: "chevron.down").font(.caption)
                    }.frame(minHeight: 44)
                }
                Spacer()
                Image(systemName: "gearshape").frame(width: 44, height: 44).accessibilityHidden(true)
            }.padding(.horizontal, 10)
            ScrollView {
                VStack(alignment: .leading, spacing: 0) {
                    Text(tr("设置")).font(.title.bold()).padding(.top, 16).padding(.bottom, 16)
                    section(tr("当前空间"))
                    row(tr("切换空间"), "square.3.layers.3d", spaceName) { route(.spaces) }
                        .accessibilityIdentifier("settings-spaces")
                    row(tr("同步"), "cloud") { route(.sync) }
                    row(tr("插件管理"), "puzzlepiece.extension") { route(.plugins) }
                    row(tr("本地版本"), "clock.arrow.circlepath") { route(.history) }
                    section(tr("偏好"))
                    row(tr("外观"), "moon", current.title) { choosingAppearance = true }
                    row(tr("语言"), "character.bubble", AppLanguage.name(language)) { choosingLanguage = true }
                    section(tr("数据"))
                    row(tr("导入文件"), "square.and.arrow.down") { route(.importFile) }
                    row(tr("导出 Space"), "square.and.arrow.up") { route(.export) }
                    Menu { sort() } label: { label(tr("排序"), "arrow.up.arrow.down", nil) }
                        .accessibilityLabel(tr("排序"))
                    Divider()
                    row(tr("导入文件夹"), "folder.badge.plus") { route(.importFolder) }
                    row(tr("接收分享"), "tray.and.arrow.down") { route(.inbox) }
                    row(tr("回收站"), "trash") { route(.trash) }
                }.padding(.horizontal, 22).padding(.bottom, 12)
            }
        }.buttonStyle(.plain).foregroundStyle(.primary)
            .accessibilityElement(children: .contain).accessibilityAddTraits(.isModal)
            .preferredColorScheme(current.scheme)
            .sheet(isPresented: $choosingLanguage) { LanguageSettings() }
            .sheet(isPresented: $choosingAppearance) {
                PreferenceSheet(title: tr("外观"), selection: $appearance,
                    choices: LibraryAppearance.allCases.map(\.rawValue),
                    name: { LibraryAppearance(rawValue: $0)?.title ?? $0 },
                    symbol: { LibraryAppearance(rawValue: $0)?.symbol })
                    .preferredColorScheme(current.scheme)
            }
    }

    private func section(_ title: String) -> some View {
        Text(title).font(.headline).frame(minHeight: 54).accessibilityAddTraits(.isHeader)
    }

    @ViewBuilder private func row(_ title: String, _ icon: String, _ value: String? = nil, action: @escaping () -> Void) -> some View {
        Button(action: action) { label(title, icon, value) }
            .accessibilityLabel(title).accessibilityValue(value ?? "")
        Divider()
    }

    private func label(_ title: String, _ icon: String, _ value: String?) -> some View {
        HStack(spacing: 10) {
            Image(systemName: icon).frame(width: 21).foregroundStyle(.secondary)
            Text(title).font(.subheadline.weight(.semibold)).layoutPriority(1)
            Spacer(minLength: 0)
            if let value { Text(value).lineLimit(1).font(.subheadline).foregroundStyle(.secondary) }
            Image(systemName: "chevron.right").font(.caption).foregroundStyle(.secondary)
        }.frame(minHeight: 54).contentShape(Rectangle())
    }
}

enum LibraryAppearance: String, CaseIterable {
    case system, light, dark
    var scheme: ColorScheme? {
        switch self { case .system: nil; case .light: .light; case .dark: .dark }
    }
    var title: String {
        switch self { case .system: tr("系统默认"); case .light: tr("浅色"); case .dark: tr("深色") }
    }
    var symbol: String {
        switch self { case .system: "circle.lefthalf.filled"; case .light: "sun.max"; case .dark: "moon" }
    }
}

extension AppLanguage {
    static func name(_ code: String) -> String {
        switch code {
        case "zh": "中文"
        case "en": "English"
        case "pt-BR": "Português (Brasil)"
        case "ja": "日本語"
        case "ko": "한국어"
        default: tr("跟随系统")
        }
    }
}

struct LanguageSettings: View {
    @AppStorage(AppLanguage.key, store: AppLanguage.defaults) private var language = "system"
    var body: some View {
        PreferenceSheet(title: tr("语言"), selection: $language, choices: AppLanguage.choices,
                        name: AppLanguage.name, symbol: { _ in nil })
    }
}

private struct PreferenceSheet: View {
    let title: String
    @Binding var selection: String
    let choices: [String]
    let name: (String) -> String
    let symbol: (String) -> String?
    @Environment(\.dismiss) private var dismiss
    var body: some View {
        VStack(spacing: 0) {
            HStack {
                Text(title).font(.headline)
                Spacer()
                Button { dismiss() } label: {
                    Image(systemName: "xmark").foregroundStyle(.secondary).frame(width: 44, height: 44)
                }.accessibilityLabel(tr("完成"))
            }.padding(.leading, 22).padding(.trailing, 8).padding(.top, 12)
            ScrollView {
                VStack(spacing: 0) {
                    ForEach(choices, id: \.self) { key in
                        Button { selection = key } label: {
                            HStack(spacing: 12) {
                                if let icon = symbol(key) { Image(systemName: icon).frame(width: 20) }
                                Text(name(key)).font(.body.weight(.medium))
                                Spacer()
                                if selection == key { Image(systemName: "checkmark") }
                            }.frame(minHeight: 52).contentShape(Rectangle())
                        }.foregroundStyle(selection == key ? Color.libraryBlue : .primary)
                            .accessibilityLabel(name(key)).accessibilityAddTraits(selection == key ? .isSelected : [])
                        if key != choices.last { Divider() }
                    }
                }.padding(.horizontal, 22)
            }.scrollBounceBehavior(.basedOnSize)
        }.buttonStyle(.plain).presentationDragIndicator(.visible)
            .presentationDetents([.height(CGFloat(65 + choices.count * 53)), .large])
    }
}
