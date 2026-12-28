import { canonicalPrompt } from "../../shared/agent/agent-skills"
import { ProviderIcon } from "./provider-icon"
import { ShortcutButton } from "../shortcut-hints"
import {
  ReferencedText,
  ForwardedMessage,
  ReviewSkill,
} from "./conversation/message-content"
import { SessionImage, ImagePreview, imageUrl } from "./sessions/session-image"
import { navigateMenu } from "../menu-navigation"
import { registerDraftTarget } from "./draft-target"
import { Annotations, isAnnotation, readDraft } from "./composer/annotations"
import { AgentComposer, type ComposerHandle } from "./composer/agent-composer"
import { joinTranscriptParts, useVoiceInput } from "./composer/use-voice-input"
import {
  AgentModelPicker,
  lastModelKey,
  modelLabel,
} from "./composer/agent-model-picker"
import { TurnCard } from "./changes/agent-turn-card"
import { ToolWriting } from "./conversation/tool-writing"
import {
  SentMessageEditor,
  type SentEdit,
} from "./conversation/sent-message-editor"
import { findSpaceEntry } from "../space-entry-resolution"
import { useExplorerThumbnail } from "../use-explorer-thumbnail"
import { PluginCard } from "./conversation/agent-plugin-card"
import { turnReceipts } from "./changes/agent-turn-changes"
import { ChangeRow } from "./changes/agent-change-set"
import { AgentWork, conversationRows, Elapsed } from "./conversation/agent-work"
import { useVirtualizer } from "@tanstack/react-virtual"
import { TurnNavigation } from "./conversation/agent-turn-navigation"
import { AgentQueue, type QueueItem } from "./composer/agent-queue"
import { rendererPlatform } from "../renderer-platform"
import { useAgentSkills } from "./settings/use-agent-skills"
import {
  eidosLiteShortcutLabel,
  eidosLiteShortcutAriaKeyShortcuts,
} from "../../shared/keyboard-shortcuts"
import type { SpacePathSearchHit, SpaceTreeEntry } from "../../shared/contracts"
import {
  ReferenceList,
  ReplySelection,
  validPath,
  withReferences,
  type Reference,
  type SpaceReference,
} from "./agent-references"
import {
  hasSpacePathDragData,
  spacePathDragPaths,
  EIDOS_LITE_SPACE_ID_DRAG_TYPE,
} from "../space-path-drag"
import type { PiThinking } from "../../shared/agent/pi"
import {
  sessionLink,
  sessionTitle,
  mentionsChannel,
  type PiChatMatch,
} from "../../shared/agent/pi"
import {
  Eye,
  Box,
  Info,
  FilePenLine,
  ShieldAlert,
  RotateCcw,
  ChevronRight,
} from "lucide-react"
import { createPortal } from "react-dom"
import { SessionList } from "./sessions/agent-sessions"
import type { AgentLocation } from "../navigation-history"
import { AgentInspector, changes } from "./sessions/agent-inspector"
import { Maximize2, PanelRight } from "lucide-react"
import { SessionActivityMenu } from "./sessions/session-activity-menu"
import {
  useMemo,
  useEffect,
  useLayoutEffect,
  useCallback,
  useRef,
  useState,
} from "react"
import {
  ArrowUp,
  ListEnd,
  Check,
  ChevronDown,
  Copy,
  Pencil,
  FileText,
  ImageIcon,
  Table2,
  File,
  History,
  MessageSquareText,
  Folder,
  Mic,
  Paperclip,
  Plus,
  Square,
  X,
} from "lucide-react"
import type {
  PiAttachment,
  PiCommand,
  PiMessage,
  PiUsage,
  ToolProgress,
} from "../../shared/agent/pi"
import { AgentUsage } from "./agent-usage"
import {
  agentImageLimit,
  isAgentImage,
  type PiImage,
  chatImageTypes,
  maxChatImages,
  validChatImages,
} from "../../shared/agent/pi"
import { useEidosLiteI18n } from "../i18n"
import {
  AgentReply,
  ReplyStream,
  StreamingReply,
} from "./conversation/agent-stream"
import type { Snapshot, PanelProps, SessionProps } from "./panel-types"
import { captureAttachment, fileAttachment, readChatImage } from "./attachments"

const effortNames: Record<PiThinking, string> = {
  off: "Off",
  minimal: "Minimal",
  low: "Low",
  medium: "Medium",
  high: "High",
  xhigh: "Extra high",
  max: "Maximum",
}
const accessIcons = { read: Eye, write: FilePenLine, full: ShieldAlert }

function ModelChange({ from, to }: { from: string; to: string }) {
  const { t } = useEidosLiteI18n()
  const sameName = modelLabel(from) === modelLabel(to)
  const detail = from + " → " + to
  return (
    <div className="pi-model-change">
      <Box size={14} aria-hidden="true" />
      <span>
        {t("Model changed from {from} to {to}.", {
          from: sameName ? from : modelLabel(from),
          to: sameName ? to : modelLabel(to),
        })}
      </span>
      <span title={detail} aria-label={detail} role="img">
        <Info size={12} aria-hidden="true" />
      </span>
    </div>
  )
}

function ReferenceThumbnail({
  entry,
  spaceId,
}: {
  entry: SpaceTreeEntry
  spaceId: string
}) {
  const url = useExplorerThumbnail(spaceId, entry, true)
  return url ? <img src={url} alt={entry.name} /> : entry.name
}

export function SessionPanel({
  revealSide,
  onViewTurn,
  onOpenPluginPage,
  onOpenPluginInSidebar,
  sideChat,
  onNavigate,
  onReviewSkill,
  route,
  selected,
  slot,
  list,
  report,
  openers,
  drafts,
  positions,
  onHistory,
  onArchiveResult,
  clearing,
  spaceId,
  visible,
  source,
  readOnly = false,
  dirtyPaths = [],
  entries,
  tables = [],
  incoming,
  skillDraft,
  onConsumed,
  openReference,
  onClose,
  sessionHost,
  newSessionButton,
  navigation,
  onExpand,
  workspace,
}: SessionProps & { onReviewSkill?: (source: string) => void }) {
  const { t } = useEidosLiteI18n()
  const [state, setState] = useState<Snapshot>()
  const { organization } = list
  const { channel } = slot
  const openFile =
    openReference ??
    (workspace
      ? (ref: SpaceReference) =>
          workspace.open({
            kind: "file",
            resource: ref.path,
            title: ref.path.split("/").at(-1),
            target: ref.tableId
              ? { tableId: ref.tableId, rowId: null }
              : undefined,
          })
      : undefined)
  const post = (cmd: PiCommand) =>
    window.eidosLite.piCommand(spaceId, {
      ...cmd,
      ...(cmd.type === "send"
        ? { sessionId: currentId.current ?? undefined }
        : {}),
      ...(channel ? { channel } : {}),
    })
  const [messages, setMessages] = useState<PiMessage[]>([])
  const streaming = useRef<ReplyStream>()
  const [stream, setStream] = useState<ReplyStream>()
  const [model, setModel] = useState("")
  const [usage, setUsage] = useState<PiUsage>()
  const capability = state?.capabilities?.[model]
  const imageInput = capability?.image
  const levels = capability?.levels ?? []
  const [preferences, setPreferences] = useState<Record<string, PiThinking>>({})
  const effortKey = "eidos.pi.thinking." + model
  const saved = preferences[model] ?? localStorage.getItem(effortKey)
  const defaultLevel = levels.includes("medium") ? "medium" : levels[0]
  const thinking = levels.find((level) => level === saved) ?? defaultLevel
  const levelIndex = thinking ? levels.indexOf(thinking) : 0
  function chooseLevel(level: PiThinking) {
    localStorage.setItem(effortKey, level)
    setPreferences((prev) => ({ ...prev, [model]: level }))
  }
  const [toolProgress, setToolProgress] = useState<ToolProgress>()
  const [started, setStarted] = useState<number>()
  const [newRefs, setNewRefs] = useState<Reference[]>(() =>
    slot.parentLink ? [slot.parentLink] : []
  )
  const [newText, setNewText] = useState(
    slot.initialSkill ? "/" + slot.initialSkill + " " : ""
  )

  const currentId = useRef<string | null>(null)
  const disconnected = useRef(false)
  const [queue, setQueue] = useState<QueueItem[]>([])
  const [sortingQueue, setSortingQueue] = useState(false)
  const queued = queue.filter((item) => item.session === (state?.id ?? null))
  const steeringImages = useRef<PiImage[] | undefined>(undefined)
  const [preview, setPreview] = useState<string>()
  useEffect(() => setPreview(undefined), [state?.id, visible])
  const imageHost = {
    spaceId,
    channel,
    sessionId: state?.id,
    preview: setPreview,
  }
  const [steering, setSteering] = useState<string>()
  const [editing, setEditing] = useState<string>()
  // Keep the unsent draft intact while the composer edits a queued item.
  const [editText, setEditText] = useState("")
  const [editRefs, setEditRefs] = useState<Reference[]>([])
  const draft = editing ? editText : newText
  const setDraft = editing ? setEditText : setNewText
  const voiceBaseDraftRef = useRef("")
  const voice = useVoiceInput({
    getContextPhrases: () => {
      const phrases: string[] = []
      for (const ref of editing ? editRefs : newRefs) {
        if (typeof ref !== "string" && "path" in ref && ref.path) {
          phrases.push(ref.path)
        }
      }
      return phrases
    },
    onLiveText: (spoken) => {
      setDraft(joinTranscriptParts(voiceBaseDraftRef.current, spoken))
    },
    onCommitText: (text) => {
      setDraft(joinTranscriptParts(voiceBaseDraftRef.current, text))
      queueMicrotask(() => {
        input.current?.focus()
        input.current?.moveCaret()
      })
    },
    onCancelText: () => {
      setDraft(voiceBaseDraftRef.current)
    },
  })
  const voiceBusy = voice.status !== "idle"
  const editedItem = queued.find((item) => item.id === editing)
  const drain = useRef(false)
  const drop = (id: string) =>
    setQueue((items) => items.filter((item) => item.id !== id))
  const full = !!sessionHost
  const image =
    !full && source?.kind === "metadata" && isAgentImage(source.name)
  const hasSkillContext = (editing ? editRefs : newRefs).some(
    (r) => typeof r !== "string" && "skillContext" in r && r.skillContext
  )
  const current =
    full || hasSkillContext || draft.trimStart().startsWith("/plugin:")
      ? null
      : image && source.size <= agentImageLimit && imageInput
        ? { ...source, kind: "image" as const }
        : source
  const currentPath =
    current?.kind === "table" ? current.file.relativePath : current?.name
  const tableName =
    current?.kind === "table"
      ? current.file.snapshot.tables.find(
          (item) => item.table.id === current.file.tableId
        )?.table.name
      : undefined
  const contextHint =
    current?.kind === "image"
      ? t("Image included")
      : current?.kind === "metadata" && image
        ? current.size > agentImageLimit
          ? t("Over 5 MiB · metadata only")
          : t("Text model · metadata only")
        : current?.kind === "metadata"
          ? t("File name and size only")
          : current?.kind === "table"
            ? t("Up to 20 rows, including hidden fields")
            : t("First 24,000 characters, including unsaved edits")
  const [busy, setBusy] = useState<
    "loading" | "running" | "reading" | "stopping" | null
  >("loading")
  const [problem, setProblem] = useState("")
  const [extensionNotice, setExtensionNotice] = useState<string>()
  useEffect(() => {
    if (!extensionNotice) return
    const timer = setTimeout(() => setExtensionNotice(undefined), 4000)
    return () => clearTimeout(timer)
  }, [extensionNotice])
  const refs = editing ? editRefs : newRefs
  const setRefs = editing ? setEditRefs : setNewRefs
  const inlineRefs = useMemo(() => refs.filter((r) => !isAnnotation(r)), [refs])
  const notes = refs.filter(isAnnotation)
  const [newImages, setNewImages] = useState<PiImage[]>([])
  const [editImages, setEditImages] = useState<PiImage[]>([])
  const images = editing ? editImages : newImages
  const setImages = editing ? setEditImages : setNewImages
  const picker = useRef<HTMLInputElement>(null)
  const hasContent =
    !!draft.trim() || images.length > 0 || notes.some((n) => n.comment?.trim())
  const imageWarning = t("Choose a model that supports images.")
  const destination = useRef(0)
  useLayoutEffect(() => {
    destination.current++
  }, [state?.id, editing])
  async function addImages(files: File[]) {
    if (capturing || !files.length) return
    const target = destination.current
    setCapturing(true)
    setProblem("")
    try {
      if (
        files.length + images.length > maxChatImages ||
        files.some((f) => !chatImageTypes.includes(f.type) || !f.size) ||
        files.reduce((s, f) => s + f.size, 0) > agentImageLimit
      )
        throw Error()
      const added = await Promise.all(files.map(readChatImage))
      if (target !== destination.current) return
      if (!validChatImages([...images, ...added])) throw Error()
      setImages((prev) => [...prev, ...added])
      input.current?.focus()
    } catch {
      if (target === destination.current)
        setProblem(
          t("Use up to 4 PNG, JPEG, GIF or WebP images (5 MiB total).")
        )
    } finally {
      setCapturing(false)
    }
  }
  const hasDraft = useRef(false)
  hasDraft.current = !!editing || !!draft || !!refs.length || !!images.length
  function restore(text: string, pictures: PiImage[] = []) {
    setNewImages(pictures)
    const saved = readDraft(text)
    setDraft(saved.body)
    setRefs(saved.refs)
  }
  const [refError, setRefError] = useState(false)
  function attach(items: Reference[]) {
    const excerpts = items.filter(isAnnotation)
    items = items.filter((r) => !isAnnotation(r))
    if (input.current?.insertReferences(items) || !items.length) {
      if (excerpts.length) setRefs((prev) => [...prev, ...excerpts])
      setMenu(null)
      input.current?.focus()
      return
    }
    setRefs((prev) =>
      Array.from(
        new Map(
          [...prev, ...items, ...excerpts].map((item) => [
            JSON.stringify(item),
            item,
          ])
        ).values()
      )
    )
    setMenu(null)
    input.current?.focus()
  }
  const consumed = useRef<PanelProps["incoming"]>(undefined)
  useEffect(() => {
    if (
      !visible ||
      !incoming ||
      !state ||
      busy === "loading" ||
      incoming === consumed.current
    )
      return
    if (skillDraft && editing) return
    consumed.current = incoming
    if (skillDraft) {
      const boundary = skillDraft.indexOf(" ")
      const command = boundary < 0 ? skillDraft : skillDraft.slice(0, boundary)
      const context = boundary < 0 ? "" : skillDraft.slice(boundary + 1)
      setNewText(
        (prev) =>
          command + " " + prev.replace(/^\/plugin:[\w.-]+:[\w-]+\s*/, "")
      )
      setNewRefs((prev) => [
        ...prev.filter((r) => !(typeof r !== "string" && "skillContext" in r)),
        ...(context
          ? [{ chatQuote: context, skillContext: true as const }]
          : []),
      ])
      setMenu(null)
      requestAnimationFrame(() => {
        input.current?.focus()
        input.current?.moveCaret()
      })
    }
    if (incoming.length) attach(incoming)
    onConsumed?.()
  }, [visible, incoming, state, busy, onConsumed, skillDraft, editing])
  useEffect(() => setRefError(false), [refs, draft])
  const [stopped, setStopped] = useState(false)
  const [menu, setMenu] = useState<
    "add" | "history" | "models" | "access" | "effort" | "commands" | null
  >(null)
  const lastAccessKey = "eidos.pi.lastAccess." + spaceId
  const pendingModelKey = (id: string) =>
    "eidos.pi.session." + spaceId + "." + id + ".pendingModel"
  const [writable, setWritable] = useState(false)
  const [fullId, setFullId] = useState<string>()
  const access = readOnly
    ? "read"
    : fullId && state?.id === fullId
      ? "full"
      : writable
        ? "write"
        : "read"
  const write = access !== "read"
  const AccessIcon = accessIcons[access]
  const accessLabels = {
    read: t("Read-only"),
    write: t("Workspace"),
    full: t("Full access"),
  }
  const rows = useMemo(() => conversationRows(messages), [messages])
  const [reading, setReading] = useState<string | null>(null)
  const [capturing, setCapturing] = useState(false)
  const [copied, setCopied] = useState(-1)
  const [sentEdit, setSentEdit] = useState<SentEdit>()
  const last = useRef<Extract<PiCommand, { type: "send" }> | null>(null)
  const input = useRef<ComposerHandle>(null)
  const log = useRef<HTMLDivElement>(null)
  const pinned = useRef(true)
  const turnRows = useMemo(
    () => rows.flatMap((m, i) => (m.role === "user" ? [i] : [])),
    [rows]
  )
  const latestIds = useMemo(
    () =>
      turnReceipts(
        rows.at(-1)?.work ??
          (rows.at(-1)?.role === "assistant" ? rows.at(-2)?.work : undefined)
      ),
    [rows]
  )
  const completedIds = busy ? undefined : latestIds
  const reportLatest = workspace?.onLatestTurn
  useLayoutEffect(() => {
    if (selected && visible && reportLatest) reportLatest(completedIds ?? [])
  }, [reportLatest, visible, selected, completedIds])
  const virtual = rows.length > 80
  // Spacers replace unmounted rows in the log's existing flex flow.
  const rowGap = full ? 20 : 16
  const logPadding = full ? 32 : 18
  const timeline = useVirtualizer<HTMLDivElement, HTMLElement>({
    enabled: virtual && visible && selected,
    count: rows.length,
    getScrollElement: () => log.current,
    estimateSize: (i) => (rows[i]?.role === "user" ? 64 : 240),
    overscan: 6,
    gap: rowGap,
    paddingStart: logPadding,
    paddingEnd: logPadding,
  })
  const items = timeline.getVirtualItems()
  const first = virtual ? (items[0]?.index ?? Math.max(0, rows.length - 12)) : 0
  const end =
    virtual && items.length ? items[items.length - 1].index + 1 : rows.length
  const total = timeline.getTotalSize()
  const jumpTurn = useCallback(
    (turn: number) => {
      pinned.current = false
      timeline.scrollToIndex(turnRows[turn], { align: "start" })
    },
    [timeline, turnRows]
  )
  const followReply = useCallback(() => {
    if (pinned.current && log.current)
      log.current.scrollTop = log.current.scrollHeight
  }, [])
  const running = busy && busy !== "loading"
  const usageModel = (running && last.current?.model) || model
  // The composer configures the next send. Draft protection and Steer still
  // belong to the turn already dispatched to Pi.
  const runningWrite =
    running &&
    (last.current?.access === "write" || last.current?.access === "full")
  const nextTurnHint = running
    ? t("Changes apply to the next turn.")
    : undefined
  const [showHint, setShowHint] = useState(false)
  const turn = last.current
  useEffect(() => {
    const changed =
      !!turn &&
      (turn.access !== access ||
        turn.model !== model ||
        turn.thinking !== thinking)
    setShowHint(!!running && changed)
    if (!running || !changed) return
    const timer = setTimeout(() => setShowHint(false), 2400)
    return () => clearTimeout(timer)
  }, [turn, !!running, access, model, thinking])
  const macos = rendererPlatform() === "darwin"
  const steerShortcut = eidosLiteShortcutLabel("Mod+Enter", macos)
  const steerHint = t("Steer") + " · " + steerShortcut
  const nextSteer = queued.find((item) => !item.text.startsWith("/"))
  const canSteer =
    running &&
    busy !== "stopping" &&
    !steering &&
    !editing &&
    !capturing &&
    !!model
  const [choice, setChoice] = useState(0)
  const [caret, setCaret] = useState(0)
  const mention =
    menu === "commands"
      ? /(?:^|[^a-zA-Z0-9_.+-])@([^@\[\]\n]{0,100})$/.exec(
          draft.slice(0, caret)
        )?.[1]
      : undefined
  const [paths, setPaths] = useState<{
    query: string
    items: SpacePathSearchHit[]
  }>()
  useEffect(() => {
    if (!visible || !mention?.trim() || !window.eidosLite.searchSpacePaths)
      return
    let active = true
    const timer = setTimeout(
      () =>
        void window.eidosLite
          .searchSpacePaths(mention.trim(), 10, true)
          .then((items) => {
            if (active) setPaths({ query: mention, items })
          })
          .catch(() => {}),
      130
    )
    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [visible, mention, spaceId])
  const matches = mention?.trim()
    ? paths?.query === mention
      ? paths.items
      : []
    : (entries?.slice(0, 8) ?? [])
  const [hits, setHits] = useState<{ query?: string; matches?: PiChatMatch[] }>(
    {}
  )
  useEffect(() => {
    if (!visible || !mention?.trim()) return
    const timer = setTimeout(
      () =>
        void window.eidosLite
          .piCommand(spaceId, {
            type: "history",
            query: mention,
            channel: mentionsChannel,
          })
          .catch(() => {}),
      180
    )
    return () => clearTimeout(timer)
  }, [mention, spaceId, visible])
  const { skills, reload: reloadSkills } = useAgentSkills()
  const enabledSkills = skills.filter((skill) => skill.enabled)
  useEffect(() => {
    if (menu === "commands")
      input.current
        ?.closest(".pi-panel")
        ?.querySelector('.pi-commands [aria-current="true"]')
        ?.scrollIntoView?.({ block: "nearest" })
  }, [choice, menu])
  const suggestions =
    mention !== undefined
      ? [
          ...list.history
            .filter(
              (s) =>
                s.id !== state?.id &&
                s.title.toLowerCase().includes(mention.toLowerCase())
            )
            .slice(0, 8)
            .map((s) => [sessionLink(s.title, s.id), t("Sessions")]),
          ...tables
            .filter(
              (r) =>
                r.table &&
                [r.path, r.table]
                  .join(" ")
                  .toLowerCase()
                  .includes(mention.toLowerCase())
            )
            .slice(0, 4)
            .map((r) => [JSON.stringify(r), r.path, r.table!, "table"]),
          ...matches
            .filter((m) => validPath(m.relativePath) && m.kind !== "symlink")
            .map((m) => [
              JSON.stringify({
                path: m.relativePath,
                folder: m.kind === "directory" || undefined,
              }),
              m.relativePath.slice(0, -m.name.length),
              m.name,
              m.kind,
            ]),
          ...(hits.query === mention ? (hits.matches ?? []) : [])
            .filter((hit) => hit.sessionId !== state?.id)
            .slice(0, 8)
            .map((hit) => {
              const title =
                list.history.find((s) => s.id === hit.sessionId)?.title ??
                t("Sessions")
              return [
                sessionLink(title, hit.sessionId, hit.entryId),
                hit.snippet,
              ]
            }),
        ]
      : [
          ...(access === "full" ? [["/reload", t("Reload extensions")]] : []),
          ...enabledSkills.map((skill) => [
            "/" + skill.name,
            skill.description,
          ]),
          ...(state?.skill ? [["/pite:chat", t("Exit skill")]] : []),
          ...(state?.artifact &&
          enabledSkills.some((skill) => skill.name === "pite:plugin")
            ? [
                ["/pite:plugin install", t("Review installation")],
                ["/pite:plugin export", t("Export package")],
                ["/pite:plugin source", t("Copy source")],
              ]
            : []),
        ].filter(
          ([command]) =>
            (command.startsWith(draft) ||
              (command.startsWith("/space:") &&
                command.replace("/space:", "/").startsWith(draft))) &&
            command !== draft &&
            !enabledSkills.some((skill) => draft === "/" + skill.name)
        )
  function completeCommand(value: string) {
    if (mention !== undefined) {
      const item = value.startsWith("{")
        ? (JSON.parse(value) as SpaceReference)
        : value
      if (input.current?.insertReferences([item], mention)) {
        setMenu(null)
        input.current.focus()
        return
      }
      attach([item])
      const start = caret - mention.length - 1
      setDraft(draft.slice(0, start) + draft.slice(caret))
      queueMicrotask(() => input.current?.moveCaret(start))
      setMenu(null)
      input.current?.focus()
      return
    }
    setDraft(
      value +
        (enabledSkills.some((skill) => value === "/" + skill.name) ? " " : "")
    )
    setMenu(null)
    input.current?.focus()
  }
  const protectedPaths = JSON.stringify(dirtyPaths)
  useEffect(() => {
    if (runningWrite)
      void post({
        type: "drafts",
        paths: JSON.parse(protectedPaths),
      }).catch(() => {})
  }, [runningWrite, spaceId, protectedPaths])
  const command = (cmd: PiCommand) => {
    void post(cmd).catch((error) => {
      drain.current = false
      setBusy(null)
      setProblem(String(error))
    })
  }
  useEffect(() => {
    const off = window.eidosLite.onPiEvent((id, event) => {
      if (
        id === spaceId &&
        event.channel === mentionsChannel &&
        event.type === "history"
      )
        setHits(event)
      if (id !== spaceId || (event.channel ?? 0) !== channel) return
      const live = streaming.current
      if (
        live &&
        ["ready", "tool", "steered", "stopped", "error"].includes(event.type)
      ) {
        live.cancel()
        streaming.current = undefined
        setStream(undefined)
        if (event.type !== "ready") {
          const suffix = live.snapshot()
          setMessages((prev) => {
            const tail = prev.at(-1)
            return tail
              ? [...prev.slice(0, -1), { ...tail, text: tail.text + suffix }]
              : prev
          })
        }
      }
      if (
        ["ready", "stopped", "error", "steered", "turn-model"].includes(
          event.type
        )
      )
        setToolProgress(undefined)
      switch (event.type) {
        case "tool-progress":
          setToolProgress(event.progress)
          break
        case "archive-result":
          onArchiveResult(event)
          break
        case "steered":
          const previews = steeringImages.current
          steeringImages.current = undefined
          drop(event.id)
          setSteering(undefined)
          setMessages((prev) => [
            ...prev,
            {
              role: "user",
              text: event.text,
              imageCount: event.imageCount,
              previewImages: previews,
              attachment: event.attachment,
            },
          ])
          break
        case "steer-deferred":
          setSteering(undefined)
          break
        case "tool":
          setBusy("running")
          setMessages((prev) => {
            const index = prev.findIndex(
              (m) =>
                m.activity?.id === event.activity.id &&
                m.activity.status === "running"
            )
            if (index < 0)
              return [
                ...prev,
                { role: "assistant", text: "", activity: event.activity },
              ]
            return prev.map((m, i) =>
              i === index ? { ...m, activity: event.activity } : m
            )
          })
          break
        case "turn-model":
          const replacement = last.current
          if (replacement?.editEntryId) {
            const target = replacement.editEntryId
            pinned.current = true
            last.current = { ...replacement, editEntryId: undefined }
            setSentEdit(undefined)
            setMessages((prev) => {
              const index = prev.findIndex((m) => m.entryId === target)
              if (index < 0) return prev
              return [
                ...prev.slice(0, index),
                {
                  ...prev[index],
                  text: replacement.text,
                  turnModel: event.model,
                  durationMs: undefined,
                },
              ]
            })
          }
          if (last.current?.model === event.model) {
            localStorage.setItem(lastModelKey, event.model)
            const id = currentId.current
            if (id && localStorage.getItem(pendingModelKey(id)) === event.model)
              localStorage.removeItem(pendingModelKey(id))
          }
          setMessages((prev) => {
            const tail = prev.at(-1)
            if (tail?.role !== "user" || tail.turnModel) return prev
            return [...prev.slice(0, -1), { ...tail, turnModel: event.model }]
          })
          break
        case "usage":
          setUsage(event.usage)
          break
        case "ready":
          disconnected.current = false
          setUsage(event.usage)
          setSteering(undefined)
          setStarted(undefined)
          if (
            event.id !== currentId.current &&
            (currentId.current !== null ||
              (slot.initial !== undefined &&
                !slot.initialSkill &&
                !slot.sideId))
          ) {
            const saved = drafts.current.get(
              event.messages.length ? (event.id ?? "") : ""
            )
            restore(saved?.text ?? "", saved?.images)
          }
          const sameSession = !!event.id && event.id === currentId.current
          if (!sameSession) {
            setEditing(undefined)
            setSentEdit(undefined)
          }
          if (!sameSession || event.access) {
            const mode =
              event.access ??
              (!event.messages.length &&
              localStorage.getItem(lastAccessKey) === "write"
                ? "write"
                : "read")
            setWritable(mode === "write")
            setFullId(mode === "full" && event.id ? event.id : undefined)
          }
          currentId.current = event.id
          onHistory(event.history)
          setState(event)
          if (event.truncated) drain.current = false
          setMessages(event.messages)
          const pendingModel =
            event.id && localStorage.getItem(pendingModelKey(event.id))
          const recent = !event.messages.length
            ? (localStorage.getItem(lastModelKey) ??
              localStorage.getItem("eidos.pi.model." + spaceId))
            : null
          let previous: string | undefined
          for (let i = event.messages.length - 1; i >= 0 && !previous; i--)
            if (event.models.includes(event.messages[i].turnModel ?? ""))
              previous = event.messages[i].turnModel
          const preferred =
            pendingModel ||
            previous ||
            (recent && event.models.includes(recent) ? recent : event.model)
          const completedTurn = sameSession && !!last.current
          setModel((chosen) =>
            completedTurn && event.models.includes(chosen)
              ? chosen
              : preferred && event.models.includes(preferred)
                ? preferred
                : ""
          )
          setBusy(null)
          last.current = null
          break
        case "delta": {
          if (live) {
            live.append(event.text)
            break
          }
          const next = new ReplyStream()
          next.append(event.text)
          streaming.current = next
          setStream(next)
          setBusy("running")
          setMessages((prev) => {
            const tail = prev.at(-1)
            return tail?.role === "assistant" && !tail.activity
              ? [...prev]
              : [...prev, { role: "assistant", text: "" }]
          })
          break
        }
        case "reading":
          setReading(event.space ? (event.path ?? "") : null)
          setBusy("reading")
          break
        case "stopped":
          drain.current = false
          setStopped(true)
          if (event.beforeStart) {
            setBusy(null)
            setStarted(undefined)
            const unsent = last.current
            if (unsent && !unsent.editEntryId) {
              if (!hasDraft.current) restore(unsent.text, unsent.images)
              setMessages((prev) => prev.slice(0, -1))
            }
            last.current = null
          }
          break
        case "extension-reload":
          setExtensionNotice(event.error ?? t("Extensions reloaded"))
          break
        case "error":
          if (event.exited) {
            disconnected.current = true
            setFullId(undefined)
          }
          setUsage((value) => value && { ...value, compacting: false })
          drain.current = false
          setSteering(undefined)
          setStarted(undefined)
          setMessages((prev) =>
            prev.map((m) =>
              m.activity?.status === "running"
                ? { ...m, activity: { ...m.activity, status: "interrupted" } }
                : m
            )
          )
          setBusy(null)
          setProblem(event.message)
          break
      }
    })
    command(
      slot.initial === undefined
        ? { type: "start", archived: organization.groups.archived }
        : { type: "open", id: slot.initial }
    )
    return () => {
      off()
      streaming.current?.cancel()
      streaming.current = undefined
      void post({ type: "dispose" }).catch(() => {})
    }
  }, [spaceId])
  useLayoutEffect(() => {
    setMenu(null)
    if (visible) input.current?.focus({ preventScroll: true })
  }, [visible, full])
  useLayoutEffect(() => {
    const field = input.current
    if (slot.initialSkill && field) field.moveCaret()
  }, [slot.initialSkill])
  // A background turn retains its own permissions until its queue finishes.
  useLayoutEffect(() => {
    if (!selected || busy || queued.length) return
    setPreferences({})
  }, [selected, busy, queued.length])
  useLayoutEffect(() => {
    if (!visible || !log.current || !state?.id) return
    const saved = positions.current.get(state.id)
    pinned.current = saved === undefined
    if (saved !== undefined) log.current.scrollTop = saved
  }, [visible, state?.id, positions])
  useLayoutEffect(() => {
    if (visible && pinned.current && log.current)
      log.current.scrollTop = log.current.scrollHeight
  }, [visible, messages, busy, total, first, end, toolProgress])
  useLayoutEffect(() => {
    const node = log.current
    if (!visible || !selected || !node || typeof ResizeObserver === "undefined")
      return
    const observer = new ResizeObserver(() => {
      if (pinned.current && node.clientHeight)
        node.scrollTop = node.scrollHeight
    })
    observer.observe(node)
    return () => observer.disconnect()
  }, [visible, selected])
  const located = useRef<AgentLocation>()
  useLayoutEffect(() => {
    if (!visible || !full || !route?.entryId || route.sessionId !== state?.id) {
      located.current = undefined
      return
    }
    if (located.current === route || busy === "loading") return
    const target = Array.from(
      log.current?.querySelectorAll<HTMLElement>("[data-chat-entry]") ?? []
    ).find((el) => el.dataset.chatEntry === route.entryId)
    if (!target) {
      if (virtual) {
        const index = rows.findIndex(
          (m) =>
            m.entryId === route.entryId ||
            m.work?.some((entry) => entry.entryId === route.entryId)
        )
        if (index >= 0 && (index < first || index >= end)) {
          pinned.current = false
          timeline.scrollToIndex(index, { align: "start" })
        }
      }
      return
    }
    located.current = route
    pinned.current = false
    const work = target.closest("details")
    if (work) work.open = true
    target.scrollIntoView?.({ block: "start", behavior: "instant" })
    if (!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches)
      target.animate?.(
        [{ outlineColor: "var(--focus)" }, { outlineColor: "transparent" }],
        { duration: 1600 }
      )
  }, [
    route,
    visible,
    full,
    state?.id,
    busy,
    rows,
    virtual,
    first,
    end,
    timeline,
  ])
  useEffect(() => {
    if (!menu) return
    const close = (e: PointerEvent) => {
      if (
        e.target instanceof Element &&
        !e.target.closest(".pi-popover,[data-pi-menu]")
      )
        setMenu(null)
    }
    document.addEventListener("pointerdown", close)
    return () => document.removeEventListener("pointerdown", close)
  }, [menu])
  const load = (cmd: PiCommand) => {
    drain.current = false
    setEditing(undefined)
    if (cmd.type === "open" && state?.id) {
      if (cmd.id === state.id && !disconnected.current) {
        input.current?.focus()
        setMenu(null)
        return
      }
    }
    setStopped(false)
    setProblem("")
    setBusy("loading")
    setMenu(null)
    last.current = null
    pinned.current = true
    command(cmd)
    input.current?.focus()
  }
  const [providersChanged, setProvidersChanged] = useState(false)
  useEffect(
    () =>
      window.eidosLite.onPiProvidersChanged?.(() => setProvidersChanged(true)),
    []
  )
  useEffect(() => {
    if (!providersChanged || busy || !visible || !state || capturing || editing)
      return
    setProvidersChanged(false)
    setBusy("loading")
    setMenu(null)
    command({ type: "refresh" })
  }, [providersChanged, busy, visible, state, capturing, editing])
  const needsModel = state?.models.length === 0 && !problem
  function editQueued(item: QueueItem) {
    const { body, refs } = readDraft(item.text)
    setEditImages(item.images ?? [])
    setEditText(body)
    setEditRefs(refs)
    setEditing(item.id)
    setMenu(null)
  }
  function finishEdit(save: boolean) {
    if (save) {
      if (capturing || !hasContent || !editedItem) return
      const text = withReferences(draft.trim(), refs)
      if (text.length > 16000) {
        setRefError(true)
        return
      }
      setQueue((items) =>
        items.map((item) =>
          item.id === editing
            ? { ...item, text, images: images.length ? images : undefined }
            : item
        )
      )
    }
    setEditing(undefined)
    setEditText("")
    setEditImages([])
    setEditRefs([])
    setMenu(null)
    input.current?.focus({ preventScroll: true })
  }
  useLayoutEffect(() => {
    if (!editing) return
    const field = input.current
    field?.focus({ preventScroll: true })
    field?.moveCaret()
  }, [editing])
  async function send(steer = false) {
    if (clearing) return
    if (editing) return finishEdit(true)
    if (busy === "loading" || busy === "stopping" || !hasContent || capturing)
      return
    const slashCommand = canonicalPrompt(draft.trim())
    if (
      images.length &&
      /^\/(?:pite:chat$|pite:plugin (install|export|source)$|pi:|chat$|reload$)/.test(
        slashCommand
      )
    ) {
      setProblem(t("Remove images before running this command."))
      return
    }
    if (disconnected.current) {
      load({ type: "open", id: currentId.current })
      return
    }
    if (
      !running &&
      (slashCommand === "/pite:chat" ||
        (draft.trim() === "/chat" &&
          !enabledSkills.some((s) => s.name === "chat")))
    ) {
      setMenu(null)
      setDraft("")
      setBusy("loading")
      command({ type: "send", model, text: "/pite:chat" })
      return
    }
    const action = /^\/pite:plugin (install|export|source)$/.exec(
      slashCommand
    )?.[1]
    if (action) {
      if (running) {
        setMenu(null)
        setProblem(
          t("Wait for this task to finish before running the command.")
        )
        return
      }
      const artifact = state?.artifact
      if (!artifact) {
        setProblem(t("No compiled plugin in this session."))
        return
      }
      setMenu(null)
      setProblem("")
      setCapturing(true)
      const task =
        action === "source"
          ? navigator.clipboard.writeText(artifact.source)
          : window.eidosLite.piPlugin(
              spaceId,
              artifact,
              action === "install" ? "review" : "save"
            )
      void task
        .then(
          (ok) => {
            if (ok !== false)
              setDraft((value) => (value === draft ? "" : value))
          },
          (err) => setProblem(String(err))
        )
        .finally(() => setCapturing(false))
      return
    }
    if (!model) {
      setMenu("models")
      return
    }
    if (images.length && !imageInput) {
      setMenu("models")
      return
    }
    const text = withReferences(draft.trim(), refs)
    if (text.length > 16000) {
      setRefError(true)
      return
    }
    if (!slot.sideId)
      drafts.current.delete(state?.messages.length ? (state.id ?? "") : "")
    let context: PiAttachment | undefined
    if (current) {
      setCapturing(true)
      try {
        context = await captureAttachment(current)
      } catch {
        setProblem(t("File unavailable"))
        return
      } finally {
        setCapturing(false)
      }
    }
    setDraft((value) => (value === draft ? "" : value))
    setRefs([])
    setImages([])
    setMenu(null)
    input.current?.focus()
    const item = {
      id: crypto.randomUUID(),
      session: currentId.current,
      ...(images.length ? { images } : {}),
      text,
      attachment: context,
      imageSize:
        image && source.size <= agentImageLimit ? source.size : undefined,
    }
    if (running) {
      setQueue((items) => [...items, item])
      if (steer) sendQueued(item)
      return
    }
    dispatchMessage(item, queued.length === 0)
  }
  function attachmentFor(item: QueueItem, targetModel: string | undefined) {
    if (item.imageSize === undefined || !item.attachment) return item.attachment
    return fileAttachment({
      kind:
        targetModel && state?.capabilities?.[targetModel]?.image
          ? "image"
          : "metadata",
      name: item.attachment.name,
      size: item.imageSize,
    })
  }
  async function resend(message: PiMessage) {
    if (
      !sentEdit ||
      !state?.id ||
      message.entryId !== sentEdit.id ||
      busy ||
      capturing ||
      clearing ||
      !model
    )
      return
    const text = withReferences(sentEdit.body.trim(), sentEdit.refs)
    if (!text.trim() || text.length > 16000) return
    if (message.imageCount && !imageInput) {
      setMenu("models")
      return
    }
    let attachment: PiAttachment | undefined
    if (
      current &&
      current.kind !== "image" &&
      message.attachment &&
      message.attachment ===
        (tableName ? currentPath + " / " + tableName : currentPath)
    ) {
      setCapturing(true)
      try {
        attachment = await captureAttachment(current)
      } catch {
        setProblem(t("File unavailable"))
        return
      } finally {
        setCapturing(false)
      }
    }
    if (currentId.current !== state.id) return
    dispatchMessage(
      { id: crypto.randomUUID(), session: state.id, text, attachment },
      false,
      sentEdit.id
    )
  }
  function dispatchMessage(
    item: QueueItem,
    resume = true,
    editEntryId?: string
  ) {
    if (item.session && organization.groups.archived.includes(item.session))
      organization.move(item.session, "recent")
    const { text } = item
    const context = attachmentFor(item, model)
    drain.current = resume
    setStarted(Date.now())
    last.current = {
      type: "send",
      ...(editEntryId ? { editEntryId } : {}),
      ...(slot.parentSessionId
        ? { parentSessionId: slot.parentSessionId }
        : {}),
      model,
      thinking,
      text,
      ...(item.images?.length ? { images: item.images } : {}),
      attachment: context,
      access,
      ...(access === "full" ? { fullSessionId: fullId } : {}),
      dirtyPaths,
    }
    setStopped(false)
    pinned.current = !editEntryId
    setMenu(null)
    setBusy("running")
    setProblem("")
    // Keep the original timeline until Pi accepts the replacement user turn.
    if (editEntryId) {
      command(last.current)
      return
    }
    setSentEdit(undefined)
    setMessages((prev) => [
      ...prev,
      {
        role: "user",
        text,
        imageCount: item.images?.length,
        previewImages: item.images,
        attachment: context?.name,
      },
    ])
    command(last.current)
  }
  const accepted = useRef("")
  useEffect(() => {
    const job = slot.assignment
    if (
      !job ||
      accepted.current === job.token ||
      (!state && !problem) ||
      busy ||
      capturing ||
      queued.length
    )
      return
    accepted.current = job.token
    if (
      !state ||
      (job.target ? job.target !== state.id : state.messages.length > 0)
    ) {
      command({ type: "decline", token: job.token })
      return
    }
    setStarted(Date.now())
    setBusy("running")
    setProblem("")
    setStopped(false)
    setMessages((prev) => [
      ...prev,
      {
        role: "user",
        text: sessionLink("Session", job.from) + "\n" + job.message,
        fromSession: job.from,
      },
    ])
    void post({ type: "accept", token: job.token }).catch((error) => {
      setBusy(null)
      setProblem(String(error))
      setMessages(state.messages)
      command({ type: "decline", token: job.token })
    })
  }, [slot.assignment, state, busy, capturing, queued.length, problem])
  function sendQueued(item: QueueItem) {
    const target = running ? last.current?.model : model
    if (
      item.images?.length &&
      (!target ||
        !(running ? state?.capabilities?.[target]?.image : imageInput))
    ) {
      drain.current = false
      setProblem(imageWarning)
      return
    }
    if (!running) {
      drop(item.id)
      dispatchMessage(item)
      return
    }
    steeringImages.current = item.images
    setSteering(item.id)
    void post({
      type: "steer",
      id: item.id,
      text: item.text,
      ...(item.images?.length ? { images: item.images } : {}),
      attachment: attachmentFor(item, last.current?.model),
    }).catch(() => setSteering(undefined))
  }
  // Only advance after a successful turn. Stop, errors and changing sessions
  // leave pending items available for an explicit restart.
  useEffect(() => {
    if (
      busy ||
      capturing ||
      editing ||
      sortingQueue ||
      !model ||
      !drain.current ||
      !queued.length
    )
      return
    sendQueued(queued[0])
  }, [busy, capturing, editing, sortingQueue, model, queue, state])
  function selectModel(value: string) {
    if (currentId.current)
      localStorage.setItem(pendingModelKey(currentId.current), value)
    setModel(value)
    setMenu(null)
    input.current?.focus()
  }
  const title =
    sessionTitle(messages.find((m) => m.role === "user")?.text ?? "") ||
    t("New session")
  const reportFiles = workspace?.onSessionFiles
  function forwarded(id: string, text: string, pending = false) {
    const sourceTitle =
      list.history.find((row) => row.id === id)?.title || t("Side chat")
    return (
      <ForwardedMessage
        key={id + text}
        title={sourceTitle}
        text={text}
        pending={pending}
        jump={() => {
          if (revealSide(id)) return
          if (workspace)
            workspace.open({
              kind: "session",
              resource: id,
              title: sourceTitle,
            })
          else onNavigate?.(id, false)
        }}
      />
    )
  }
  const activity =
    running || capturing || slot.assignment
      ? "running"
      : queue.length
        ? problem || stopped || editing || !model || !drain.current
          ? "waiting"
          : "queued"
        : problem || state?.truncated
          ? "failed"
          : stopped
            ? "stopped"
            : "done"
  useLayoutEffect(() => {
    window.eidosLite.piActivity?.(spaceId, channel, {
      session: state?.id ?? null,
      selected: selected && !slot.sideId,
      title,
      state: activity,
    })
  }, [spaceId, channel, state?.id, title, activity, selected, slot.sideId])
  useLayoutEffect(
    () => () => {
      window.eidosLite.piActivity?.(spaceId, channel, {
        session: null,
        title: "",
        state: "dispose",
      })
    },
    [spaceId, channel]
  )
  const lastFiles = useRef<string[]>([])
  useLayoutEffect(() => {
    if (!visible || !selected || !reportFiles) return
    const files = [
      ...new Set(
        messages.flatMap(({ activity }) => {
          if (
            activity?.status !== "done" ||
            activity.preview ||
            !changes.has(activity.name)
          )
            return []
          return (
            activity.changedPaths ??
            (activity.filePath ? [activity.filePath] : [])
          )
        })
      ),
    ].sort()
    if (
      lastFiles.current.length === files.length &&
      files.every((p, i) => lastFiles.current[i] === p)
    )
      return
    lastFiles.current = files
    reportFiles(files)
  }, [visible, selected, reportFiles, messages])
  useLayoutEffect(() => {
    if (visible && selected && reportFiles) reportFiles(lastFiles.current)
  }, [visible, selected, reportFiles])
  useLayoutEffect(() => {
    if (!state?.id || !selected || slot.sideId || editing) return
    const key = messages.length ? state.id : ""
    if (draft || refs.length || images.length)
      drafts.current.set(key, { text: withReferences(draft, refs), images })
    else drafts.current.delete(key)
  }, [state?.id, selected, draft, refs, images, editing, !!messages.length])
  useLayoutEffect(() => {
    report(channel, {
      activity,
      snapshot: state,
      title,
      running: !!running,
      loading: busy === "loading",
      capturing,
      keep: !!queue.length || (!!problem && !!last.current),
    })
  }, [
    channel,
    state,
    activity,
    title,
    !!running,
    busy === "loading",
    capturing,
    !!queue.length,
    !!problem,
  ])
  useLayoutEffect(() => {
    openers.current.set(channel, (id) => {
      if (id === state?.id || (id === null && !messages.length)) {
        setMenu(null)
        input.current?.focus()
        return
      }
      load({ type: "open", id })
    })
    return () => {
      openers.current.delete(channel)
    }
  })
  useLayoutEffect(() => {
    if (
      !visible ||
      !selected ||
      !state?.id ||
      editing ||
      busy === "loading" ||
      !input.current
    )
      return
    return registerDraftTarget(spaceId, state.id, (text) => {
      setNewText((prev) => (prev.trim() ? prev + "\n\n" + text : text))
      setMenu(null)
      requestAnimationFrame(() => {
        input.current?.focus()
        input.current?.moveCaret()
      })
    })
  })
  if (!selected) return null
  const panel = (
    <>
      {visible && preview && (
        <ImagePreview src={preview} close={() => setPreview(undefined)} />
      )}
      {visible && (
        <ReplySelection
          key={state?.id}
          log={log}
          sessionId={state?.id}
          add={attach}
          ask={slot.sideId ? undefined : sideChat?.ask}
        />
      )}
      {visible &&
        workspace?.host &&
        createPortal(
          <AgentInspector workspace={workspace} messages={messages} />,
          workspace.host
        )}
      <aside
        className={"version-panel pi-panel" + (full ? " pi-main" : "")}
        data-empty={!messages.length}
        hidden={!visible}
        aria-label={slot.sideId ? t("Side chat") : t("Pite")}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            if (e.nativeEvent.isComposing || e.keyCode === 229) return
            e.stopPropagation()
            if (menu === "models" && thinking) {
              setMenu("effort")
            } else if (menu) {
              setMenu(null)
              input.current?.focus()
            } else if (sentEdit) {
              if (!busy && !capturing) {
                setSentEdit(undefined)
                input.current?.focus({ preventScroll: true })
              }
            } else if (editing) finishEdit(false)
            else if (!full) onClose()
          }
        }}
      >
        <header>
          {full && navigation}
          {full && state?.id && messages.length ? (
            <button
              className="file-titlebar-document pi-session-title"
              title={title + " — " + t("Reveal in Sessions")}
              onClick={list.onReveal}
              onContextMenu={(event) => {
                event.preventDefault()
                list.onMenu({
                  id: state.id!,
                  title,
                  x: event.clientX,
                  y: event.clientY,
                  trigger: event.currentTarget,
                })
              }}
            >
              <strong>{title}</strong>
            </button>
          ) : (
            <strong>{full ? title : t("Pite")}</strong>
          )}
          <div className="version-header-actions">
            {!full && (
              <>
                <button
                  ref={full ? undefined : newSessionButton}
                  className="icon-button"
                  title={t("New chat")}
                  aria-label={t("New chat")}
                  disabled={clearing || capturing || !messages.length}
                  onClick={() => list.onOpen(null)}
                >
                  <Plus />
                </button>
                <button
                  className="icon-button"
                  data-pi-menu
                  aria-expanded={menu === "history"}
                  title={t("Chat history")}
                  aria-label={t("Chat history")}
                  onClick={() => setMenu(menu === "history" ? null : "history")}
                >
                  <History />
                </button>
              </>
            )}
            {full
              ? workspace && (
                  <>
                    <SessionActivityMenu
                      openReference={openReference}
                      imageHost={imageHost}
                      key={state?.id}
                      messages={messages}
                      history={list.history}
                      id={state?.id}
                      open={workspace.open}
                    />
                    {!workspace.active && (
                      <ShortcutButton
                        className="icon-button"
                        command="toggle-right-sidebar"
                        aria-label={t("Workspace tabs")}
                        onClick={workspace.toggle}
                      >
                        <PanelRight />
                      </ShortcutButton>
                    )}
                  </>
                )
              : onExpand && (
                  <button
                    className="icon-button"
                    title={t("Open in Sessions")}
                    aria-label={t("Open in Sessions")}
                    onClick={onExpand}
                  >
                    <Maximize2 />
                  </button>
                )}
            {!full && (
              <button
                className="icon-button"
                title={t("Close")}
                aria-label={t("Close")}
                onClick={onClose}
              >
                <X />
              </button>
            )}
          </div>
        </header>
        {menu === "history" && (
          <section className="pi-popover pi-history">
            <strong>{t("Chat history")}</strong>
            <SessionList
              {...list}
              onOpen={(id) => {
                setMenu(null)
                list.onOpen(id)
              }}
            />
          </section>
        )}
        <div className="pi-transcript">
          <div
            className="pi-log"
            onClick={(e) => {
              const path = (e.target as Element).closest<HTMLElement>(
                "button[data-space-file]"
              )?.dataset.spaceFile
              if (path) openFile?.({ path })
            }}
            ref={log}
            onScroll={(e) => {
              const el = e.currentTarget
              if (!visible || !el.clientHeight) return
              pinned.current =
                el.scrollHeight - el.clientHeight - el.scrollTop < 50
              if (state?.id) {
                if (pinned.current) positions.current.delete(state.id)
                else positions.current.set(state.id, el.scrollTop)
              }
            }}
          >
            {!messages.length && !needsModel && (
              <div className="pi-intro">
                <MessageSquareText size={21} />
                <h3>
                  {full
                    ? t("What would you like to work on?")
                    : t("Ask about your work")}
                </h3>
                <p>
                  {slot.sideId
                    ? t("Use @ to reference files or conversations.")
                    : full
                      ? t(
                          "Ask about your Space. Pite can find relevant files automatically."
                        )
                      : t(
                          "Pite can read your current work and find related files in this Space."
                        )}
                </p>
              </div>
            )}
            {first > 0 && (
              <div
                aria-hidden
                style={{
                  height: Math.max(
                    0,
                    (items[0]?.start ?? logPadding + first * (152 + rowGap)) -
                      logPadding -
                      rowGap
                  ),
                }}
              />
            )}
            {(virtual ? rows.slice(first, end) : rows).map((m, j) => {
              const i = first + j
              const measure = virtual ? timeline.measureElement : undefined
              const live = !!running && i > (turnRows.at(-1) ?? -1)
              const lastInTurn =
                i === rows.length - 1 || rows[i + 1]?.role === "user"
              const work =
                lastInTurn &&
                m.role === "assistant" &&
                !(busy && i === rows.length - 1)
                  ? (m.work ?? rows[i - 1]?.work)
                  : undefined
              const ids = turnReceipts(work)
              const draft = state?.artifact
              const card = (
                <>
                  {draft &&
                    work?.some(
                      ({ activity }) =>
                        (activity?.name === "build_plugin" ||
                          activity?.name === "edit_plugin") &&
                        activity.status === "done" &&
                        activity.pluginRevision === draft.revision
                    ) && (
                      <PluginCard
                        key={draft.id + ":" + draft.revision}
                        draft={draft}
                        spaceId={spaceId}
                        disabled={!!busy || readOnly}
                        open={
                          slot.sideId ? onOpenPluginPage : onOpenPluginInSidebar
                        }
                      />
                    )}
                  {ids.length > 0 && (
                    <TurnCard
                      key={ids.join(",")}
                      ids={ids}
                      spaceId={spaceId}
                      disabled={!!busy || readOnly}
                      dirtyPaths={dirtyPaths}
                      view={onViewTurn}
                      attach={attach}
                      open={openReference}
                      latest={i === rows.length - 1}
                    />
                  )}
                </>
              )
              return m.work ? (
                <div
                  key={"work" + i}
                  data-index={i}
                  ref={measure}
                  style={{
                    display: "grid",
                    gap: rowGap,
                    minWidth: 0,
                    gridTemplateColumns: "minmax(0,1fr)",
                  }}
                >
                  <AgentWork
                    renderReference={(path) => {
                      const entry = findSpaceEntry(entries ?? [], path)
                      const name = path.split("/").at(-1)
                      const content =
                        entry && entry.kind !== "symlink" ? (
                          <ReferenceThumbnail entry={entry} spaceId={spaceId} />
                        ) : (
                          name
                        )
                      return openFile ? (
                        <button
                          type="button"
                          title={path}
                          aria-label={path}
                          onClick={() => openFile({ path })}
                        >
                          {content}
                        </button>
                      ) : (
                        <span title={path}>{content}</span>
                      )
                    }}
                    sessionId={state?.id ?? undefined}
                    openResult={onOpenPluginInSidebar}
                    previewsOnly
                    renderChange={(call) => (
                      <ChangeRow
                        key={call.changeId}
                        call={call}
                        spaceId={spaceId}
                        disabled={
                          !!busy || dirtyPaths.includes(call.filePath ?? "")
                        }
                        attach={attach}
                        open={openReference}
                      />
                    )}
                    onInspect={
                      workspace || openFile
                        ? (call) => {
                            if (call.name === "subagent")
                              workspace?.open({ kind: "tasks", entry: call.id })
                            else if (call.filePath)
                              openFile?.({
                                path: call.filePath,
                                tableId: call.tableId,
                              })
                          }
                        : undefined
                    }
                    inspectTasks={!!workspace}
                    onJump={(id, entry) =>
                      workspace
                        ? workspace.open({
                            kind: "session",
                            resource: id,
                            entry,
                            title: list.history.find((x) => x.id === id)?.title,
                          })
                        : onNavigate?.(id, false, entry)
                    }
                    key={(state?.id ?? "") + ":" + i}
                    work={m.work}
                    duration={m.durationMs}
                    live={live}
                    render={(text) => (
                      <AgentReply links={!!openFile} text={text} />
                    )}
                  />
                  {m.work.flatMap(({ activity: call }) => {
                    const result = call?.generated
                    if (!result) return []
                    return Array.from({ length: result.count }, (_, index) => (
                      <SessionImage
                        key={result.entryId + "-" + index}
                        host={imageHost}
                        message={{
                          role: "assistant",
                          text: "",
                          entryId: result.entryId,
                        }}
                        index={index}
                        generated
                      />
                    ))
                  })}
                  {!state?.imageConfigured &&
                    m.work.some(
                      ({ activity: call }) =>
                        call?.name === "generate_image" &&
                        call.status === "failed"
                    ) && (
                      <div>
                        <button
                          className="pi-manage-models"
                          onClick={() =>
                            void window.eidosLite.openSettings("models")
                          }
                        >
                          {t("Set up models")} · {t("Default image model")}
                        </button>
                      </div>
                    )}
                  {card}
                </div>
              ) : (
                <article
                  ref={measure}
                  data-index={i}
                  key={i}
                  className={"pi-" + m.role}
                  data-editing={
                    sentEdit && sentEdit.id === m.entryId ? true : undefined
                  }
                  data-chat-entry={m.entryId}
                >
                  {m.role === "user" ? (
                    <>
                      {!!m.imageCount && (
                        <div className="pi-sent-images">
                          {Array.from({ length: m.imageCount }, (_, index) => (
                            <SessionImage
                              key={(m.entryId ?? i) + "-" + index}
                              message={m}
                              host={imageHost}
                              index={index}
                            />
                          ))}
                        </div>
                      )}
                      {sentEdit && sentEdit.id === m.entryId ? (
                        <SentMessageEditor
                          sentEdit={sentEdit}
                          setSentEdit={setSentEdit}
                          onCancel={() => {
                            setSentEdit(undefined)
                            input.current?.focus({ preventScroll: true })
                          }}
                          message={m}
                          openReference={openReference}
                          blocked={!!busy || capturing || clearing}
                          canSend={!!model}
                          resend={resend}
                          setProblem={setProblem}
                        />
                      ) : m.fromSession ? (
                        forwarded(
                          m.fromSession,
                          m.text.slice(
                            sessionLink("Session", m.fromSession).length + 1
                          )
                        )
                      ) : (
                        (m.text || m.attachment) && (
                          <div className="pi-user-body">
                            {m.attachment && (
                              <small>
                                <Paperclip />
                                {m.attachment}
                              </small>
                            )}
                            <ReferencedText
                              open={openReference}
                              text={m.text}
                              onJump={(id, entry) =>
                                onNavigate?.(id, false, entry)
                              }
                            />
                          </div>
                        )
                      )}
                      {m.entryId &&
                        !m.fromSession &&
                        canonicalPrompt(m.text) !== "/pite:chat" &&
                        sentEdit?.id !== m.entryId && (
                          <div className="pi-user-actions">
                            {m.text && (
                              <button
                                className="icon-button"
                                title={t("Copy")}
                                aria-label={t("Copy")}
                                onClick={() =>
                                  void navigator.clipboard
                                    .writeText(readDraft(m.text).body)
                                    .then(() => {
                                      setCopied(i)
                                      setTimeout(() => setCopied(-1), 1500)
                                    })
                                    .catch(() => setProblem(t("Copy failed")))
                                }
                              >
                                {copied === i ? <Check /> : <Copy />}
                              </button>
                            )}
                            <button
                              className="icon-button"
                              title={t("Edit message")}
                              aria-label={t("Edit message")}
                              disabled={
                                !!busy ||
                                capturing ||
                                !!editing ||
                                clearing ||
                                !!queued.length
                              }
                              onClick={() => {
                                pinned.current = false
                                setMenu(null)
                                setSentEdit({
                                  id: m.entryId!,
                                  ...readDraft(m.text),
                                  warning: rows
                                    .slice(i + 1)
                                    .some((row) =>
                                      row.work?.some(
                                        ({ activity: a }) =>
                                          a?.status === "done" &&
                                          !a.preview &&
                                          (changes.has(a.name) ||
                                            a.name === "bash" ||
                                            a.generated?.paths.length)
                                      )
                                    ),
                                })
                              }}
                            >
                              <Pencil />
                            </button>
                          </div>
                        )}
                      {m.previousModel && m.turnModel && (
                        <ModelChange from={m.previousModel} to={m.turnModel} />
                      )}
                    </>
                  ) : (
                    <>
                      {!!m.imageCount &&
                        Array.from({ length: m.imageCount }, (_, index) => (
                          <SessionImage
                            key={m.entryId + "-" + index}
                            host={imageHost}
                            message={m}
                            index={index}
                            generated
                          />
                        ))}
                      {stream && i === rows.length - 1 ? (
                        visible && (
                          <StreamingReply
                            stream={stream}
                            base={m.text}
                            links={!!openFile}
                            onPaint={followReply}
                          />
                        )
                      ) : (
                        <AgentReply links={!!openFile} text={m.text} />
                      )}
                      {card}
                      {!live && (
                        <>
                          <button
                            className="icon-button"
                            title={t("Copy")}
                            aria-label={t("Copy")}
                            onClick={() =>
                              void navigator.clipboard
                                .writeText(m.text)
                                .then(() => {
                                  setCopied(i)
                                  setTimeout(() => setCopied(-1), 1500)
                                })
                                .catch(() => setProblem(t("Copy failed")))
                            }
                          >
                            {copied === i ? <Check /> : <Copy />}
                          </button>
                          {onReviewSkill && (
                            <ReviewSkill
                              text={m.text}
                              onReview={onReviewSkill}
                            />
                          )}
                        </>
                      )}
                    </>
                  )}
                </article>
              )
            })}
            {end < rows.length && (
              <div
                aria-hidden
                style={{
                  height: Math.max(
                    0,
                    total - items[items.length - 1].end - logPadding - rowGap
                  ),
                }}
              />
            )}
            {stopped && !running && (
              <div className="pi-progress" role="status">
                {t("Response stopped")}
              </div>
            )}
            {running && toolProgress && busy !== "stopping" ? (
              <ToolWriting
                progress={toolProgress}
                started={started}
                follow={followReply}
              />
            ) : (
              running && (
                <div className="pi-progress" role="status">
                  {busy === "reading" ? (
                    reading === null ? (
                      t("Reading current file…")
                    ) : reading ? (
                      t("Reading {path}", { path: reading })
                    ) : (
                      t("Searching Space…")
                    )
                  ) : busy === "stopping" ? (
                    t("Stopping…")
                  ) : started ? (
                    <Elapsed start={started} />
                  ) : (
                    t("Working…")
                  )}
                </div>
              )
            )}
          </div>
          <TurnNavigation
            key={state?.id ?? ""}
            storageKey={"eidos.pi.bookmarks." + spaceId + "." + state?.id}
            log={log}
            pinned={pinned}
            turnRows={virtual ? turnRows : undefined}
            jumpTurn={virtual ? jumpTurn : undefined}
            first={first}
            messages={messages}
          />
        </div>
        <footer>
          {needsModel && (
            <div className="pi-provider-intro">
              <div>
                <strong>{t("Connect a model")}</strong>
                <p>{t("Sign in with an account or add an API key.")}</p>
              </div>
              <button
                className="settings-button"
                onClick={() => void window.eidosLite.openSettings("models")}
              >
                {t("Set up models")}
              </button>
            </div>
          )}
          {extensionNotice && (
            <span className="pi-next-turn" role="status">
              {extensionNotice}
            </span>
          )}
          {showHint && !menu && !extensionNotice && (
            <span className="pi-next-turn" role="status">
              {nextTurnHint}
            </span>
          )}
          {state?.truncated && !busy && !problem && (
            <div className="pi-error" role="alert">
              {t(
                "Output limit reached. Continue or increase the model’s output limit."
              )}
              <button
                disabled={!model || !!editing || capturing}
                onClick={() =>
                  dispatchMessage(
                    {
                      id: crypto.randomUUID(),
                      session: currentId.current,
                      text: t(
                        "Continue the previous task from where it stopped."
                      ),
                    },
                    false
                  )
                }
              >
                {t("Continue")}
              </button>
            </div>
          )}
          {problem && (
            <div className="pi-error" role="alert">
              {problem}
              <button
                onClick={() => {
                  const prev = last.current
                  if (prev) {
                    restore(prev.text, prev.images)
                    setProblem("")
                    input.current?.focus()
                  }
                  if (disconnected.current)
                    load({ type: "open", id: currentId.current })
                  else if (!prev) load({ type: "refresh" })
                }}
              >
                {last.current ? t("Restore prompt") : t("Refresh")}
              </button>
            </div>
          )}
          {menu === "add" && (
            <section
              className="pi-popover pi-options pi-commands pi-add"
              role="menu"
              aria-label={t("Add to chat")}
              onKeyDown={(e) => navigateMenu(e)}
            >
              <p>{t("Add to chat")}</p>
              <button
                role="menuitem"
                disabled={capturing || images.length >= maxChatImages}
                onClick={() => {
                  setMenu(null)
                  input.current?.focus()
                  picker.current?.click()
                }}
              >
                <ImageIcon />
                <span>{t("Attach images")}</span>
              </button>
              <button
                role="menuitem"
                onClick={() => {
                  const next =
                    draft + (!draft || /\s$/.test(draft) ? "@" : " @")
                  setDraft(next)
                  setCaret(next.length)
                  setChoice(0)
                  setMenu("commands")
                  input.current?.focus()
                }}
              >
                <Paperclip />
                <span>{t("Files, folders and chats")}</span>
                <small>@</small>
              </button>
              {!!enabledSkills.length && <p>{t("Skills")}</p>}
              {enabledSkills.map((skill) => (
                <button
                  role="menuitem"
                  key={skill.name}
                  title={skill.description}
                  onClick={() => {
                    setDraft("/" + skill.name + " " + draft)
                    setMenu(null)
                    input.current?.focus()
                  }}
                >
                  <span>/{skill.name}</span>
                  <small>{skill.description}</small>
                </button>
              ))}
            </section>
          )}
          {menu === "commands" && suggestions.length > 0 && (
            <section className="pi-popover pi-options pi-commands">
              {suggestions.map(([command, label, name, kind], i) => (
                <button
                  key={command}
                  aria-current={i === choice}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => completeCommand(command)}
                >
                  {mention !== undefined &&
                    (kind === "directory" ? (
                      <Folder />
                    ) : kind === "table" || kind === "eidos" ? (
                      <Table2 />
                    ) : name ? (
                      <File />
                    ) : (
                      <MessageSquareText />
                    ))}
                  <span>
                    {mention === undefined
                      ? command
                      : (name ??
                        "@" + command.slice(2, command.indexOf("](session:")))}
                  </span>
                  <small>{label}</small>
                </button>
              ))}
            </section>
          )}
          {visible &&
            slot.assignment &&
            accepted.current !== slot.assignment.token && (
              <div className="pi-user pi-pending-delivery">
                {forwarded(slot.assignment.from, slot.assignment.message, true)}
              </div>
            )}
          {visible && !!queued.length && (
            <AgentQueue
              shortcut={canSteer && !hasContent ? steerShortcut : undefined}
              items={queued}
              active={!!running}
              paused={activity === "waiting"}
              steering={steering}
              disabled={
                busy === "stopping" || busy === "loading" || !model || capturing
              }
              editing={editing}
              onEdit={editQueued}
              onRemove={drop}
              onSend={sendQueued}
              onSorting={setSortingQueue}
              onMove={(id, target) =>
                setQueue((items) => {
                  const from = items.findIndex((item) => item.id === id)
                  const to = items.findIndex((item) => item.id === target)
                  if (
                    from < 0 ||
                    to < 0 ||
                    from === to ||
                    items[from].session !== items[to].session
                  )
                    return items
                  const next = items.slice()
                  const [moved] = next.splice(from, 1)
                  next.splice(to, 0, moved)
                  return next
                })
              }
            />
          )}
          <div
            className="pi-composer"
            onDragOver={(e) => {
              if (hasSpacePathDragData(e.dataTransfer)) {
                e.preventDefault()
                e.stopPropagation()
                e.dataTransfer.dropEffect = "copy"
              }
            }}
            onDrop={(e) => {
              if (!hasSpacePathDragData(e.dataTransfer)) return
              e.preventDefault()
              e.stopPropagation()
              if (
                e.dataTransfer.getData(EIDOS_LITE_SPACE_ID_DRAG_TYPE) !==
                spaceId
              )
                return
              const paths = spacePathDragPaths(e.dataTransfer).filter(validPath)
              const folders = new Set<string>()
              const visit = (nodes: SpaceTreeEntry[]) => {
                for (const entry of nodes)
                  if (entry.kind === "directory") {
                    folders.add(entry.relativePath)
                    if (entry.children) visit(entry.children)
                  }
              }
              visit(entries ?? [])
              attach(
                paths.map((path) => ({
                  path,
                  folder: folders.has(path) || undefined,
                }))
              )
            }}
          >
            {editing && (
              <div className="pi-edit-bar">
                <span>{t("Edit queued message")}</span>
                {editedItem?.attachment && (
                  <small title={editedItem.attachment.name}>
                    {editedItem.attachment.name}
                  </small>
                )}
                <button onClick={() => finishEdit(false)}>{t("Cancel")}</button>
                <button
                  disabled={capturing || !hasContent}
                  onClick={() => finishEdit(true)}
                >
                  <Check />
                  {t("Save")}
                </button>
              </div>
            )}
            {!!notes.length && (
              <Annotations
                key={editing ?? state?.id}
                items={notes}
                update={(next) => setRefs([...inlineRefs, ...next])}
                open={openReference}
                jump={(id, entry) => onNavigate?.(id, false, entry)}
              />
            )}
            {!("isContentEditable" in HTMLElement.prototype) && (
              <ReferenceList
                items={inlineRefs}
                open={openReference}
                jump={(id, entry) => onNavigate?.(id, false, entry)}
                remove={(index) =>
                  setRefs([
                    ...inlineRefs.filter((_, i) => i !== index),
                    ...notes,
                  ])
                }
              />
            )}
            {refError && (
              <div className="pi-error" role="alert">
                {t("Message and references exceed 16,000 characters.")}
              </div>
            )}
            {!editing && currentPath && (
              <div
                className="pi-current-file"
                title={[currentPath, tableName, contextHint]
                  .filter(Boolean)
                  .join("\n")}
                aria-live="polite"
              >
                {current?.kind === "table" ? (
                  <Table2 />
                ) : current?.kind === "image" ? (
                  <ImageIcon />
                ) : current?.kind === "metadata" ? (
                  <File />
                ) : (
                  <FileText />
                )}
                <span>{currentPath.split("/").pop()}</span>
                {tableName && <small>{tableName}</small>}
                {(current?.kind === "metadata" ||
                  current?.kind === "image") && <small>{contextHint}</small>}
              </div>
            )}
            {!!images.length && (
              <div className="pi-pictures">
                {images.map((img, i) => (
                  <div key={i}>
                    <img alt={t("Image")} src={imageUrl(img)} />
                    <button
                      aria-label={
                        t("Remove") + " " + t("Image") + " " + (i + 1)
                      }
                      onClick={() =>
                        setImages((prev) => prev.filter((_, idx) => idx !== i))
                      }
                    >
                      <X />
                    </button>
                  </div>
                ))}
                {!imageInput && <small role="status">{imageWarning}</small>}
              </div>
            )}
            {running &&
              messages.map(({ activity }) =>
                activity?.pluginStatus && activity.status === "running" ? (
                  <div
                    className="pi-plugin-status"
                    role="status"
                    key={activity.id}
                  >
                    {activity.pluginStatus}
                  </div>
                ) : null
              )}
            <AgentComposer
              ref={input}
              onImages={addImages}
              value={draft}
              references={inlineRefs}
              open={openReference}
              jump={(id, entry) => onNavigate?.(id, false, entry)}
              placeholder={
                full && !running
                  ? t("Ask a question, / for skills, @ for files or chats")
                  : t("Ask a question…")
              }
              aria-label={t(editing ? "Edit queued message" : "Message Pite")}
              aria-keyshortcuts={
                canSteer
                  ? eidosLiteShortcutAriaKeyShortcuts("Mod+Enter", macos)
                  : undefined
              }
              title={running && !editing ? steerHint : undefined}
              onChange={(value, offset, nextRefs) => {
                if (nextRefs)
                  setRefs((prev) => [...nextRefs, ...prev.filter(isAnnotation)])
                if (value.startsWith("/") && !draft.startsWith("/"))
                  reloadSkills()
                setDraft(value)
                setCaret(offset)
                setChoice(0)
                setMenu(
                  value.startsWith("/") || value.includes("@")
                    ? "commands"
                    : null
                )
              }}
              onKeyDown={(e) => {
                if (
                  !editing &&
                  running &&
                  e.key === "Enter" &&
                  !e.shiftKey &&
                  !e.altKey &&
                  (macos ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey)
                ) {
                  if (e.nativeEvent.isComposing || e.keyCode === 229) return
                  e.preventDefault()
                  e.stopPropagation()
                  if (!canSteer || e.repeat) return
                  if (!hasContent) {
                    if (nextSteer) sendQueued(nextSteer)
                    return
                  }
                  void send(!draft.trimStart().startsWith("/"))
                  return
                }
                if (
                  menu === "commands" &&
                  suggestions.length &&
                  !e.nativeEvent.isComposing &&
                  e.keyCode !== 229
                ) {
                  if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                    e.preventDefault()
                    setChoice(
                      (choice +
                        (e.key === "ArrowDown" ? 1 : -1) +
                        suggestions.length) %
                        suggestions.length
                    )
                    return
                  }
                  if (e.key === "Tab" || (e.key === "Enter" && !e.shiftKey)) {
                    e.preventDefault()
                    completeCommand((suggestions[choice] ?? suggestions[0])[0])
                    return
                  }
                }
                if (
                  e.key === "Enter" &&
                  !e.shiftKey &&
                  !e.nativeEvent.isComposing &&
                  e.keyCode !== 229
                ) {
                  e.preventDefault()
                  if (!e.repeat) void send()
                }
              }}
            />
            {voice.error && (
              <div className="pi-voice-notice" role="alert">
                <span>{t(voice.error)}</span>
                {voice.needsConfig && (
                  <button
                    type="button"
                    className="pi-voice-link"
                    onClick={() => {
                      voice.dismissError()
                      void window.eidosLite.openSettings("models")
                    }}
                  >
                    {t("Open Settings")}
                  </button>
                )}
                <button
                  type="button"
                  className="icon-button"
                  onClick={voice.dismissError}
                  aria-label={t("Dismiss")}
                >
                  <X />
                </button>
              </div>
            )}
            <div className="pi-actions">
              <input
                ref={picker}
                hidden
                type="file"
                multiple
                accept={chatImageTypes.join(",")}
                onChange={(e) => {
                  void addImages(Array.from(e.currentTarget.files ?? []))
                  e.currentTarget.value = ""
                }}
              />
              <button
                className="icon-button"
                data-pi-menu
                aria-label={t("Add to chat")}
                title={t("Add to chat")}
                aria-haspopup="menu"
                aria-expanded={menu === "add"}
                onClick={() => {
                  if (menu === "add") {
                    setMenu(null)
                    input.current?.focus()
                    return
                  }
                  reloadSkills()
                  setMenu("add")
                  queueMicrotask(() =>
                    input.current
                      ?.closest(".pi-panel")
                      ?.querySelector<HTMLButtonElement>(
                        ".pi-add button:enabled"
                      )
                      ?.focus({ preventScroll: true })
                  )
                }}
              >
                <Plus />
              </button>
              <button
                className="pi-space-access"
                data-pi-menu
                disabled={busy === "loading" || capturing}
                title={nextTurnHint}
                aria-description={nextTurnHint}
                aria-expanded={menu === "access"}
                aria-label={accessLabels[access]}
                data-write={write}
                data-access={access}
                onClick={() => setMenu(menu === "access" ? null : "access")}
              >
                <AccessIcon />
                <span>{accessLabels[access]}</span>
              </button>
              <AgentUsage
                usage={usage}
                capacity={state?.capabilities?.[usageModel]?.contextWindow}
              />
              <button
                className="pi-model"
                disabled={busy === "loading" || capturing}
                data-pi-menu
                title={[model || t("Choose model"), nextTurnHint]
                  .filter(Boolean)
                  .join("\n")}
                aria-description={nextTurnHint}
                aria-expanded={menu === "models" || menu === "effort"}
                onClick={() =>
                  setMenu(
                    menu === "models" || menu === "effort"
                      ? null
                      : thinking
                        ? "effort"
                        : "models"
                  )
                }
              >
                {model && !(busy === "loading" && !state) && (
                  <ProviderIcon provider={model.split("/", 1)[0]} />
                )}
                <span>
                  {busy === "loading" && !state
                    ? t("Connecting…")
                    : modelLabel(model) || t("Choose model")}
                </span>
                {thinking ? (
                  <small className="pi-effort">
                    {t(effortNames[thinking])}
                  </small>
                ) : (
                  <ChevronDown />
                )}
              </button>
              {running && !editing && hasContent && (
                <button
                  className="icon-button pi-enqueue"
                  disabled={busy === "stopping" || capturing}
                  onClick={() => void send()}
                  aria-label={t("Queue message")}
                  title={t("Queue message") + " · Enter\n" + steerHint}
                >
                  <ListEnd />
                </button>
              )}
              <button
                type="button"
                className="icon-button pi-voice-button"
                data-active={voiceBusy}
                disabled={voice.status === "finishing"}
                aria-label={
                  voiceBusy ? t("Stop voice input") : t("Voice input")
                }
                title={
                  voice.status === "downloading"
                    ? t("Downloading speech model · {percent}%", {
                        percent: voice.downloadProgress?.percent ?? 0,
                      })
                    : voiceBusy
                      ? t("Stop voice input")
                      : t("Voice input")
                }
                onClick={() => {
                  if (voice.status === "idle") {
                    voiceBaseDraftRef.current = draft
                  }
                  voice.toggle()
                }}
              >
                {voiceBusy ? <Square fill="currentColor" /> : <Mic />}
              </button>
              {running ? (
                <button
                  className="pi-send"
                  aria-label={t("Stop response")}
                  title={t("Stop response")}
                  onClick={() => {
                    drain.current = false
                    setBusy("stopping")
                    command({ type: "stop" })
                  }}
                >
                  <Square fill="currentColor" />
                </button>
              ) : (
                !editing && (
                  <button
                    className="pi-send"
                    title={t("Send message")}
                    aria-label={t("Send message")}
                    disabled={!!busy || !hasContent || capturing}
                    onClick={() => void send()}
                  >
                    <ArrowUp />
                  </button>
                )
              )}
            </div>
          </div>
          {menu === "access" && (
            <section className="pi-popover pi-options pi-access-menu">
              <div>
                {(["read", "write", "full"] as const).map((mode) => {
                  const Icon = accessIcons[mode]
                  return (
                    <button
                      key={mode}
                      data-write={mode !== "read"}
                      data-access={mode}
                      disabled={mode !== "read" && readOnly}
                      aria-current={access === mode}
                      onClick={async () => {
                        setMenu(null)
                        input.current?.focus()
                        if (mode === access) return
                        if (!state?.id) return
                        try {
                          const allowed = await window.eidosLite.piSetAccess(
                            spaceId,
                            channel,
                            state.id,
                            mode
                          )
                          if (!allowed || currentId.current !== state.id) return
                          setFullId(mode === "full" ? state.id : undefined)
                          setWritable(mode === "write")
                        } catch (error) {
                          setProblem(String(error))
                        }
                      }}
                    >
                      <Icon />
                      <span>
                        {accessLabels[mode]}
                        <small>
                          {mode === "read"
                            ? t("Search and read files in this Space.")
                            : readOnly
                              ? t("This Space is read-only.")
                              : mode === "write"
                                ? t(
                                    "Manage files and edit tables in this Space."
                                  )
                                : t(
                                    "Run commands, use the network and access files outside this Space."
                                  )}
                        </small>
                      </span>
                      {access === mode && <Check />}
                    </button>
                  )
                })}
              </div>
            </section>
          )}
          {menu === "effort" && thinking && (
            <section
              className="pi-popover pi-effort-menu"
              aria-label={t("Reasoning effort")}
            >
              <div className="pi-effort-head">
                <strong>{t(effortNames[thinking])}</strong>
                <button
                  className="icon-button"
                  title={t("Reset default")}
                  aria-label={t("Reset default")}
                  disabled={thinking === defaultLevel}
                  onClick={() => chooseLevel(defaultLevel)}
                >
                  <RotateCcw />
                </button>
              </div>
              <button
                className="pi-effort-model"
                title={model}
                aria-label={t("Choose model") + " · " + modelLabel(model)}
                onClick={() => setMenu("models")}
              >
                <ProviderIcon provider={model.split("/", 1)[0]} />
                <span>{modelLabel(model)}</span>
                <ChevronRight />
              </button>
              {levels.length > 1 && (
                <div className="pi-level-track">
                  <div
                    className="pi-level-fill"
                    style={{
                      width: `calc(12px + (100% - 24px) * ${levelIndex / (levels.length - 1)})`,
                    }}
                  />
                  <div className="pi-level-ticks" aria-hidden="true">
                    {levels.map((level, i) => (
                      <i key={level} data-filled={i <= levelIndex} />
                    ))}
                  </div>
                  <input
                    autoFocus
                    type="range"
                    min={0}
                    max={levels.length - 1}
                    step={1}
                    value={levelIndex}
                    aria-label={t("Reasoning effort")}
                    aria-valuetext={t(effortNames[thinking])}
                    onChange={(event) =>
                      chooseLevel(levels[event.currentTarget.valueAsNumber])
                    }
                  />
                </div>
              )}
            </section>
          )}
          {menu === "models" && (
            <AgentModelPicker
              models={state?.models ?? []}
              capabilities={state?.capabilities}
              model={model}
              onSelect={selectModel}
              onRefresh={() => load({ type: "refresh" })}
              busy={!!busy}
            />
          )}
        </footer>
      </aside>
    </>
  )
  return slot.sideId && sideChat?.host
    ? createPortal(panel, sideChat.host)
    : panel
}
