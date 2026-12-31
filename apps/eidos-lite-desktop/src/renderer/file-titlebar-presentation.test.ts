import { describe, expect, it } from "vitest"

import { fileTitlebarPresentation } from "./file-titlebar-presentation"

describe("fileTitlebarPresentation", () => {
  it("keeps the filename separate from its editor label", () => {
    expect(
      fileTitlebarPresentation("Space", "folder/requests.eidos", null, {
        documentPath: "folder/requests.eidos",
        label: "Smart Actions",
      })
    ).toEqual({
      documentPath: "folder/requests.eidos",
      title: "requests.eidos",
      editorLabel: "Smart Actions",
      pending: false,
    })
    for (const label of ["Source", "Rich text"]) {
      expect(
        fileTitlebarPresentation("Space", "note.md", null, {
          documentPath: "note.md",
          label,
        })
      ).toMatchObject({ title: "note.md", editorLabel: label })
    }
  })
  it("does not carry an editor label into another or pending document", () => {
    const editor = { documentPath: "old.eidos", label: "Smart Actions" }
    expect(
      fileTitlebarPresentation("Space", "old.eidos", "new.eidos", editor)
        .editorLabel
    ).toBeUndefined()
    expect(
      fileTitlebarPresentation("Space", "new.eidos", null, editor).title
    ).toBe("new.eidos")
    expect(
      fileTitlebarPresentation("Space", "old.eidos", "new.eidos", editor).title
    ).toBe("new.eidos")
  })
  it("shows the requested file throughout an asynchronous switch", () => {
    expect(
      fileTitlebarPresentation("My Space", "previous.eidos", "images/next.jpg")
    ).toEqual({
      documentPath: "images/next.jpg",
      title: "next.jpg",
      pending: true,
    })
  })

  it("shows only the file name for a root file", () => {
    expect(fileTitlebarPresentation("My Space", "notes.eidos", null)).toEqual({
      documentPath: "notes.eidos",
      title: "notes.eidos",
      pending: false,
    })
  })

  it("falls back to the Space name only when no document is active or pending", () => {
    expect(fileTitlebarPresentation("My Space", null, null)).toEqual({
      documentPath: null,
      title: "My Space",
      pending: false,
    })
  })
})
