// @vitest-environment jsdom
import { act } from "react"
import { createRoot } from "react-dom/client"
import { it, expect, vi } from "vitest"
import { SidebarBrowser } from "./sidebar-browser"
import type { TranslationStatus } from "../shared/translation"
import { TranslationProvider } from "./translation"

it("keeps the same guest under dialogs, when switching tabs and when reusing a preview", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  const browserCommand = vi.fn(async (_cmd: unknown) => {})
  vi.stubGlobal("eidosLite", { browserCommand, onBrowserEvent: () => () => {} })
  const host = document.body.appendChild(document.createElement("div"))
  const root = createRoot(host)
  const render = (active: boolean, request = "one") =>
    act(async () =>
      root.render(
        <>
          <SidebarBrowser
            active={active}
            request={request}
            space="s"
            id="page"
            url={"https://demo.test/" + request}
            open={() => {}}
            update={() => {}}
          />
          {active && <div role="dialog" aria-modal="true" />}
        </>
      )
    )
  try {
    await render(true)
    const guest = host.querySelector("webview")
    expect(guest?.getAttribute("src")).toBe("https://demo.test/one")
    expect(browserCommand).toHaveBeenCalledTimes(2)
    await render(false)
    expect(guest?.isConnected).toBe(true)
    await render(true)
    await render(true, "two")
    expect(host.querySelector("webview")).toBe(guest)
    expect(browserCommand).toHaveBeenLastCalledWith({
      action: "navigate",
      space: "s",
      id: "page",
      url: "https://demo.test/two",
    })
  } finally {
    await act(async () => root.unmount())
    host.remove()
    vi.unstubAllGlobals()
  }
})

it("imports browser cookies, shows status feedback, handles empty/error states, clears site data, and closes on webview pointerdown or Escape", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  const browserCommand = vi.fn(async (_cmd: unknown) => {})
  const listBrowserExternalProfiles = vi.fn(async () => ({
    ok: true as const,
    profiles: [
      {
        source: "chrome" as const,
        browserName: "Google Chrome",
        profileId: "Default",
        profileName: "Work (dev@example.com)",
      },
    ],
  }))
  const importBrowserCookies = vi.fn(async () => ({
    ok: true as const,
    domain: "github.com",
    importedCount: 3,
    skippedCount: 0,
    browserName: "Google Chrome",
    profileName: "Work (dev@example.com)",
  }))
  const clearBrowserSiteData = vi.fn(async () => ({
    ok: true as const,
    domain: "github.com",
    clearedCount: 3,
  }))
  let webviewPointerDown: (() => void) | undefined
  vi.stubGlobal("eidosLite", {
    browserCommand,
    onBrowserEvent: () => () => {},
    onHtmlPreviewPointerDown: (listener: () => void) => {
      webviewPointerDown = listener
      return () => {
        if (webviewPointerDown === listener) webviewPointerDown = undefined
      }
    },
    listBrowserExternalProfiles,
    importBrowserCookies,
    clearBrowserSiteData,
  })

  const host = document.body.appendChild(document.createElement("div"))
  const root = createRoot(host)
  try {
    await act(async () =>
      root.render(
        <SidebarBrowser
          active={true}
          request="one"
          space="space-1"
          id="tab-1"
          url="https://gist.github.com/demo"
          open={() => {}}
          update={() => {}}
        />
      )
    )

    const trigger = host.querySelector<HTMLButtonElement>(
      'button[aria-label="Browser login & cookies"]'
    )!
    expect(trigger).toBeTruthy()
    expect(trigger.disabled).toBe(false)

    // Open popover and verify detected profile
    await act(async () => trigger.click())
    expect(listBrowserExternalProfiles).toHaveBeenCalledTimes(1)
    const dialog = document.querySelector<HTMLElement>(
      ".browser-session-popover"
    )!
    expect(dialog).toBeTruthy()
    expect(dialog.textContent).toContain("Google Chrome")
    expect(dialog.textContent).toContain("Work (dev@example.com)")

    // Dismiss via webview pointerdown
    await act(async () => webviewPointerDown?.())
    expect(document.querySelector(".browser-session-popover")).toBeNull()

    // Reopen and import cookies
    await act(async () => trigger.click())
    const profileButton = document.querySelector<HTMLButtonElement>(
      ".browser-session-profile"
    )!
    await act(async () => profileButton.click())
    expect(importBrowserCookies).toHaveBeenCalledWith({
      space: "space-1",
      id: "tab-1",
      source: "chrome",
      profileId: "Default",
      url: "https://gist.github.com/demo",
    })
    expect(document.querySelector(".browser-session-popover")).toBeNull()
    const notice = host.querySelector(".browser-session-notice")
    expect(notice?.textContent).toContain(
      "Imported 3 cookies for github.com from Google Chrome (Work (dev@example.com))"
    )

    // Zero cookies keeps popover open with status info
    importBrowserCookies.mockResolvedValueOnce({
      ok: true,
      domain: "github.com",
      importedCount: 0,
      skippedCount: 0,
      browserName: "Google Chrome",
      profileName: "Work (dev@example.com)",
    })
    await act(async () => trigger.click())
    await act(async () =>
      document
        .querySelector<HTMLButtonElement>(".browser-session-profile")!
        .click()
    )
    expect(
      document.querySelector(".browser-session-info")?.textContent
    ).toContain("No cookies found for github.com")

    // Error shows alert inside popover
    importBrowserCookies.mockResolvedValueOnce({
      ok: false,
      error: "macOS Keychain access was denied.",
    } as never)
    await act(async () =>
      document
        .querySelector<HTMLButtonElement>(".browser-session-profile")!
        .click()
    )
    expect(
      document.querySelector(".browser-session-error")?.textContent
    ).toContain("macOS Keychain access was denied.")

    // Escape closes popover
    await act(async () => {
      document.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true })
      )
    })
    expect(document.querySelector(".browser-session-popover")).toBeNull()

    // Clear site data asks for confirmation first, then closes popover
    // and shows notice after confirming
    await act(async () => trigger.click())
    expect(
      document.querySelector(".browser-session-popover")?.textContent
    ).toContain("Clear cookies & data for github.com…")
    await act(async () =>
      document
        .querySelector<HTMLButtonElement>(".browser-session-clear")!
        .click()
    )
    expect(clearBrowserSiteData).not.toHaveBeenCalled()
    expect(
      document.querySelector(".browser-session-popover")?.textContent
    ).toContain(
      "This clears cookies for github.com and all its subdomains, plus site data for the current origin (https://gist.github.com)."
    )
    await act(async () =>
      document
        .querySelector<HTMLButtonElement>(".browser-session-clear")!
        .click()
    )
    expect(clearBrowserSiteData).toHaveBeenCalledWith({
      space: "space-1",
      id: "tab-1",
      url: "https://gist.github.com/demo",
    })
    expect(document.querySelector(".browser-session-popover")).toBeNull()
    expect(
      host.querySelector(".browser-session-notice")?.textContent
    ).toContain(
      "Cleared cookies for github.com and all its subdomains. Site data was cleared for the current origin only."
    )
  } finally {
    await act(async () => root.unmount())
    host.remove()
    vi.unstubAllGlobals()
  }
})

it("asks before clearing exact-host cookies, honors cancel, and never reports a failed clear as success", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  const browserCommand = vi.fn(async (_cmd: unknown) => {})
  const clearBrowserSiteData = vi.fn(async () => ({
    ok: false as const,
    error: "Some site data could not be cleared.",
  }))
  vi.stubGlobal("eidosLite", {
    browserCommand,
    onBrowserEvent: () => () => {},
    onHtmlPreviewPointerDown: () => () => {},
    listBrowserExternalProfiles: vi.fn(async () => ({
      ok: true as const,
      profiles: [],
    })),
    clearBrowserSiteData,
  })
  const host = document.body.appendChild(document.createElement("div"))
  const root = createRoot(host)
  const render = (url: string) =>
    act(async () =>
      root.render(
        <SidebarBrowser
          active
          space="space-1"
          id="tab-1"
          url={url}
          open={() => {}}
          update={() => {}}
        />
      )
    )
  const popover = () => document.querySelector(".browser-session-popover")
  const buttonByText = (text: string) =>
    [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) =>
      b.textContent?.includes(text)
    )
  try {
    await render("https://nas.local/")
    const trigger = host.querySelector<HTMLButtonElement>(
      'button[aria-label="Browser login & cookies"]'
    )!
    await act(async () => trigger.click())
    await act(async () =>
      buttonByText("Clear cookies & data for nas.local")!.click()
    )
    expect(clearBrowserSiteData).not.toHaveBeenCalled()
    expect(popover()?.textContent).toContain(
      "This clears cookies for nas.local only, plus site data for the current origin (https://nas.local)."
    )
    // Cancel resets the confirmation without clearing anything.
    await act(async () => buttonByText("Cancel")!.click())
    expect(popover()?.textContent).not.toContain("current origin")
    expect(clearBrowserSiteData).not.toHaveBeenCalled()
    // Confirming a failed clear shows the error, never a success notice.
    await act(async () =>
      buttonByText("Clear cookies & data for nas.local")!.click()
    )
    await act(async () => buttonByText("Clear cookies & data")!.click())
    expect(clearBrowserSiteData).toHaveBeenCalledTimes(1)
    expect(
      document.querySelector(".browser-session-error")?.textContent
    ).toContain("Some site data could not be cleared.")
    expect(host.querySelector(".browser-session-notice")).toBeNull()
    expect(popover()).not.toBeNull()
    // A successful exact-host clear reports only the origin's site data.
    clearBrowserSiteData.mockResolvedValueOnce({
      ok: true,
      domain: "nas.local",
      clearedCount: 1,
    } as never)
    await act(async () => buttonByText("Clear cookies & data")!.click())
    expect(
      host.querySelector(".browser-session-notice")?.textContent
    ).toContain(
      "Cleared cookies for nas.local only. Site data was cleared for the current origin only."
    )
    expect(popover()).toBeNull()
  } finally {
    await act(async () => root.unmount())
    host.remove()
    vi.unstubAllGlobals()
  }
})

it("resets clear confirmation on page switch and suppresses the stale clear result", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  const browserCommand = vi.fn(async (_cmd: unknown) => {})
  let resolveClear:
    | ((value: { ok: true; domain: string; clearedCount: number }) => void)
    | undefined
  const clearBrowserSiteData = vi.fn(
    () =>
      new Promise<{ ok: true; domain: string; clearedCount: number }>(
        (resolve) => {
          resolveClear = resolve
        }
      )
  )
  vi.stubGlobal("eidosLite", {
    browserCommand,
    onBrowserEvent: () => () => {},
    onHtmlPreviewPointerDown: () => () => {},
    listBrowserExternalProfiles: vi.fn(async () => ({
      ok: true as const,
      profiles: [],
    })),
    clearBrowserSiteData,
  })
  const host = document.body.appendChild(document.createElement("div"))
  const root = createRoot(host)
  const render = (
    url: string,
    request: string,
    space = "space-1",
    id = "tab-1"
  ) =>
    act(async () =>
      root.render(
        <SidebarBrowser
          active
          request={request}
          space={space}
          id={id}
          url={url}
          open={() => {}}
          update={() => {}}
        />
      )
    )
  const buttonByText = (text: string) =>
    [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) =>
      b.textContent?.includes(text)
    )
  try {
    await render("https://gist.github.com/demo", "one")
    const trigger = host.querySelector<HTMLButtonElement>(
      'button[aria-label="Browser login & cookies"]'
    )!
    await act(async () => trigger.click())
    await act(async () =>
      buttonByText("Clear cookies & data for github.com…")!.click()
    )
    expect(
      document.querySelector(".browser-session-popover")?.textContent
    ).toContain("current origin")
    // Switching Space/tab also resets the pending confirmation.
    await render("https://gist.github.com/demo", "one", "space-2", "tab-2")
    expect(
      document.querySelector(".browser-session-popover")?.textContent
    ).not.toContain("current origin")
    await act(async () =>
      buttonByText("Clear cookies & data for github.com…")!.click()
    )
    expect(
      document.querySelector(".browser-session-popover")?.textContent
    ).toContain("current origin")
    // Switching pages resets the pending confirmation.
    await render("https://example.com/other", "two")
    expect(
      document.querySelector(".browser-session-popover")?.textContent
    ).not.toContain("current origin")
    // Start a clear on the new page, then switch away mid-flight.
    await act(async () =>
      buttonByText("Clear cookies & data for example.com")!.click()
    )
    await act(async () => buttonByText("Clear cookies & data")!.click())
    expect(clearBrowserSiteData).toHaveBeenCalledTimes(1)
    await render("https://elsewhere.example/", "three")
    await act(async () =>
      resolveClear?.({ ok: true, domain: "example.com", clearedCount: 2 })
    )
    expect(host.querySelector(".browser-session-notice")).toBeNull()
  } finally {
    await act(async () => root.unmount())
    host.remove()
    vi.unstubAllGlobals()
  }
})

it("translates on Option only over an enabled browser and routes missing packs to settings", async () => {
  let onEvent: (event: {
    type: "translate-hover"
    id: string
  }) => void = () => {}
  const tap = () =>
    act(async () => onEvent({ type: "translate-hover", id: "tab-1" }))
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  const browserCommand = vi.fn(async (_cmd: unknown) => {})
  const browserTranslation = vi.fn(
    async (_request: { token: string }): Promise<TranslationStatus> => ({
      ok: true,
    })
  )
  vi.stubGlobal("eidosLite", {
    browserCommand,
    browserTranslation,
    openSettings: vi.fn(async () => {}),
    onBrowserEvent: (cb: typeof onEvent) => {
      onEvent = cb
      return () => {}
    },
    onHtmlPreviewPointerDown: () => () => {},
    listBrowserExternalProfiles: vi.fn(async () => ({
      ok: true as const,
      profiles: [],
    })),
  })
  const host = document.body.appendChild(document.createElement("div"))
  const root = createRoot(host)
  const render = (enabled: boolean) =>
    act(async () =>
      root.render(
        <TranslationProvider value={enabled ? "en:zh" : ""}>
          <SidebarBrowser
            active
            space="space-1"
            id="tab-1"
            url="https://example.com/article"
            open={() => {}}
            update={() => {}}
          />
        </TranslationProvider>
      )
    )
  const button = () =>
    host.querySelector<HTMLButtonElement>(
      'button[aria-label="Translate this page"]'
    )
  try {
    await render(false)
    expect(button()).toBeNull()
    await render(true)
    expect(button()).toBeNull()
    await tap()
    expect(browserTranslation).not.toHaveBeenCalled()
    const surface = host.querySelector(".browser-surface")!
    vi.spyOn(surface, "matches").mockImplementation(
      (selector) => selector === ":hover"
    )
    await tap()
    expect(browserTranslation).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "next",
        url: "https://example.com/article",
        space: "space-1",
        id: "tab-1",
      })
    )
    expect(browserTranslation).toHaveBeenCalledTimes(1)
    browserTranslation.mockResolvedValueOnce({
      ok: false,
      error: "download-required",
    })
    await tap()
    expect(host.textContent).toContain("Download the language pack in Settings")
    await act(async () =>
      Array.from(host.querySelectorAll("button"))
        .find((el) => el.textContent === "Settings")!
        .click()
    )
    expect(window.eidosLite.openSettings).toHaveBeenCalledWith("experimental")
    await tap()
    await render(false)
    expect(browserTranslation).toHaveBeenLastCalledWith(
      expect.objectContaining({ action: "stop" })
    )
  } finally {
    await act(async () => root.unmount())
    host.remove()
    vi.unstubAllGlobals()
  }
})

it("renders distinct browser brand icons per external profile source", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  vi.stubGlobal("eidosLite", {
    browserCommand: vi.fn(async () => {}),
    onBrowserEvent: () => () => {},
    listBrowserExternalProfiles: vi.fn(async () => ({
      ok: true as const,
      profiles: [
        {
          source: "chrome" as const,
          browserName: "Google Chrome",
          profileId: "Default",
          profileName: "Default",
        },
        {
          source: "edge" as const,
          browserName: "Microsoft Edge",
          profileId: "Default",
          profileName: "Work",
        },
        {
          source: "firefox" as const,
          browserName: "Firefox",
          profileId: "default-release",
          profileName: "default-release",
        },
      ],
    })),
    importBrowserCookies: vi.fn(),
    clearBrowserSiteData: vi.fn(),
  })

  const host = document.body.appendChild(document.createElement("div"))
  const root = createRoot(host)
  try {
    await act(async () =>
      root.render(
        <SidebarBrowser
          active={true}
          request="one"
          space="space-1"
          id="tab-1"
          url="https://github.com"
          open={() => {}}
          update={() => {}}
        />
      )
    )
    const trigger = host.querySelector<HTMLButtonElement>(
      'button[aria-label="Browser login & cookies"]'
    )!
    await act(async () => trigger.click())
    expect(document.querySelector('[data-browser-icon="chrome"]')).toBeTruthy()
    expect(document.querySelector('[data-browser-icon="edge"]')).toBeTruthy()
    expect(document.querySelector('[data-browser-icon="firefox"]')).toBeTruthy()
  } finally {
    await act(async () => root.unmount())
    host.remove()
    vi.unstubAllGlobals()
  }
})

it("surfaces macOS permission-blocked browsers with their icons and guidance", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  vi.stubGlobal("eidosLite", {
    browserCommand: vi.fn(async () => {}),
    onBrowserEvent: () => () => {},
    listBrowserExternalProfiles: vi.fn(async () => ({
      ok: true as const,
      profiles: [
        {
          source: "arc" as const,
          browserName: "Arc",
          profileId: "Default",
          profileName: "Person 1",
        },
      ],
      blockedBrowsers: [
        {
          source: "chrome" as const,
          browserName: "Google Chrome",
          reason: "permission-denied" as const,
        },
        {
          source: "edge" as const,
          browserName: "Microsoft Edge",
          reason: "permission-denied" as const,
        },
      ],
    })),
    importBrowserCookies: vi.fn(),
    clearBrowserSiteData: vi.fn(),
  })

  const host = document.body.appendChild(document.createElement("div"))
  const root = createRoot(host)
  try {
    await act(async () =>
      root.render(
        <SidebarBrowser
          active={true}
          request="one"
          space="space-1"
          id="tab-1"
          url="https://github.com"
          open={() => {}}
          update={() => {}}
        />
      )
    )
    const trigger = host.querySelector<HTMLButtonElement>(
      'button[aria-label="Browser login & cookies"]'
    )!
    await act(async () => trigger.click())
    const blocked = document.querySelector(
      '[data-blocked-browsers="chrome,edge"]'
    )
    expect(blocked).toBeTruthy()
    expect(blocked?.textContent).toContain("Google Chrome, Microsoft Edge")
    expect(blocked?.querySelector('[data-browser-icon="chrome"]')).toBeTruthy()
    expect(blocked?.querySelector('[data-browser-icon="edge"]')).toBeTruthy()
  } finally {
    await act(async () => root.unmount())
    host.remove()
    vi.unstubAllGlobals()
  }
})

it("requests macOS profile access on click and supports Windows App-Bound Encryption + JSON cookie paste import", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  const requestBrowserProfileAccess = vi.fn(async () => ({
    ok: true as const,
    granted: false,
    profiles: [],
    blockedBrowsers: [
      {
        source: "chrome" as const,
        browserName: "Google Chrome",
        reason: "permission-denied" as const,
      },
    ],
  }))
  const openBrowserPrivacySettings = vi.fn(async () => true)
  const importBrowserCookieText = vi.fn(async () => ({
    ok: true as const,
    domain: "example.com",
    importedCount: 1,
    skippedCount: 0,
    browserName: "Cookies",
    profileName: "",
  }))
  vi.stubGlobal("eidosLite", {
    browserCommand: vi.fn(async () => {}),
    onBrowserEvent: () => () => {},
    listBrowserExternalProfiles: vi.fn(async () => ({
      ok: true as const,
      profiles: [],
      blockedBrowsers: [
        {
          source: "chrome" as const,
          browserName: "Google Chrome",
          reason: "permission-denied" as const,
        },
        {
          source: "edge" as const,
          browserName: "Microsoft Edge",
          reason: "app-bound-encryption" as const,
        },
      ],
    })),
    requestBrowserProfileAccess,
    openBrowserPrivacySettings,
    importBrowserCookies: vi.fn(),
    importBrowserCookieText,
    clearBrowserSiteData: vi.fn(),
  })

  const host = document.body.appendChild(document.createElement("div"))
  const root = createRoot(host)
  try {
    await act(async () =>
      root.render(
        <SidebarBrowser
          active={true}
          request="one"
          space="space-1"
          id="tab-1"
          url="https://example.com"
          open={() => {}}
          update={() => {}}
        />
      )
    )
    const trigger = host.querySelector<HTMLButtonElement>(
      'button[aria-label="Browser login & cookies"]'
    )!
    await act(async () => trigger.click())

    // App-Bound Encryption notice renders with Edge icon
    const abe = document.querySelector('[data-app-bound-browsers="edge"]')
    expect(abe).toBeTruthy()
    expect(abe?.textContent).toContain("Windows App-Bound Encryption")

    // Clicking permission-denied Chrome triggers requestBrowserProfileAccess
    // and automatically opens System Settings when macOS denies without prompt
    const authBtn = document.querySelector<HTMLButtonElement>(
      ".browser-session-authorize"
    )!
    await act(async () => authBtn.click())
    expect(requestBrowserProfileAccess).toHaveBeenCalledWith("chrome")
    expect(openBrowserPrivacySettings).toHaveBeenCalledTimes(1)
    const privacyBtn = Array.from(document.querySelectorAll("button")).find(
      (b) => b.textContent?.includes("Open System Settings")
    )!
    expect(privacyBtn).toBeTruthy()
    await act(async () => privacyBtn.click())
    expect(openBrowserPrivacySettings).toHaveBeenCalledTimes(2)

    // Expand JSON/cookies.txt import and submit
    const toggleBtn = Array.from(document.querySelectorAll("button")).find(
      (b) => b.textContent?.includes("Import from JSON or cookies.txt")
    )!
    await act(async () => toggleBtn.click())
    const textarea = document.querySelector<HTMLTextAreaElement>(
      ".browser-session-textarea"
    )!
    const sampleJson = JSON.stringify([
      { name: "sid", value: "abc", domain: ".example.com" },
    ])
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLTextAreaElement.prototype,
        "value"
      )!.set!.call(textarea, sampleJson)
      textarea.dispatchEvent(new Event("input", { bubbles: true }))
    })
    const submitBtn = document.querySelector<HTMLButtonElement>(
      ".browser-session-import-submit"
    )!
    await act(async () => submitBtn.click())
    expect(importBrowserCookieText).toHaveBeenCalledWith({
      space: "space-1",
      id: "tab-1",
      url: "https://example.com",
      text: sampleJson,
    })
    expect(host.textContent).toContain("Imported 1 cookie for example.com")
  } finally {
    await act(async () => root.unmount())
    host.remove()
    vi.unstubAllGlobals()
  }
})
