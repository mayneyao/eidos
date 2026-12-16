import { useState, type ReactNode } from "react"
import {
  ArrowUp,
  Blocks,
  ChartBar,
  Check,
  ChevronDown,
  FileText,
  MessagesSquare,
  Network,
  Search,
  Table2,
} from "lucide-react"
import { Scene, useBooks, useCopy } from "./scene"
import "./extension-scenes.css"

type Copy = ReturnType<typeof useCopy>

function StepWindow({
  title,
  description,
  heading,
  children,
  actions,
  concept = false,
}: {
  title: string
  description: string
  heading: ReactNode
  children: ReactNode
  actions?: ReactNode
  concept?: boolean
}) {
  const l = useCopy()
  return (
    <Scene title={title} description={description} actions={actions}>
      <div className="tour-window ext-tour">
        <div className="tour-header">
          {heading}
          <small>
            {concept
              ? l("Pite · 概念演示", "Pite · Concept demo")
              : l("模拟演示", "Simulation")}
          </small>
        </div>
        {children}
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
    <div className="ext-composer">
      {children}
      <div className="ext-line">
        <span>{l("发送示例", "Send example")}</span>
        <button
          type="button"
          className="tour-button primary"
          aria-label={l("发送示例", "Send example")}
          onClick={send}
        >
          <ArrowUp />
        </button>
      </div>
    </div>
  )
}

function useTopics() {
  const books = useBooks()
  return Array.from(new Set(books.map((book) => book.topic)), (label) => ({
    label,
    items: books
      .filter((book) => book.topic === label)
      .map((book) => book.title),
  }))
}

function ReadingMap({ map }: { map: boolean }) {
  const topics = useTopics()
  const l = useCopy()
  const title = l("我的书单", "My books")
  if (!map)
    return (
      <div className="ext-source">
        <b># {title}</b>
        {topics.map(({ label, items }) => (
          <div key={label}>
            ## {label}
            <br />
            {items.join(l("、", ", "))}
          </div>
        ))}
      </div>
    )
  return (
    <div className="ext-map">
      <strong>{title}</strong>
      <svg viewBox="0 0 514 268" aria-hidden="true">
        {topics.map(({ label }, i) => (
          <path
            key={label}
            d={`M110 134 C155 134 145 ${60 + i * 76} 180 ${60 + i * 76} H475`}
          />
        ))}
      </svg>
      {topics.map(({ label, items }) => (
        <div key={label}>
          <b>{label}</b>
          <span>{items.join(l("、", ", "))}</span>
        </div>
      ))}
    </div>
  )
}

type OpenStage =
  | "start"
  | "market"
  | "installed"
  | "prompt"
  | "review"
  | "choose"
  | "end"
function FileScene() {
  const l = useCopy()
  const [stage, set] = useState<OpenStage>("start")
  const [agent, byAgent] = useState(false)
  const [source, showSource] = useState(false)
  const name = agent ? l("思维导图", "Mind map") : "Markmap"
  const file = l("书单.md", "Books.md")
  const again = (
    <button type="button" className="tour-button" onClick={() => set("start")}>
      {l("重新选择", "Start over")}
    </button>
  )
  const useAgent = (
    <button
      type="button"
      className="tour-button"
      onClick={() => {
        byAgent(true)
        set("prompt")
      }}
    >
      <MessagesSquare />
      {l("让 Pite 定制", "Ask Pite")}
    </button>
  )
  const market = (
    <button
      type="button"
      className="tour-button primary"
      onClick={() => {
        byAgent(false)
        set("market")
      }}
    >
      <Blocks />
      {l("去插件市场", "Explore Marketplace")}
    </button>
  )
  const heading = (
    <>
      <FileText />
      {file}
    </>
  )
  if (stage === "start")
    return (
      <StepWindow
        heading={heading}
        title={l(
          "想用思维导图查看 Markdown？",
          "Want a mind map of your notes?"
        )}
        description={l(
          "从市场安装 Markmap，或让 Pite 定制一个思维导图查看器。",
          "Install Markmap or ask Pite to build your own viewer."
        )}
        actions={
          <>
            {market}
            {useAgent}
          </>
        }
      >
        <ReadingMap map={false} />
      </StepWindow>
    )
  if (stage === "market" || stage === "installed") {
    const ready = stage === "installed"
    return (
      <StepWindow
        heading={
          <>
            <Blocks />
            {l("插件", "Plugins")}
          </>
        }
        title={
          ready
            ? l("在这个 Space 里启用 Markmap", "Enable Markmap in this Space")
            : l("在插件市场找到 Markmap", "Find Markmap in the Marketplace")
        }
        description={
          ready
            ? l(
                "插件安装到设备后，每个 Space 都能单独决定是否启用。",
                "Each Space can enable installed plugins independently."
              )
            : l(
                "这个插件能把 Markdown 的标题和列表画成思维导图。",
                "Turn Markdown headings and lists into a mind map."
              )
        }
        actions={again}
      >
        <div className="ext-bar">
          {l("已启用", "Enabled")}
          <span data-active={ready}>{l("已安装", "Installed")}</span>
          <span data-active={!ready}>{l("插件市场", "Marketplace")}</span>
          {!ready && useAgent}
        </div>
        <div className="ext-pad">
          {!ready && (
            <div className="ext-search">
              <Search /> Markmap
            </div>
          )}
          <div className="ext-line">
            <Network />
            <div>
              <b>Markmap</b>
              <small>
                {l("用思维导图阅读 Markdown", "Read Markdown as a mind map")}
              </small>
            </div>
            <button
              type="button"
              className="tour-button primary"
              onClick={() => set(ready ? "choose" : "installed")}
            >
              {ready
                ? l("在当前 Space 启用", "Enable in this Space")
                : l("安装…", "Install…")}
            </button>
          </div>
          <small>
            {l(
              "演示不会下载或安装真实插件。",
              "This demo won’t download or install anything."
            )}
          </small>
        </div>
      </StepWindow>
    )
  }
  if (stage === "prompt")
    return (
      <StepWindow
        heading={
          <>
            <MessagesSquare />
            {l("新会话", "New session")}
          </>
        }
        title={l(
          "描述你想要的打开方式",
          "Describe how you want to open the file"
        )}
        description={l(
          "告诉 Pite 想怎么查看 Markdown 文件。",
          "Ask Pite for a Markdown viewer that suits your workflow."
        )}
        actions={again}
      >
        <div className="ext-pad">
          <Composer send={() => set("review")}>
            <b>/pite:plugin</b>{" "}
            {l(
              "我想用 Markmap 的方式查看 Markdown 文件。请帮我做一个只读插件，按标题层级把内容展开成思维导图，保留原文。",
              "I want to view Markdown files like Markmap. Build a read-only plugin that maps the heading hierarchy without changing the file."
            )}
          </Composer>
          <small>
            {l(
              "真实创建需要启用 pite:plugin 技能并配置模型。",
              "Creating a plugin requires the pite:plugin skill and a model."
            )}
          </small>
        </div>
      </StepWindow>
    )
  if (stage === "review")
    return (
      <StepWindow
        heading={
          <>
            <Blocks />
            {l("查看安装详情", "Review installation")}
          </>
        }
        title={l("检查 Pite 为你做的插件", "Review your custom viewer")}
        description={l(
          "确认它只需读取打开的文件，再安装到当前 Space。",
          "Check the requested access before enabling the viewer."
        )}
        actions={again}
      >
        <div className="ext-pad">
          <div className="ext-line">
            <Network />
            <b>{name}</b>
            <small>{l("由 Pite 创建", "Created by Pite")}</small>
          </div>
          <div className="ext-line">
            {l("打开方式", "Open with")}
            <b>.md</b>
          </div>
          <div className="ext-line">
            {l("访问权限", "Access")}
            <b>{l("仅读取当前文件", "Read current file only")}</b>
          </div>
          <div className="ext-bottom">
            <button
              className="tour-button primary"
              type="button"
              onClick={() => set("choose")}
            >
              {l("安装并启用", "Install and enable")}
            </button>
          </div>
        </div>
      </StepWindow>
    )
  if (stage === "choose")
    return (
      <StepWindow
        heading={heading}
        title={l("「打开方式」里多了一个选项", "A new option under Open with")}
        description={l(
          `右键点击${file}，选择「打开方式 → ${name}」。`,
          `Right-click ${file} and choose Open with → ${name}.`
        )}
        actions={again}
      >
        <ReadingMap map={false} />
        <div className="ext-pop">
          <b>{l("打开方式", "Open with")}</b>
          <span>{l("源码", "Source")}</span>
          <span>{l("富文本", "Rich text")}</span>
          <button
            className="tour-button"
            type="button"
            onClick={() => {
              showSource(false)
              set("end")
            }}
          >
            <Network />
            {name}
          </button>
        </div>
      </StepWindow>
    )
  return (
    <StepWindow
      title={
        agent
          ? l("用 Pite 定制的思维导图查看书单", "Your custom viewer is ready")
          : l("同一份书单，换成思维导图", "The same list, now a mind map")
      }
      description={l(
        "点文件名旁的按钮，就能在思维导图和原文之间切换。",
        "Use the button beside the file name to switch views."
      )}
      heading={
        <>
          {heading}
          <button
            type="button"
            className="tour-button"
            onClick={() => showSource(!source)}
          >
            {source ? name : l("查看原文", "View source")}
            <ChevronDown />
          </button>
        </>
      }
      actions={agent ? market : useAgent}
    >
      <ReadingMap map={!source} />
    </StepWindow>
  )
}
function getFeedback(l: Copy, changed: boolean) {
  return [
    [l("提交后所有报名数据丢失", "Lost all registrations after submit"), 0],
    [
      l("导出名单缺少手机号", "Phone numbers missing in export"),
      changed ? 0 : 1,
    ],
    [l("希望支持自定义封面", "Support custom covers"), 2],
    [l("付款成功却无法报名", "Can’t register after paying"), 0],
    [l("搜索结果偶尔重复", "Duplicate search results"), 1],
    [l("增加深色模式", "Add dark mode"), 2],
  ] as const
}

function TableScene({ chart }: { chart: boolean }) {
  const l = useCopy()
  const [phase, set] = useState<"ask" | "draft" | "result">("ask")
  const [changed, change] = useState(false)
  const [alternate, toggle] = useState(false)
  const books = useBooks()
  const feedback = getFeedback(l, changed)
  const priorities = [l("紧急", "Urgent"), l("普通", "Normal"), l("低", "Low")]
  const field = changed ? "topic" : "status"
  const groups = Array.from(
    new Set(books.map((book) => book[field])),
    (label) => ({
      label,
      count: books.filter((book) => book[field] === label).length,
    })
  )
  const file = chart
    ? l("书单.eidos", "Books.eidos")
    : l("项目反馈.eidos", "Feedback.eidos")
  const ask = chart
    ? l(
        "帮我把书单做成条形图，看看读完了几本，还有几本在读。",
        "Make a bar chart showing how many books I’ve finished and how many I’m reading."
      )
    : l(
        "帮我做个可复用的动作，给反馈标优先级。丢数据或付完款报不了名算紧急，功能建议标低，其他标普通。",
        "Create an action. Data loss or failed sign-up after payment is urgent. Feature requests are low priority. Everything else is normal."
      )
  const follow = chart
    ? l("换成按主题统计。", "Group by topic instead.")
    : l("导出缺手机号也算紧急。", "Missing phone numbers are urgent too.")
  const heading = (
    <>
      <MessagesSquare />
      {l("侧聊", "Side chat")} · {file}
    </>
  )
  const labels = chart
    ? [l("书名", "Book"), l("主题", "Topic"), l("状态", "Status")]
    : [l("反馈", "Feedback"), l("优先级", "Priority")]
  function bars(compact: boolean) {
    return (
      <div className={compact ? "ext-bars ext-compact" : "ext-bars"}>
        {groups.map(({ label, count }) => (
          <div key={label}>
            <span>{label}</span>
            <i style={{ width: count * (compact ? 14 : 93) }} />
            {count}
          </div>
        ))}
      </div>
    )
  }
  if (phase === "ask")
    return (
      <StepWindow
        concept
        heading={heading}
        title={
          chart
            ? l("想看什么图，直接告诉 Pite", "Ask Pite for a chart")
            : l(
                "把你的判断标准告诉 Pite",
                "Tell Pite how you prioritize feedback"
              )
        }
        description={
          chart
            ? l(
                "打开书单，在侧聊里说说你想看的统计结果。",
                "Open your book list and describe what to measure in side chat."
              )
            : l(
                "说一次规则，让 Pite 把它整理成可重复执行的动作。",
                "Describe your rules once to draft a reusable action."
              )
        }
      >
        <div className="ext-pad">
          <div className="ext-line">
            <Table2 />
            {file}
            <small>
              {chart
                ? l("图书 · 6 本", "6 books")
                : l("需求 · 6 条反馈", "6 messages")}
            </small>
          </div>
          <Composer send={() => set("draft")}>{ask}</Composer>
        </div>
      </StepWindow>
    )
  if (phase === "draft") {
    const reply = chart
      ? changed
        ? l(
            "按主题统计好了，小说、设计和社会各有 2 本。",
            "Each of the three topics has two books."
          )
        : l(
            "6 本书里，3 本已读，2 本在读，1 本想读。",
            "Three finished, two in progress, one to read."
          )
      : changed
        ? l(
            "已调整规则，现在有 3 条紧急反馈。",
            "With the new rule, three messages are urgent."
          )
        : l(
            "按这套规则试算，2 条紧急，2 条普通，2 条低。",
            "This gives two urgent, two normal and two low priority items."
          )
    return (
      <StepWindow
        concept
        heading={heading}
        title={
          chart
            ? l("让 Pite 换个角度统计", "Try a different grouping")
            : l("先看规则，再决定要不要保存", "Review the rules before saving")
        }
        description={
          chart
            ? l(
                "试着追问一句，或直接把图表添加到书单。",
                "Ask a follow-up or add this chart to your book list."
              )
            : l(
                "可以继续补充例外。保存动作后，再选择要处理的记录。",
                "Add exceptions, then save the action and choose records."
              )
        }
      >
        <div className="ext-pad">
          <div className="ext-bubble">{changed ? follow : ask}</div>
          <div className="ext-model">
            {chart ? (
              <>
                <ChartBar />
                Chart · {l("视图草稿", "View draft")}
              </>
            ) : (
              <>
                <Blocks />
                Smart Actions · {l("动作草稿", "Action draft")}
              </>
            )}
          </div>
          <div aria-live="polite">{reply}</div>
          {chart ? (
            bars(true)
          ) : (
            <div className="ext-example">
              {feedback[1][0]} →{" "}
              <span className="ext-pill" data-priority={feedback[1][1]}>
                {priorities[feedback[1][1]]}
              </span>
            </div>
          )}
          <div className="ext-bottom">
            <button
              type="button"
              className="tour-button"
              onClick={() => change(!changed)}
            >
              <MessagesSquare />
              {changed ? l("回到初稿", "Original draft") : follow}
            </button>
            <button
              type="button"
              className="tour-button primary"
              onClick={() => {
                toggle(false)
                set("result")
              }}
            >
              {chart
                ? l("添加到书单", "Add to list")
                : l("保存动作", "Save action")}
            </button>
          </div>
        </div>
      </StepWindow>
    )
  }
  const title = chart
    ? changed
      ? l("三个主题，各有两本书", "Two books in each topic")
      : l("六本书，读完了三本", "Three down, three to go")
    : alternate
      ? l("优先级已写回项目反馈表", "Priorities are in the table")
      : l("右键菜单里多了「标优先级」", "Prioritize is in the context menu")
  const description = chart
    ? l(
        "Pite 按你的要求配置了 Chart 视图。切回 Grid，仍然是原来的六条记录。",
        "Pite configured a Chart view. Switch to Grid to see the original rows."
      )
    : alternate
      ? l(
          "Smart Actions 已处理六条反馈。下次可以直接复用这个动作。",
          "Smart Actions processed six messages. Reuse this action next time."
        )
      : l(
          "点击「标优先级」，用 Smart Actions 执行 Pite 整理的规则。",
          "Choose Prioritize to run the rules with Smart Actions."
        )
  return (
    <StepWindow
      concept
      title={title}
      description={description}
      heading={
        <>
          <Table2 />
          {file}
        </>
      }
      actions={
        <button
          type="button"
          className="tour-button"
          onClick={() => set("draft")}
        >
          {chart
            ? l("让 Pite 改图表", "Adjust chart with Pite")
            : l("让 Pite 改规则", "Adjust rules with Pite")}
        </button>
      }
    >
      <div className="ext-bar">
        {chart ? (
          <>
            <button
              type="button"
              data-active={alternate}
              onClick={() => toggle(true)}
            >
              <Table2 />
              Grid
            </button>
            <button
              type="button"
              data-active={!alternate}
              onClick={() => toggle(false)}
            >
              <ChartBar />
              Chart
            </button>
          </>
        ) : (
          <>
            <b>Grid</b>
            {alternate ? (
              <button
                type="button"
                className="tour-button"
                onClick={() => toggle(false)}
              >
                <Check />
                {l("已完成 6 条 · 撤销", "6 updated · Undo")}
              </button>
            ) : (
              <small>{l("已选择 6 条记录", "6 selected")}</small>
            )}
          </>
        )}
      </div>
      {chart && !alternate ? (
        <div className="ext-pad">
          <b>
            {changed
              ? l("各主题图书数量", "Books by topic")
              : l("我的阅读进度", "My reading progress")}
          </b>
          {bars(false)}
        </div>
      ) : (
        <table className="ext-grid">
          <thead>
            <tr>
              <th>#</th>
              {labels.map((v) => (
                <th key={v}>{v}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {chart
              ? books.map((book, i) => (
                  <tr key={book.title}>
                    <td>{i + 1}</td>
                    <td>{book.title}</td>
                    <td>{book.topic}</td>
                    <td>{book.status}</td>
                  </tr>
                ))
              : feedback.map(([msg, p], i) => (
                  <tr key={msg}>
                    <td>{i + 1}</td>
                    <td>{msg}</td>
                    <td>
                      {alternate && (
                        <span className="ext-pill" data-priority={p}>
                          {priorities[p]}
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
          </tbody>
        </table>
      )}
      {!chart && !alternate && (
        <div className="ext-pop">
          <small>Smart Actions</small>
          <button
            type="button"
            className="tour-button"
            onClick={() => toggle(true)}
          >
            <Blocks />
            {l("标优先级", "Prioritize")}
          </button>
        </div>
      )}
    </StepWindow>
  )
}
export function ExtensionScenes({ step }: { step: number }) {
  return step === 7 ? (
    <FileScene />
  ) : (
    <TableScene key={step} chart={step === 8} />
  )
}
