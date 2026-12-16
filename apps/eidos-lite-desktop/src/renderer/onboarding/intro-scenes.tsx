import { useEffect, useState, type ReactNode } from "react"
import {
  ArrowRight,
  ArrowUp,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CircleCheck,
  Columns3,
  Ellipsis,
  FileText,
  FolderTree,
  Grid2X2,
  Image,
  ListFilter,
  MessagesSquare,
  PanelLeft,
  PanelRight,
  Plus,
  Search,
  Table2,
  X,
} from "lucide-react"
import logo from "../../../assets/logo.svg"
import { BookCover, Scene, useBooks, useCopy } from "./scene"
import "./intro-scenes.css"

function FileLogo() {
  return <img src={logo} alt="" width="16" height="16" />
}

function useNames() {
  const l = useCopy()
  return {
    note: l("书单.md", "Books.md"),
    file: l("书单.eidos", "Books.eidos"),
  }
}

function BookNote() {
  const books = useBooks()
  const l = useCopy()
  const topics = [...new Set(books.map(({ topic }) => topic))]
  return (
    <div className="intro-note">
      <h2>{l("我的书单", "My reading list")}</h2>
      {topics.map((topic) => (
        <div key={topic}>
          <strong>{topic}</strong>
          <p>
            {books
              .filter((b) => b.topic === topic)
              .map((b) => b.title)
              .join(l("、", ", "))}
          </p>
        </div>
      ))}
    </div>
  )
}

function Explorer({ onNext }: { onNext: () => void }) {
  const l = useCopy()
  const books = useBooks()
  const { note, file } = useNames()
  const [selected, setSelected] = useState(0)
  const items = [
    { name: note, icon: <FileText />, preview: <BookNote /> },
    {
      name: file,
      icon: <FileLogo />,
      preview: books.map((book) => (
        <button className="intro-file" key={book.title} onClick={onNext}>
          <FileText />
          {book.title}
          <span className="intro-end">{book.status}</span>
        </button>
      )),
    },
    {
      name: l("小王子.jpg", "The Little Prince.jpg"),
      icon: <Image />,
      preview: (
        <div className="intro-image">
          <BookCover index={0} />
        </div>
      ),
    },
    {
      name: l("活动计划.pdf", "Agenda.pdf"),
      icon: <FileText />,
      preview: (
        <div className="intro-paper">
          <h2>{l("读书会 · 活动计划", "Book club agenda")}</h2>
          <p>
            {l(
              "本期共读《沙丘》。请带来一段喜欢的原文，以及一个想和大家讨论的问题。",
              "We’re reading Dune. Bring a favorite passage and a question to discuss."
            )}
          </p>
          <div>14:00　{l("签到与自我介绍", "Introductions")}</div>
          <div>14:20　{l("自由分享", "Readings")}</div>
          <div>15:00　{l("小组讨论", "Discussion")}</div>
          <div>15:40　{l("下一期选书", "Choose the next book")}</div>
        </div>
      ),
    },
    {
      name: l("访谈.md", "Interview.md"),
      icon: <FileText />,
      preview: (
        <div className="intro-note">
          <h2>{l("读书会访谈", "Member interview")}</h2>
          <strong>{l("选书", "Books")}</strong>
          <p>
            {l("你最想和大家一起读哪本书？", "What should we read together?")}
          </p>
          <strong>{l("时间", "Schedule")}</strong>
          <p>{l("哪个时段最方便参加？", "What time works best?")}</p>
          <strong>{l("活动", "Activities")}</strong>
          <p>{l("你希望增加哪些活动？", "Any ideas for activities?")}</p>
        </div>
      ),
    },
    {
      name: l("项目反馈.eidos", "Feedback.eidos"),
      icon: <FileLogo />,
      preview: (
        <div className="intro-feedback">
          {[
            l("提交后所有报名数据丢失", "Registrations lost on submit"),
            l("导出名单缺少手机号", "Phone numbers missing in export"),
            l("希望支持自定义封面", "Support custom covers"),
            l("付款成功却无法报名", "Cannot register after payment"),
            l("搜索结果偶尔重复", "Duplicate search results"),
            l("增加深色模式", "Add dark mode"),
          ].map((t) => (
            <div key={t}>{t}</div>
          ))}
        </div>
      ),
    },
  ]
  const item = items[selected]
  return (
    <Scene
      title={l("一切皆文件，都归你所有", "Your files belong to you")}
      description={l(
        "电脑上的文件夹就是一个 Space。点开文件，看看里面有什么。",
        "A Space is a folder on your computer. Select a file to look inside."
      )}
      actions={
        <button className="tour-button primary" onClick={onNext}>
          {l("打开", "Open ")}
          {file}
          <ArrowRight />
        </button>
      }
    >
      <div className="tour-window intro-pane">
        <div className="intro-side">
          <div className="intro-line">
            <PanelLeft />
            <MessagesSquare className="intro-end" />
            <FolderTree />
            <Table2 />
          </div>
          <div className="intro-line">
            <b>{l("入门示例", "Sample Space")}</b>
            <ChevronDown />
            <Search className="intro-end" />
          </div>
          {items.map(({ name, icon }, i) => (
            <button
              key={name}
              className="intro-file"
              aria-pressed={selected === i}
              onClick={() => setSelected(i)}
            >
              {icon}
              {name}
            </button>
          ))}
        </div>
        <div className="intro-main">
          <div className="tour-header">
            {item.name}
            <Ellipsis className="intro-end" />
            <PanelRight />
          </div>
          {item.preview}
        </div>
      </div>
    </Scene>
  )
}

function BookGrid({
  mode = "library",
}: {
  mode?: "library" | "empty" | "imported" | "updated"
}) {
  const books = useBooks()
  const l = useCopy()
  return (
    <table className="intro-grid">
      <thead>
        <tr>
          <th />
          <th>{l("书名", "Title")}</th>
          <th>{l("主题", "Topic")}</th>
          <th>{l("状态", "Status")}</th>
        </tr>
      </thead>
      <tbody>
        {mode === "empty" ? (
          <tr>
            <td colSpan={4}>{l("还没有记录", "No records yet")}</td>
          </tr>
        ) : (
          books.map(({ title, topic, status }, i) => {
            const changed = i === 1 && mode === "updated"
            return (
              <tr key={title} className={changed ? "intro-updated" : undefined}>
                <td>{i + 1}</td>
                <td title={title}>{title}</td>
                <td>{topic}</td>
                <td>
                  {(mode === "library" || changed) && (
                    <span
                      className="intro-tag"
                      data-tone={
                        i === 3
                          ? "amber"
                          : i === 1 || i === 5
                            ? "blue"
                            : "green"
                      }
                    >
                      {status}
                    </span>
                  )}
                </td>
              </tr>
            )
          })
        )}
      </tbody>
    </table>
  )
}

function Library() {
  const l = useCopy()
  const { file } = useNames()
  const books = useBooks()
  const [gallery, setGallery] = useState(false)
  const [selected, setSelected] = useState<number | null>(null)
  const changeView = (value: boolean) => {
    setGallery(value)
    setSelected(null)
  }
  const toggle = () => changeView(selected !== null || !gallery)
  const toggleLabel =
    selected !== null
      ? l("返回画廊", "Back to Gallery")
      : gallery
        ? l("切换到表格", "Switch to Grid")
        : l("切换到画廊", "Switch to Gallery")
  return (
    <Scene
      title={l(
        "一个 .eidos 文件，就是一个数据库",
        "A database in one .eidos file"
      )}
      description={l(
        "表格和画廊展示同一份书单。切换视图，不用复制数据。",
        "The grid and gallery show the same books. Switch views without copying data."
      )}
      actions={
        <button className="tour-button primary" onClick={toggle}>
          {toggleLabel}
        </button>
      }
    >
      <div className="tour-window intro-library">
        <div className="tour-header">
          <FileLogo />
          {file}
          <ChevronRight />
          {l("图书", "Books")}
          <Ellipsis className="intro-end" />
          <PanelRight />
        </div>
        <div className="intro-line">
          <button aria-pressed={!gallery} onClick={() => changeView(false)}>
            <Table2 />
            Grid
          </button>
          <button aria-pressed={gallery} onClick={() => changeView(true)}>
            <Grid2X2 />
            {l("画廊", "Gallery")}
          </button>
          <Plus />
          <Search className="intro-end" />
          <ListFilter />
          <Columns3 />
        </div>
        {selected !== null ? (
          <div className="intro-detail">
            <div>
              <BookCover index={selected} />
            </div>
            <div>
              <h3>{books[selected].title}</h3>
              <p>
                {books[selected].topic} · {books[selected].status}
              </p>
              <button className="tour-button" onClick={toggle}>
                {toggleLabel}
              </button>
            </div>
          </div>
        ) : gallery ? (
          <div className="intro-shelf">
            {books.map((book, i) => (
              <button key={book.title} onClick={() => setSelected(i)}>
                <BookCover index={i} />
                <strong>{book.title}</strong>
                <small>
                  {book.topic} · {book.status}
                </small>
              </button>
            ))}
          </div>
        ) : (
          <BookGrid />
        )}
      </div>
    </Scene>
  )
}
function Composer({
  children,
  send,
}: {
  children: ReactNode
  send: () => void
}) {
  const l = useCopy()
  return (
    <div className="intro-composer">
      {children}
      <div className="intro-controls">
        <Plus />
        <button
          className="intro-send intro-end"
          aria-label={l("发送示例", "Send example")}
          onClick={send}
        >
          <ArrowUp />
        </button>
      </div>
    </div>
  )
}

function Agent() {
  const l = useCopy()
  const { note, file } = useNames()
  const [page, setPage] = useState<"chat" | "source" | "target">("chat")
  const [sent, setSent] = useState(false)
  const [side, setSide] = useState(false)
  const [updated, setUpdated] = useState(false)
  const table = page === "target" && sent
  const key = navigator.platform.startsWith("Mac") ? "⌘ J" : "Ctrl + J"
  useEffect(() => {
    if (!table) return
    const handle = (event: KeyboardEvent) => {
      if (
        !(event.metaKey || event.ctrlKey) ||
        event.altKey ||
        event.shiftKey ||
        event.key.toLowerCase() !== "j" ||
        event.isComposing
      )
        return
      event.preventDefault()
      event.stopImmediatePropagation()
      if (!event.repeat) setSide((shown) => !shown)
    }
    window.addEventListener("keydown", handle, true)
    return () => window.removeEventListener("keydown", handle, true)
  }, [table])
  const back = (
    <button className="intro-link intro-end" onClick={() => setPage("chat")}>
      <ChevronLeft />
      {l("返回对话", "Back to chat")}
    </button>
  )
  const toggle = () => setSide((shown) => !shown)
  const send = () => setSent(true)
  if (page === "source" || (page === "target" && !sent)) {
    const source = page === "source"
    return (
      <Scene
        title={
          source
            ? l("这是要整理的笔记", "The original note")
            : l("这是要写入的表格", "The destination table")
        }
        description={
          sent
            ? l(
                "Pite 按照 Markdown 里的小标题，给每本书填上主题。",
                "Pite used the Markdown headings as topics."
              )
            : l(
                "返回对话，刚才的消息还在输入框里。",
                "Go back to chat to continue with your draft."
              )
        }
      >
        <div className="tour-window intro-library">
          <div className="tour-header">
            {source ? <FileText /> : <FileLogo />}
            {source ? note : file}
            {back}
          </div>
          {source ? <BookNote /> : <BookGrid mode="empty" />}
        </div>
      </Scene>
    )
  }
  if (table) {
    const msg = l("把《沙丘》标为在读。", "Mark Dune as Reading.")
    return (
      <Scene
        title={
          updated
            ? l("《沙丘》已标为在读", "Dune is now marked as Reading")
            : side
              ? l("“把《沙丘》标为在读”", "“Mark Dune as Reading”")
              : l("只想改眼前这张表？", "Just updating this table?")
        }
        description={
          updated
            ? l(
                "侧聊只改了当前表格里《沙丘》的阅读状态。",
                "Side chat updated just the status of Dune in this table."
              )
            : side
              ? l(
                  "侧聊已关联当前文件。点发送，看看左边的变化。",
                  "Side chat knows the current file. Send the request to update the table."
                )
              : l(
                  `按 ${key} 打开侧聊，直接说要改哪里。`,
                  `Press ${key} to open side chat and describe the change.`
                )
        }
        actions={
          <button className="tour-button" data-tour-side-chat onClick={toggle}>
            {side
              ? l("收起侧聊", "Close side chat")
              : l("打开侧聊", "Open side chat")}
            　{key}
          </button>
        }
      >
        <div className="tour-window intro-pane" data-side={side}>
          <div className="intro-main">
            <div className="tour-header">
              <FileLogo />
              {file}
              {!side && back}
              <button className="intro-link intro-end" onClick={toggle}>
                <MessagesSquare />
                {key}
              </button>
            </div>
            <div className="intro-line">
              <Table2 />
              Grid
              <Plus />
              <Search className="intro-end" />
            </div>
            <BookGrid mode={updated ? "updated" : "imported"} />
          </div>
          {side && (
            <div className="intro-chat-side">
              <div className="tour-header">
                <MessagesSquare />
                {l("侧聊", "Side chat")}
                <button
                  aria-label={l("关闭", "Close")}
                  className="intro-link intro-end"
                  onClick={toggle}
                >
                  <X />
                </button>
              </div>
              {updated ? (
                <>
                  <div className="intro-bubble">{msg}</div>
                  <div className="intro-result">
                    <CircleCheck />
                    {l("已更新 ", "Updated ")}
                    {file}
                  </div>
                  <p>
                    {l(
                      "《沙丘》的阅读状态已改为「在读」。",
                      "Dune is marked as Reading."
                    )}
                  </p>
                  <button
                    className="intro-link"
                    onClick={() => setUpdated(false)}
                  >
                    {l("再试一次", "Try again")}
                  </button>
                </>
              ) : (
                <>
                  <div className="intro-result">
                    <FileLogo />
                    {file}
                  </div>
                  <Composer send={() => setUpdated(true)}>{msg}</Composer>
                </>
              )}
            </div>
          )}
        </div>
      </Scene>
    )
  }
  const ask = (
    <>
      {l("把 ", "Organize ")}
      <button className="intro-ref" onClick={() => setPage("source")}>
        @{note}
      </button>
      {l(" 里的书整理到 ", " into ")}
      <button className="intro-ref" onClick={() => setPage("target")}>
        @{file}
      </button>
      {l(
        "，按小标题填写主题，再加一列阅读状态。",
        ". Use headings as topics and add a reading status column."
      )}
    </>
  )
  return (
    <Scene
      title={
        sent
          ? l("从一份笔记，到六条记录", "One note, six records")
          : l(
              "这份表格，如何从笔记整理出来？",
              "Turn a Markdown note into a table"
            )
      }
      description={
        sent
          ? l(
              "打开书单.eidos 看看结果，也可以点开书单.md 对照原文。",
              "Open Books.eidos to see the result or Books.md to check the source."
            )
          : l(
              "在对话里用 @ 引用文件。点文件名查看内容，点发送让 Pite 整理。",
              "Select an @ reference to preview a file. Send the request to organize the books."
            )
      }
    >
      <div className="tour-window intro-chat">
        <div className="tour-header">
          <MessagesSquare />
          {sent
            ? l("整理书单", "Organize my books")
            : l("新会话", "New session")}
          <small className="intro-end">{l("模拟演示", "Demo")}</small>
          <PanelRight />
        </div>
        {sent ? (
          <div className="intro-reply">
            <div className="intro-bubble">{ask}</div>
            <button className="intro-link" onClick={() => setPage("source")}>
              <FileText />
              {l("已读取 ", "Read ")}
              {note}
              <ChevronRight />
            </button>
            <p>
              {l(
                "已整理 6 本书，保留了原来的 3 个主题。阅读状态留空，方便你按实际进度填写。",
                "I organized six books under the three original topics and left the status column blank for you."
              )}
            </p>
            <button
              className="intro-link intro-open"
              onClick={() => setPage("target")}
            >
              <FileLogo />
              {file}
              <span className="intro-end">{l("打开表格", "Open table")}</span>
              <ArrowRight />
            </button>
          </div>
        ) : (
          <>
            <div className="intro-welcome">
              <MessagesSquare />
              <h2>
                {l("今天想做点什么？", "What would you like to work on?")}
              </h2>
              {l(
                "向 Pite 提问，它会在 Space 里找到相关文件。",
                "Ask about your Space. Pite can find relevant files automatically."
              )}
            </div>
            <Composer send={send}>{ask}</Composer>
          </>
        )}
      </div>
    </Scene>
  )
}

export function IntroScenes({
  step,
  onNext,
}: {
  step: number
  onNext: () => void
}) {
  if (step === 1) return <Explorer onNext={onNext} />
  if (step === 2) return <Library />
  return <Agent />
}
