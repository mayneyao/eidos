import { useState } from "react"
import {
  Check,
  ChevronDown,
  ChevronLeft,
  CircleCheck,
  FileText,
  FolderOpen,
  Globe,
  History,
  LayoutGrid,
  Monitor,
  Smartphone,
  Upload,
  Wifi,
} from "lucide-react"

import { BookCover, Scene, useBooks, useCopy } from "./scene"
import "./data-scenes.css"

// Every operation here is a local rehearsal, including recovery, sharing and publishing.
export function DataScenes({ step }: { step: number }) {
  if (step === 4) return <HistoryScene />
  if (step === 5) return <NearbyScene />
  return <PublishScene />
}

function HistoryScene() {
  const l = useCopy()
  const [saved, setSaved] = useState(false)
  const file = l("访谈.md", "Interview.md")
  return (
    <Scene
      title={
        saved
          ? l(
              "问题找回了，今天的修改也还在",
              "Your question is back. Today's edits are safe."
            )
          : l("误删了一个访谈问题？", "Deleted a question by mistake?")
      }
      description={
        saved
          ? l(
              "从旧版副本里复制需要的段落，当前文件保持不变。",
              "Copy the missing paragraph from the saved copy. Your file stays intact."
            )
          : l(
              "打开版本历史，对照修改前后的内容，保存旧版副本。",
              "Compare changes in version history and save a copy from before the edit."
            )
      }
      actions={
        saved ? (
          <button
            type="button"
            className="tour-button"
            onClick={() => setSaved(false)}
          >
            {l("再试一次", "Try again")}
          </button>
        ) : undefined
      }
    >
      <div className="tour-window tour-data">
        <div className="tour-header">
          <History />
          {l("版本历史", "Versions")}
          <small>{l("模拟演示", "Demo")}</small>
        </div>
        <div className="tour-data-tabs">
          {l("更改", "Changes")}
          <b>{l("历史", "History")}</b>
          <span>
            <FileText />
            {file}
          </span>
        </div>
        <div className="tour-data-inset">
          <div className="tour-data-line">
            <ChevronDown />
            <strong>{l("整理访谈提纲", "Revise interview outline")}</strong>
            <small>{l("今天 14:32", "Today, 2:32 PM")}</small>
          </div>
          <div className="tour-data-line">
            <FileText />
            {file}
            <small>−2</small>
          </div>
          <div className="tour-data-diff">
            <div>
              {l("哪个时段最方便参加？", "What time works best for you?")}
            </div>
            <div>−　## {l("活动", "Activities")}</div>
            <div>
              −　
              {l(
                "你希望增加哪些活动？",
                "What activities would you like to add?"
              )}
            </div>
          </div>
          <div role="status" className="tour-data-line">
            {saved ? (
              <>
                <CircleCheck />
                {l(
                  "已模拟保存旧版副本，当前文件未变。",
                  "Demo copy saved. Your file is unchanged."
                )}
              </>
            ) : (
              <button
                type="button"
                className="tour-button primary"
                onClick={() => setSaved(true)}
              >
                {l("保存旧版副本", "Save before copy")}
              </button>
            )}
          </div>
        </div>
      </div>
    </Scene>
  )
}

function NearbyScene() {
  const l = useCopy()
  const [phase, setPhase] = useState(0)
  const titles = [
    l("把书单带到手机上", "Take your books with you"),
    l("确认是你的手机", "Recognize your phone?"),
    l("选择要共享的 Space", "Choose a Space to share"),
    l("在手机上开始同步", "Start the sync on your phone"),
    l("手机上也能打开书单了", "Your reading list is on your phone"),
  ]
  const descriptions = [
    l(
      "把电脑和手机连到同一局域网，无需登录。",
      "Connect both devices to the same local network. No sign-in needed."
    ),
    l(
      "手机发起配对后，在电脑上批准请求。",
      "When your phone asks to pair, approve the request on your computer."
    ),
    l(
      "只共享「入门示例」，其他文件夹保持私有。",
      "Share just the demo Space. Other folders stay private."
    ),
    l(
      "保持电脑运行，在手机上下载共享的 Space。",
      "Keep the computer running while you download the Space on your phone."
    ),
    l(
      "这是模拟同步，没有连接真实设备。",
      "This was a simulation. No real devices were connected."
    ),
  ]
  const status = [
    l("局域网连接", "Local network"),
    l("手机请求配对", "Phone wants to pair"),
    l("已配对", "Phone paired"),
    l("可在手机上同步", "Ready to sync"),
    l("同步完成", "Synced"),
  ]
  const phoneStatus = [
    l("等待电脑开启局域网连接…", "Waiting for local connections…"),
    l("已向电脑发送配对请求。", "Pairing request sent."),
    l("等待电脑共享 Space。", "Waiting for a shared Space."),
    l("入门示例 · 可以下载", "Demo Space is ready."),
    l("6 本书 · 已同步", "6 books synced"),
  ]
  return (
    <Scene
      title={titles[phase]}
      description={descriptions[phase]}
      actions={
        phase > 0 ? (
          <button
            type="button"
            className="tour-button"
            onClick={() => setPhase(phase - 1)}
          >
            {l("上一步", "Previous step")}
          </button>
        ) : undefined
      }
    >
      <div className="tour-data tour-data-devices">
        <div className="tour-window tour-data-desktop">
          <div className="tour-header">
            <Smartphone />
            {l("附近设备", "Nearby devices")}
            <small>{l("模拟演示", "Demo")}</small>
          </div>
          <p>
            {l(
              "只允许你信任的设备配对。配对后，你可以选择共享哪些 Space。",
              "Pair only with devices you trust. Once paired, choose which Spaces to share."
            )}
          </p>
          <div className="tour-data-line">
            <Wifi />
            {status[phase]}
            {phase < 2 ? (
              <button
                type="button"
                className="tour-button primary"
                onClick={() => setPhase(phase + 1)}
              >
                {phase === 0
                  ? l("启用", "Enable")
                  : l("仅允许配对", "Allow pairing only")}
              </button>
            ) : (
              <small>
                <Check />
              </small>
            )}
          </div>
          <div className="tour-data-line">
            <FolderOpen />
            {l("入门示例", "Demo Space")}
            {phase === 2 ? (
              <button
                type="button"
                className="tour-button primary"
                onClick={() => setPhase(3)}
              >
                {l("共享此 Space", "Share this Space")}
              </button>
            ) : (
              <small>
                {phase > 2 ? l("已共享", "Shared") : l("未共享", "Not shared")}
              </small>
            )}
          </div>
        </div>
        <div className="tour-data-phone">
          <strong>
            {phase === 4
              ? l("书单.eidos", "Books.eidos")
              : l("附近的电脑", "Nearby computers")}
          </strong>
          {phase === 4 ? (
            <div className="tour-data-covers">
              {[0, 1, 2, 3, 4, 5].map((i) => (
                <BookCover key={i} index={i} />
              ))}
            </div>
          ) : (
            <Monitor />
          )}
          <p>{phoneStatus[phase]}</p>
          {phase === 3 && (
            <button
              type="button"
              className="tour-button primary"
              onClick={() => setPhase(4)}
            >
              {l("下载并同步", "Download & sync")}
            </button>
          )}
          {phase === 4 && (
            <button
              type="button"
              className="tour-button"
              onClick={() => setPhase(0)}
            >
              {l("再试一次", "Try again")}
            </button>
          )}
        </div>
      </div>
    </Scene>
  )
}

function PublishScene() {
  const l = useCopy()
  const books = useBooks()
  const [phase, setPhase] = useState(0)
  const [bookIndex, setBookIndex] = useState<number | null>(null)
  const book = bookIndex === null ? null : books[bookIndex]
  const file = l("书单.eidos", "Books.eidos")
  return (
    <Scene
      title={
        [
          l("把你的书单发布成网站", "Turn your reading list into a website"),
          l("看看发布后的效果", "See what your readers will see"),
          l("同一份书单，换个地方分享", "One reading list, now on the web"),
        ][phase]
      }
      description={
        [
          l(
            "确认公开范围后再发布。发布 Eidos 文件需要 Publish Pro。",
            "Check visibility before publishing. Eidos files require Publish Pro."
          ),
          l(
            "打开预览，看看读者能看到什么。",
            "Open the preview to check the public gallery."
          ),
          l(
            "这是本地模拟预览，没有创建公开链接。",
            "This preview is local. No public link was created."
          ),
        ][phase]
      }
      actions={
        phase > 0 ? (
          <button
            type="button"
            className="tour-button"
            onClick={() => {
              setPhase(0)
              setBookIndex(null)
            }}
          >
            {l("重新体验", "Start over")}
          </button>
        ) : undefined
      }
    >
      <div className="tour-window tour-data">
        {phase === 2 ? (
          <>
            <div className="tour-header">
              <button
                type="button"
                className="tour-button"
                aria-label={l("返回", "Back")}
                onClick={() => (book ? setBookIndex(null) : setPhase(1))}
              >
                <ChevronLeft />
              </button>
              <Globe />
              books.example <small>{l("模拟预览", "Preview")}</small>
            </div>
            {book && bookIndex !== null ? (
              <div className="tour-data-detail">
                <BookCover index={bookIndex} />
                <div>
                  <h3>{book.title}</h3>
                  {book.topic} · {book.status}
                </div>
              </div>
            ) : (
              <div className="tour-data-site">
                <h3>{l("我的书单", "My reading list")}</h3>
                <div>
                  {books.map((entry, i) => (
                    <button
                      type="button"
                      key={entry.title}
                      onClick={() => setBookIndex(i)}
                    >
                      <BookCover index={i} />
                      <strong>{entry.title}</strong>
                      <small>
                        {entry.topic} · {entry.status}
                      </small>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </>
        ) : (
          <>
            <div className="tour-header">
              <Upload />
              {l("发布书单.eidos", "Publish Books.eidos")}
              <small>{l("Publish Pro · 模拟演示", "Publish Pro · Demo")}</small>
            </div>
            <div className="tour-data-publish">
              <div className="tour-data-line">
                <FileText />
                {file}
                <small>
                  {phase === 1
                    ? l("已模拟发布", "Published in demo")
                    : l("尚未发布", "Unpublished")}
                </small>
              </div>
              <div className="tour-data-line">
                {l("默认视图", "Default view")}
                <span>
                  <LayoutGrid />
                  {l("画廊", "Gallery")}
                </span>
              </div>
              <div className="tour-data-line">
                {l("访问范围", "Visibility")}
                <span>{l("公开", "Public")}</span>
              </div>
              <div className="tour-data-line">
                <small>
                  {l(
                    "仅演示，不会上传数据或创建网站。",
                    "Demo only. Nothing is uploaded."
                  )}
                </small>
                <button
                  type="button"
                  className="tour-button primary"
                  onClick={() => setPhase(phase + 1)}
                >
                  {phase === 0
                    ? l("模拟发布", "Simulate publish")
                    : l("查看网站", "View website")}
                </button>
              </div>
            </div>
          </>
        )}
      </div>
    </Scene>
  )
}
