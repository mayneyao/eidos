import { resolveEidosLiteLocale, translateEidosLite } from "./i18n"

describe("Eidos Lite internationalization", () => {
  it("resolves supported system languages and falls back to English", () => {
    expect(resolveEidosLiteLocale("system", "zh-CN")).toBe("zh")
    expect(resolveEidosLiteLocale("system", "en-US")).toBe("en")
    expect(resolveEidosLiteLocale("system", "fr-FR")).toBe("en")
    expect(resolveEidosLiteLocale("en", "zh-CN")).toBe("en")
    for (const system of ["pt-BR", "pt", "pt-PT", "PT_br"]) {
      expect(resolveEidosLiteLocale("system", system)).toBe("pt-BR")
    }
    expect(resolveEidosLiteLocale("pt-BR", "zh-CN")).toBe("pt-BR")
    expect(resolveEidosLiteLocale("zh", "pt-BR")).toBe("zh")
  })

  it("translates common actions and interpolates record counts in Brazilian Portuguese", () => {
    expect(translateEidosLite("pt-BR", "Settings")).toBe("Configurações")
    expect(translateEidosLite("pt-BR", "{count} record", { count: 1 })).toBe(
      "1 registro"
    )
    expect(translateEidosLite("pt-BR", "{count} records", { count: 2 })).toBe(
      "2 registros"
    )
  })

  it.each([
    ["ja", "JA_jp", "言語", "レコード 2 件"],
    ["ko", "KO_kr", "언어", "레코드 2개"],
  ] as const)(
    "resolves %s and localizes settings and records",
    (locale, system, language, records) => {
      expect(resolveEidosLiteLocale("system", locale)).toBe(locale)
      expect(resolveEidosLiteLocale("system", system)).toBe(locale)
      expect(resolveEidosLiteLocale(locale, "pt-BR")).toBe(locale)
      expect(translateEidosLite(locale, "Language")).toBe(language)
      expect(translateEidosLite(locale, "{count} records", { count: 2 })).toBe(
        records
      )
    }
  )

  it("translates Chinese copy and interpolates values", () => {
    expect(translateEidosLite("zh", "Settings")).toBe("设置")
    expect(
      translateEidosLite("zh", "Update {version} is available.", {
        version: "0.2.0",
      })
    ).toBe("可以更新到 0.2.0。")
    expect(translateEidosLite("en", "Settings")).toBe("Settings")
    expect(translateEidosLite("zh", "Recent files")).toBe("最近文件")
    expect(translateEidosLite("zh", "Yesterday")).toBe("昨天")
    expect(translateEidosLite("zh", "Earlier")).toBe("更早")
    expect(translateEidosLite("zh", "No content yet")).toBe("暂无内容")
    expect(translateEidosLite("zh", "Built-in Plugins")).toBe("内置插件")
    expect(translateEidosLite("zh", "Retry")).toBe("重试")
    expect(
      translateEidosLite("zh", "Could not load change details. {message}", {
        message: "读取失败",
      })
    ).toBe("无法加载变更详情。读取失败")
    expect(translateEidosLite("zh", "Terminal layout")).toBe("终端布局")
    expect(translateEidosLite("zh", "Bottom")).toBe("底部")
    expect(translateEidosLite("zh", "Beside file content")).toBe("文件内容左侧")
    expect(translateEidosLite("zh", "Move terminal beside file content")).toBe(
      "将终端移到文件内容左侧"
    )
    expect(translateEidosLite("zh", "Move terminal below file content")).toBe(
      "将终端移到文件内容下方"
    )
    expect(
      translateEidosLite(
        "zh",
        "Choose how Terminal and file content share the middle work area."
      )
    ).toBe("选择终端与文件内容如何共享中间工作区。")
    expect(
      translateEidosLite(
        "zh",
        "Built-in plugin for opening a shell in the current Space. It stays out of the workbench and loads only after you enable it."
      )
    ).toContain("内置插件")
  })

  it("translates LAN sync and device pairing copy", () => {
    expect(translateEidosLite("en", "LAN sync")).toBe("LAN sync")
    expect(translateEidosLite("zh", "LAN sync")).toBe("局域网同步")
    expect(translateEidosLite("zh", "Cloud sync")).toBe("云同步")
    expect(translateEidosLite("zh", "Devices")).toBe("设备")
    expect(
      translateEidosLite("zh", "Share this Space with paired devices")
    ).toBe("向已配对设备开放此 Space")
    expect(
      translateEidosLite(
        "zh",
        "Turn on the LAN service in Settings → Devices first."
      )
    ).toBe("请先在设置 → 设备中开启局域网服务")
    expect(
      translateEidosLite(
        "zh",
        "Allow “{name}” to connect? It can read and write the Spaces you share.",
        { name: "Pixel 6a" }
      )
    ).toBe("允许「Pixel 6a」连接？它将能读写已开放的 Spaces。")
    expect(
      translateEidosLite("zh", "Last contact · {time}", { time: "10:00" })
    ).toBe("最近通信 · 10:00")
    expect(
      translateEidosLite("zh", "Allow “{name}” to connect to this computer?", {
        name: "Pixel 6a",
      })
    ).toBe("允许“Pixel 6a”连接这台电脑？")
  })

  it("localizes macOS microphone guidance for voice input", () => {
    const message =
      "Microphone access was denied for voice input. On macOS, open System Settings → Privacy & Security → Microphone and enable Eidos Lite, then try again."
    expect(translateEidosLite("en", message)).toBe(message)
    expect(translateEidosLite("zh", message)).toContain("隐私与安全性 → 麦克风")
    expect(translateEidosLite("zh", message)).toContain("Eidos Lite")
    expect(translateEidosLite("pt-BR", message)).toContain("Microfone")
    expect(translateEidosLite("ja", message)).toContain("マイク")
    expect(translateEidosLite("ko", message)).toContain("마이크")
    for (const locale of ["en", "zh", "pt-BR", "ja", "ko"] as const) {
      expect(translateEidosLite(locale, message)).not.toContain(
        "Error invoking remote method"
      )
      expect(translateEidosLite(locale, message)).not.toContain(
        "eidos-lite:pi-asr-session-start"
      )
    }
  })
})
