import { describe, expect, it } from "vitest"

import {
  workspaceShortcutForKeyboardEvent,
  workspaceShortcutLabel,
} from "./workspace-shortcuts"
import { DEFAULT_EIDOS_LITE_KEYBOARD_SHORTCUTS } from "../shared/keyboard-shortcuts"

function shortcutEvent(
  overrides: Partial<Parameters<typeof workspaceShortcutForKeyboardEvent>[0]>
) {
  return {
    altKey: false,
    code: "",
    ctrlKey: false,
    key: "",
    metaKey: false,
    repeat: false,
    shiftKey: false,
    ...overrides,
  }
}

describe("Eidos Lite workspace shortcuts", () => {
  it("opens a new workspace tab with Mod+T", () => {
    for (const modifier of [{ metaKey: true }, { ctrlKey: true }]) {
      const event = shortcutEvent({ ...modifier, key: "t", code: "KeyT" })
      expect(workspaceShortcutForKeyboardEvent(event)).toBe("new-workspace-tab")
      expect(
        workspaceShortcutForKeyboardEvent({ ...event, repeat: true })
      ).toBeNull()
    }
  })
  it("toggles the right sidebar using the shifted backslash key", () => {
    for (const modifier of [{ metaKey: true }, { ctrlKey: true }]) {
      const event = shortcutEvent({
        ...modifier,
        code: "Backslash",
        key: "|",
        shiftKey: true,
      })
      expect(workspaceShortcutForKeyboardEvent(event)).toBe(
        "toggle-right-sidebar"
      )
      expect(
        workspaceShortcutForKeyboardEvent({ ...event, repeat: true })
      ).toBeNull()
    }
  })
  it("switches Files and Chats with Mod+Shift+E", () => {
    for (const modifier of [{ metaKey: true }, { ctrlKey: true }]) {
      const event = shortcutEvent({
        ...modifier,
        code: "KeyE",
        key: "E",
        shiftKey: true,
      })
      expect(workspaceShortcutForKeyboardEvent(event)).toBe(
        "toggle-files-chats"
      )
      expect(
        workspaceShortcutForKeyboardEvent({ ...event, repeat: true })
      ).toBeNull()
    }
  })
  it("opens side chat with Mod+J", () => {
    for (const modifier of [{ metaKey: true }, { ctrlKey: true }]) {
      expect(
        workspaceShortcutForKeyboardEvent(
          shortcutEvent({ key: "j", ...modifier })
        )
      ).toBe("toggle-side-chat")
    }
  })
  it("maps the platform modifier and 2 to Markdown mode switching", () => {
    for (const modifier of [{ metaKey: true }, { ctrlKey: true }]) {
      expect(
        workspaceShortcutForKeyboardEvent(
          shortcutEvent({ key: "2", ...modifier })
        )
      ).toBe("toggle-markdown-editing-mode")
      expect(
        workspaceShortcutForKeyboardEvent(
          shortcutEvent({ key: "2", shiftKey: true, ...modifier })
        )
      ).toBeNull()
    }
  })
  it("opens workspace search with the platform modifier without taking document Find", () => {
    for (const modifier of [{ metaKey: true }, { ctrlKey: true }]) {
      expect(
        workspaceShortcutForKeyboardEvent(
          shortcutEvent({ key: "F", shiftKey: true, ...modifier })
        )
      ).toBe("search-space-text")
      expect(
        workspaceShortcutForKeyboardEvent(
          shortcutEvent({ key: "f", ...modifier })
        )
      ).toBeNull()
    }
  })
  it("maps file creation and workspace toggles on macOS and other platforms", () => {
    expect(
      workspaceShortcutForKeyboardEvent(
        shortcutEvent({ key: "n", metaKey: true })
      )
    ).toBe("new-file")
    expect(
      workspaceShortcutForKeyboardEvent(
        shortcutEvent({ key: "1", metaKey: true })
      )
    ).toBe("focus-file-content")
    expect(
      workspaceShortcutForKeyboardEvent(
        shortcutEvent({ key: "\\", metaKey: true })
      )
    ).toBe("toggle-sidebar")
    expect(
      workspaceShortcutForKeyboardEvent(
        shortcutEvent({ key: "L", metaKey: true, shiftKey: true })
      )
    ).toBe("toggle-theme")
    expect(
      workspaceShortcutForKeyboardEvent(
        shortcutEvent({ ctrlKey: true, key: "H", shiftKey: true })
      )
    ).toBe("toggle-version")
    expect(
      workspaceShortcutForKeyboardEvent(
        shortcutEvent({ ctrlKey: true, key: "S", shiftKey: true })
      )
    ).toBe("toggle-sync")
    expect(
      workspaceShortcutForKeyboardEvent(
        shortcutEvent({ ctrlKey: true, key: "`" })
      )
    ).toBe("toggle-terminal")
    expect(
      workspaceShortcutForKeyboardEvent(
        shortcutEvent({
          code: "Backquote",
          ctrlKey: true,
          key: "Dead",
          shiftKey: true,
        })
      )
    ).toBe("toggle-terminal-position")
  })

  it("does not toggle on repeats, Alt combinations, or incomplete chords", () => {
    expect(
      workspaceShortcutForKeyboardEvent(
        shortcutEvent({ key: "b", metaKey: true, repeat: true })
      )
    ).toBeNull()
    expect(
      workspaceShortcutForKeyboardEvent(
        shortcutEvent({ altKey: true, key: "b", metaKey: true })
      )
    ).toBeNull()
    expect(
      workspaceShortcutForKeyboardEvent(
        shortcutEvent({ key: "h", metaKey: true })
      )
    ).toBeNull()
    expect(
      workspaceShortcutForKeyboardEvent(
        shortcutEvent({ ctrlKey: true, key: "PageDown" }),
        DEFAULT_EIDOS_LITE_KEYBOARD_SHORTCUTS,
        true
      )
    ).toBeNull()
  })

  it("renders platform-appropriate labels", () => {
    expect(workspaceShortcutLabel("new-file", true)).toBe("⌘N")
    expect(workspaceShortcutLabel("focus-file-content", true)).toBe("⌘1")
    expect(workspaceShortcutLabel("focus-file-content", false)).toBe("Ctrl+1")
    expect(workspaceShortcutLabel("toggle-sidebar", true)).toBe("⌘\\")
    expect(workspaceShortcutLabel("toggle-theme", true)).toBe("⌘⇧L")
    expect(workspaceShortcutLabel("toggle-version", true)).toBe("⌘⇧H")
    expect(workspaceShortcutLabel("toggle-sync", false)).toBe("Ctrl+Shift+S")
    expect(workspaceShortcutLabel("toggle-terminal", false)).toBe("Ctrl+`")
    expect(workspaceShortcutLabel("toggle-terminal-position", true)).toBe("⌃⇧`")
  })

  it("uses custom bindings immediately and allows commands to be cleared", () => {
    const shortcuts = {
      ...DEFAULT_EIDOS_LITE_KEYBOARD_SHORTCUTS,
      "toggle-sidebar": "Mod+Shift+E",
      "toggle-sync": null,
    }

    expect(
      workspaceShortcutForKeyboardEvent(
        shortcutEvent({ key: "E", metaKey: true, shiftKey: true }),
        shortcuts,
        true
      )
    ).toBe("toggle-sidebar")
    expect(
      workspaceShortcutForKeyboardEvent(
        shortcutEvent({ key: "S", metaKey: true, shiftKey: true }),
        shortcuts,
        true
      )
    ).toBeNull()
  })
})
