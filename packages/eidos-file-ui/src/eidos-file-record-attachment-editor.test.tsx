// @vitest-environment jsdom

import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import {
  decodeEidosFileValues,
  encodeEidosFileValues,
  encodeEidosFileAttachmentPaths,
  type FileEntry,
} from "@eidos.space/eidos-file"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { EidosFileRecordAttachmentEditor } from "./eidos-file-record-attachment-editor"
import { EidosFileUIProvider } from "./context"

;(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true

describe("EidosFileRecordAttachmentEditor", () => {
  let container: HTMLDivElement
  let root: Root

  beforeEach(() => {
    container = document.createElement("div")
    document.body.appendChild(container)
    root = createRoot(container)
  })

  afterEach(() => {
    act(() => root.unmount())
    container.remove()
  })

  it("keeps a single mobile image preview separate from removal", async () => {
    const onChange = vi.fn(async (_value: string | null) => undefined)
    const render = async (paths: string[]) => {
      await act(async () =>
        root.render(
          <EidosFileUIProvider interactionMode="mobile">
            <EidosFileRecordAttachmentEditor
              value={encodeEidosFileValues(
                paths.map((uri, index) => ({
                  id: `0198c6b9-c9a3-7cb9-82d0-dfb39d51c45${index}`,
                  name: uri.slice(7),
                  size: "42",
                  mediaType: "image/png",
                  uri,
                }))
              )}
              disabled={false}
              onChange={onChange}
            />
          </EidosFileUIProvider>
        )
      )
    }
    await render(["assets/cover.png"])
    expect(
      container.querySelectorAll("[data-eidos-file-entry-cover]")
    ).toHaveLength(1)
    expect(container.textContent).toContain("cover.png")
    const remove = container.querySelector<HTMLButtonElement>(
      '[aria-label="Remove cover.png"]'
    )
    expect(remove).not.toBeNull()
    await act(async () => remove!.click())
    expect(onChange).toHaveBeenCalledExactlyOnceWith(null)
    await render(["assets/cover.png", "assets/second.png"])
    expect(container.querySelector("[data-eidos-file-entry-cover]")).toBeNull()
    expect(container.querySelectorAll('[aria-label^="Remove "]')).toHaveLength(
      2
    )
  })

  it("separates the mobile photo and document import requests", async () => {
    const onImportFiles = vi.fn(async () => [])
    await act(async () =>
      root.render(
        <EidosFileUIProvider interactionMode="mobile">
          <EidosFileRecordAttachmentEditor
            value={null}
            disabled={false}
            onChange={async () => {}}
            onImportFiles={onImportFiles}
          />
        </EidosFileUIProvider>
      )
    )
    for (const label of ["Add from photos", "Add files"]) {
      await act(async () => {
        Array.from(container.querySelectorAll("button"))
          .find((button) => button.textContent?.includes(label))!
          .click()
      })
    }
    expect(onImportFiles.mock.calls).toEqual([[{ imagesOnly: true }], []])
    expect(container.textContent).not.toContain("Take photo")
  })

  it("imports a camera image only after a successful mobile capture", async () => {
    const photo = decodeEidosFileValues(
      encodeEidosFileAttachmentPaths(["assets/photo.jpg"])
    )[0]!
    const capturePhoto = vi.fn(async () => [photo]).mockResolvedValueOnce([])
    const onChange = vi.fn(async (_value: string | null) => undefined)
    const onImportFiles = vi.fn(async () => [])
    const render = async (readOnly: boolean) =>
      act(async () =>
        root.render(
          <EidosFileUIProvider
            interactionMode="mobile"
            capturePhoto={capturePhoto}
          >
            <EidosFileRecordAttachmentEditor
              value={null}
              disabled={false}
              readOnly={readOnly}
              onChange={onChange}
              onImportFiles={onImportFiles}
            />
          </EidosFileUIProvider>
        )
      )
    await render(false)
    const button = () =>
      Array.from(container.querySelectorAll("button")).find(
        (item) => item.textContent === "Take photo"
      )!
    await act(async () => button().click())
    expect(onChange).not.toHaveBeenCalled()
    await act(async () => button().click())
    expect(onChange).toHaveBeenCalledExactlyOnceWith(
      encodeEidosFileValues([photo])
    )
    expect(onImportFiles).not.toHaveBeenCalled()
    await render(true)
    expect(button().disabled).toBe(true)
  })

  it("imports and removes Space files without a modal editor", async () => {
    const onChange = vi.fn(async (_value: string | null) => undefined)
    const existingValue = encodeEidosFileAttachmentPaths(["assets/old.png"])
    const existing = decodeEidosFileValues(existingValue)[0]!
    const imported: FileEntry = {
      id: "0198c6b9-c9a3-7cb9-82d0-dfb39d51c45e",
      mediaType: "image/png",
      name: "new.png",
      size: "42",
      uri: "assets/new.png",
    }
    const duplicate: FileEntry = {
      ...existing,
      id: "0198c6b9-c9a3-7cb9-82d0-dfb39d51c45f",
    }
    const onImportFiles = vi.fn(async () => [duplicate, imported])
    await act(async () => {
      root.render(
        <EidosFileRecordAttachmentEditor
          value={existingValue}
          disabled={false}
          onChange={onChange}
          onImportFiles={onImportFiles}
        />
      )
    })

    await act(async () => {
      Array.from(container.querySelectorAll("button"))
        .find((button) => button.textContent?.includes("Add files"))
        ?.click()
      await Promise.resolve()
    })
    expect(onImportFiles).toHaveBeenCalledTimes(1)
    expect(
      decodeEidosFileValues(onChange.mock.calls[0]?.[0]).map(
        (entry) => entry.uri
      )
    ).toEqual(["assets/old.png", "assets/new.png"])

    onChange.mockClear()
    await act(async () => {
      container
        .querySelector<HTMLButtonElement>('[aria-label="Remove old.png"]')
        ?.click()
      await Promise.resolve()
    })
    expect(decodeEidosFileValues(onChange.mock.calls[0]?.[0])).toEqual([])
  })
})
