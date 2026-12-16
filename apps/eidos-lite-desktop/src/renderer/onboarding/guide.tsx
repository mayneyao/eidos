import { useLayoutEffect, useRef, useState } from "react"
import {
  Blocks,
  ChevronLeft,
  ChevronRight,
  Columns3,
  FolderOpen,
  FolderTree,
  Grid2X2,
  MessagesSquare,
  RefreshCw,
  Smartphone,
  Upload,
  X,
} from "lucide-react"
import { useCopy } from "./scene"
import "./guide.css"
import { IntroScenes } from "./intro-scenes"
import { DataScenes } from "./data-scenes"
import { ExtensionScenes } from "./extension-scenes"

const icons = [
  FolderOpen,
  Grid2X2,
  MessagesSquare,
  RefreshCw,
  Smartphone,
  Upload,
  FolderTree,
  Columns3,
  Blocks,
]

export default function Guide({
  initialStep,
  onClose,
}: {
  initialStep: 0 | 1
  onClose: () => void
}) {
  const l = useCopy()
  const [step, go] = useState<number>(initialStep)
  const dialog = useRef<HTMLDialogElement>(null)
  const close = useRef<HTMLButtonElement>(null)
  useLayoutEffect(() => {
    const node = dialog.current!
    node.showModal()
    close.current?.focus({ preventScroll: true })
    return () => node.close()
  }, [])
  useLayoutEffect(() => {
    const node = dialog.current
    if (!node || node.contains(document.activeElement)) return
    node
      .querySelector<HTMLElement>("#tour-heading")
      ?.focus({ preventScroll: true })
  }, [step])
  const titles = [
    l("一切皆文件，都归你所有", "Your files belong to you"),
    l("一个文件，多种视图", "One file, multiple views"),
    l("让 Pite 跨文件整理书单", "Organize a reading list across files"),
    l("找回误删的访谈问题", "Recover deleted interview questions"),
    l("把书单同步到手机", "Sync your reading list to your phone"),
    l("把你的书单发布成网站", "Publish your reading list as a website"),
    l("从插件市场或 Pite 获得新打开方式", "Add a viewer with a plugin or Pite"),
    l("让 Pite 为书单做统计图", "Ask Pite for a reading chart"),
    l(
      "让 Pite 把判断规则做成动作",
      "Turn priority rules into an action with Pite"
    ),
  ]
  const groups = [
    l("认识 Eidos", "Meet Eidos"),
    l("掌握你的数据", "Manage your data"),
    l("让 Eidos 适应你", "Make Eidos your own"),
  ]
  const hints = [
    "Space",
    ".eidos",
    navigator.platform.startsWith("Mac") ? "Pite · ⌘ J" : "Pite · Ctrl + J",
    l("版本历史", "History"),
    l("局域网同步", "LAN sync"),
    "Publish",
    l("文件打开方式", "Open with"),
    "Chart",
    "Smart Actions",
  ]
  const start = Math.floor((step - 1) / 3) * 3
  return (
    <dialog
      ref={dialog}
      data-onboarding=""
      aria-labelledby="tour-heading"
      onCancel={onClose}
      onKeyDown={(event) => {
        event.stopPropagation()
        if (
          event.defaultPrevented ||
          event.metaKey ||
          event.ctrlKey ||
          event.altKey ||
          !step
        )
          return
        if (event.key === "ArrowLeft" && step > 1) go(step - 1)
        if (event.key === "ArrowRight" && step !== 3 && step < 9) go(step + 1)
      }}
    >
      <div className="tour-body">
        <button
          type="button"
          ref={close}
          className="tour-close"
          aria-label={l("关闭", "Close")}
          onClick={onClose}
        >
          <X />
        </button>
        {step === 0 ? (
          <div className="tour-index">
            <h2 id="tour-heading" tabIndex={-1}>
              {l("入门指南", "Getting started")}
            </h2>
            {groups.map((title, g) => (
              <div key={title}>
                <h3>{title}</h3>
                {icons.slice(g * 3, g * 3 + 3).map((Icon, j) => {
                  const i = g * 3 + j
                  return (
                    <button type="button" key={i} onClick={() => go(i + 1)}>
                      <Icon />
                      {titles[i]}
                      <small>{hints[i]}</small>
                      <ChevronRight />
                    </button>
                  )
                })}
              </div>
            ))}
            <div className="tour-restart">
              <button
                type="button"
                className="tour-button primary"
                onClick={() => go(1)}
              >
                {l("从头体验", "Start from the beginning")}
              </button>
            </div>
          </div>
        ) : (
          <>
            {step <= 3 ? (
              <IntroScenes key={step} step={step} onNext={() => go(2)} />
            ) : step <= 6 ? (
              <DataScenes key={step} step={step} />
            ) : (
              <ExtensionScenes key={step} step={step} />
            )}
            <div className="tour-footer">
              <button type="button" onClick={() => go(0)}>
                {l("全部指南", "All guides")}
              </button>
              <div className="tour-dots">
                {titles.slice(start, start + 3).map((label, i) => (
                  <button
                    type="button"
                    key={label}
                    aria-label={label}
                    title={label}
                    aria-current={step === start + i + 1 ? "step" : undefined}
                    onClick={() => go(start + i + 1)}
                  />
                ))}
              </div>
              {step > 1 && (
                <button
                  type="button"
                  aria-label={l("上一步", "Previous")}
                  onClick={() => go(step - 1)}
                >
                  <ChevronLeft />
                </button>
              )}
              {step < 3 && (
                <button type="button" onClick={onClose}>
                  {l("跳过", "Skip")}
                </button>
              )}
              {step === 3 ? (
                <button
                  type="button"
                  className="tour-button primary"
                  onClick={onClose}
                >
                  {l("开始使用", "Get started")}
                </button>
              ) : step === 9 ? (
                <button type="button" onClick={() => go(0)}>
                  {l("完成", "Done")}
                </button>
              ) : (
                <button
                  type="button"
                  aria-label={l("下一步", "Next")}
                  onClick={() => go(step + 1)}
                >
                  <ChevronRight />
                </button>
              )}
            </div>
          </>
        )}
      </div>
    </dialog>
  )
}
