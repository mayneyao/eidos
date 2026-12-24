// @vitest-environment jsdom
import { act } from "react"
import { createRoot } from "react-dom/client"
import { describe, expect, it, vi } from "vitest"
import {
  EidosFileUIProvider,
  useEidosFileUI,
} from "@eidos.space/eidos-file-ui/context"
import type { MarkdownEditorProps } from "@eidos.space/markdown"
import {
  RecordContentProvider,
  getMobileMarkdownOptions,
} from "./record-content"

const editor = vi.hoisted(() => ({ props: null as MarkdownEditorProps | null }))
vi.mock("@eidos.space/markdown", () => ({
  MarkdownEditor: (props: MarkdownEditorProps) => {
    editor.props = props
    return <div data-rich-editor="" contentEditable tabIndex={0} />
  },
}))

describe("browser record content integration", () => {
  it("uses English editor defaults or Chinese mobile labels without changing interaction options", () => {
    const english = getMobileMarkdownOptions("en")
    const chinese = getMobileMarkdownOptions("zh")
    const portuguese = getMobileMarkdownOptions("pt-BR")
    expect(english.labels).toBeUndefined()
    expect(chinese.labels?.hideKeyboard).toBe("收起键盘")
    expect(chinese.labels?.imageSettings).toBe("图片设置")
    expect(english.interactions).toEqual(chinese.interactions)
    expect(portuguese.locale).toBe("pt-BR")
    expect(portuguese.interactions).toEqual(english.interactions)
  })
  it("disables heading folding on mobile so the fold-only insert plugin is not mounted", () => {
    const options = getMobileMarkdownOptions("en")
    expect(options.interactions.collapsibleHeadings).toBe(false)
    // MarkdownEditor mounts InsertBlockPlugin only when insertMenu,
    // blockDrag, or collapsibleHeadings is enabled; all three are off here,
    // so the plugin must not run just to render the fold trigger.
    expect(options.interactions.insertMenu).toBe(false)
    expect(options.interactions.blockDrag).toBe(false)
  })
  it("focuses the existing editor on each explicit title navigation request", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
    const host = document.createElement("div")
    document.body.append(host)
    const root = createRoot(host)
    function Probe({ token }: { token: number }) {
      return useEidosFileUI().renderMarkdownEditor?.({
        cacheKey: "record:body",
        content: "Draft",
        disabled: false,
        onChange: vi.fn(),
        focusRequestToken: token,
      })
    }
    try {
      const render = async (token: number) => {
        await act(async () =>
          root.render(
            <RecordContentProvider>
              <Probe token={token} />
            </RecordContentProvider>
          )
        )
      }
      await render(0)
      const editorElement =
        host.querySelector<HTMLElement>("[data-rich-editor]")!
      expect(document.activeElement).not.toBe(editorElement)
      await render(1)
      expect(document.activeElement).toBe(editorElement)
      editorElement.blur()
      await render(2)
      expect(document.activeElement).toBe(editorElement)
      expect(host.querySelector("[data-rich-editor]")).toBe(editorElement)
    } finally {
      await act(async () => root.unmount())
      host.remove()
      vi.unstubAllGlobals()
    }
  })
  it.each(["desktop", "mobile"] as const)(
    "shares rich editing and host capabilities in %s mode",
    async (interactionMode) => {
      vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
      const host = document.createElement("div")
      const root = createRoot(host)
      const onChange = vi.fn()
      const onDismissKeyboard = vi.fn()
      const onImportFiles = vi.fn().mockResolvedValue([])
      let context: ReturnType<typeof useEidosFileUI> | undefined
      function Probe() {
        context = useEidosFileUI()
        return context.renderMarkdownEditor?.({
          cacheKey: "record:body",
          content: "# Text",
          disabled: false,
          onChange,
        })
      }
      try {
        await act(async () =>
          root.render(
            <EidosFileUIProvider
              interactionMode={interactionMode}
              locale="zh"
              themeName="dark"
              contentImageBaseUrl="/api/assets/"
            >
              <RecordContentProvider
                onDismissKeyboard={onDismissKeyboard}
                onImportFiles={onImportFiles}
              >
                <Probe />
              </RecordContentProvider>
            </EidosFileUIProvider>
          )
        )
        expect(context?.markdownEditingMode).toBe("wysiwyg")
        expect(host.querySelector("[data-rich-editor]")).not.toBeNull()
        expect(editor.props).toMatchObject({
          documentKey: "record:body",
          markdown: "# Text",
          readOnly: false,
          theme: "dark",
          layout: "embedded",
          autoFocus: false,
          inputProfile: "fragment",
        })
        expect(editor.props?.toolbarMode).toBe(
          interactionMode === "mobile" ? "mobile" : undefined
        )
        if (interactionMode === "mobile") {
          expect(editor.props?.interactions).toEqual({
            toolbar: true,
            blockDrag: false,
            blockSelection: false,
            insertMenu: false,
            collapsibleHeadings: false,
          })
          expect(editor.props?.labels?.hideKeyboard).toBe("收起键盘")
        } else {
          expect(editor.props?.interactions).toBeUndefined()
        }
        editor.props?.onDismissKeyboard?.()
        expect(onDismissKeyboard).toHaveBeenCalledOnce()
        await editor.props?.onImportFiles?.({
          kind: "image",
          signal: new AbortController().signal,
        })
        expect(onImportFiles).toHaveBeenCalledOnce()
        editor.props?.onMarkdownChange("edited")
        expect(onChange).toHaveBeenCalledWith("edited")
        expect(await context?.resolveMarkdownImageUrl?.("./photo.png")).toBe(
          new URL("/api/assets/photo.png", window.location.href).href
        )
        expect(
          await context?.resolveMarkdownImageUrl?.("javascript:alert(1)")
        ).toBeNull()
        expect(
          context?.renderMarkdownHtml?.("==highlight==", {}).html
        ).toContain("<mark>")
        const rendered = context?.renderMarkdownHtml?.(
          "![Local](assets/photo.png)\n\n![Remote](https://example.com/photo.png)",
          {
            imageBaseUrl:
              "https://appassets.androidplatform.net/document/session/",
          }
        )
        const preview = document.createElement("template")
        preview.innerHTML = rendered!.html
        expect(
          preview.content.querySelector('img[alt="Local"]')?.getAttribute("src")
        ).toBe(
          "https://appassets.androidplatform.net/document/session/assets/photo.png"
        )
        expect(
          preview.content
            .querySelector('img[alt="Remote"]')
            ?.getAttribute("src")
        ).toBe("https://example.com/photo.png")
      } finally {
        await act(async () => root.unmount())
        vi.unstubAllGlobals()
      }
    }
  )
})
