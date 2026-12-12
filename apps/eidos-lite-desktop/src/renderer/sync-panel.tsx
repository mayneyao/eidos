import { useEffect, useId, useRef, useState, type ReactNode } from "react"
import { SyncInspector } from "./sync-inspector"
import { syncProgressPresentation } from "./sync-progress-presentation"
import { SyncTransportTabs } from "./sync-transport-tabs"
import { CustomSyncSetup } from "./custom-sync-setup"
import {
  SyncFileScope,
  SyncServerSelect,
  SyncConnectProgress,
  formatBytes,
} from "./sync-connect-shared"
import { useEidosLiteI18n } from "./i18n"
import {
  ExistingSyncSpacePicker,
  type ExistingSpaceChoice,
} from "./existing-sync-space-picker"
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Check,
  CheckCircle2,
  ChevronRight,
  ChevronDown,
  Clock,
  Cloud,
  CloudDownload,
  CloudOff,
  CloudUpload,
  Copy,
  FileWarning,
  FileText,
  FolderDown,
  GitBranch,
  HardDrive,
  LoaderCircle,
  LockKeyhole,
  LogIn,
  MoreHorizontal,
  RefreshCw,
  ShieldCheck,
  UserRound,
  X,
  type LucideIcon,
} from "lucide-react"

import type {
  EidosCustomSyncServer,
  EidosSyncAction,
  EidosSyncFailure,
  EidosSyncOperation,
  EidosSyncPhase,
  EidosSyncPreflight,
  EidosSyncProgress,
  EidosSyncQueueStatus,
  EidosSyncRecoveryResult,
  EidosSyncRepository,
  EidosSyncRepositoryList,
  EidosSyncRunResult,
  EidosSyncStatus,
  EidosSyncTelemetry,
  EidosSyncMergeStatus,
  SpaceSnapshot,
  SpaceSyncHistoryStatus,
  SyncAccountUser,
} from "../shared/contracts"
import {
  clearSyncStatusSnapshots,
  readSyncAccountContext,
  readSyncStatusSnapshot,
  writeSyncStatusSnapshot,
} from "./sync-status-cache"
import { SyncMergeWorkspace } from "./sync-merge-workspace"
import { supportsEncryptedSync } from "../shared/sync-encryption"

type BusyAction =
  | "sign-in"
  | "sign-out"
  | "disconnect"
  | "enable"
  | "repositories"
  | "clone"
  | "unlock"
  | "sync"
  | "recover-local"
  | "recover-hosted"
  | "help"
  | "diagnostics"
  | null

type FailureContext = "connect" | "clone" | "sync"

interface LoadError {
  kind: "offline" | "session-expired" | "unavailable"
  title: string
  message: string
}

type SyncTone = "neutral" | "active" | "success" | "warning" | "danger"

interface SyncOverview {
  icon: LucideIcon
  spin?: boolean
  title: string
  message?: string
  tone: SyncTone
}

interface SyncStorageUsage {
  usedBytes: number
  reservedBytes: number
  quotaBytes: number
  remainingBytes: number
}

type SpaceSizeState =
  | "idle"
  | "loading"
  | "cached"
  | "available"
  | "unavailable"

type SyncStorageState = "normal" | "warning" | "full" | "over"

const OPERATION_LABELS: Record<EidosSyncOperation, string> = {
  connect: "Connecting this Space",
  sync: "Syncing this Space",
  clone: "Opening a synced Space",
  recovery: "Creating a safe copy",
}

export function SyncPanel({
  mode,
  variant = "dialog",
  platform = "unknown",
  cacheKey = mode === "clone" ? "welcome" : "current-space",
  hasUncheckpointedChanges = false,
  syncHistory: initialSyncHistory,
  hasCloudConnection = false,
  onClose,
  onClone,
  onRequestClone,
  onReviewLocal,
  onMergeStatusChange,
  mergeStatus,
  onReviewMerge,
  onSpaceChange,
  onFilesMaterialized,
}: {
  mode: "enable" | "clone"
  variant?: "dialog" | "inspector"
  platform?: string
  cacheKey?: string
  hasUncheckpointedChanges?: boolean
  syncHistory?: SpaceSyncHistoryStatus
  hasCloudConnection?: boolean
  onClose(): void
  onClone?(snapshot: SpaceSnapshot): void
  onRequestClone?(): void
  onReviewLocal?(): void
  onMergeStatusChange?(status: EidosSyncMergeStatus): void
  mergeStatus?: EidosSyncMergeStatus
  onReviewMerge?(path?: string, table?: string): void
  onSpaceChange?(snapshot: SpaceSnapshot): void
  onFilesMaterialized?(
    snapshot: SpaceSnapshot,
    materializedPaths: readonly string[] | null
  ): void | Promise<void>
}) {
  const { t } = useEidosLiteI18n()
  const [existingChoice, setExistingChoice] =
    useState<ExistingSpaceChoice>(undefined)
  const [initialSnapshot] = useState(() => readSyncStatusSnapshot(cacheKey))
  const [initialAccountContext] = useState(() => readSyncAccountContext())
  const [status, setStatus] = useState<EidosSyncStatus>(
    initialSnapshot?.status ??
      syncStatusFromAccountContext(initialAccountContext) ??
      initialSyncStatus()
  )
  const statusRef = useRef(status)
  statusRef.current = status
  const [repositories, setRepositories] =
    useState<EidosSyncRepositoryList | null>(
      initialSnapshot?.repositories ?? null
    )
  const [selectedRepository, setSelectedRepository] =
    useState<EidosSyncRepository | null>(null)
  const [defaultConfigured, setDefaultConfigured] = useState(
    status.defaultPasswordConfigured === true
  )
  const [rememberPassword, setRememberPassword] = useState(true)
  const [passwordStep, setPasswordStep] = useState(false)
  const rememberUnlock =
    status.deviceUnlockAvailable === true && rememberPassword
  const [syncPassword, setSyncPassword] = useState("")
  const [confirmPassword, setConfirmPassword] = useState("")
  const passwordReady = Boolean(
    syncPassword && (existingChoice || syncPassword === confirmPassword)
  )
  const confirmationErrorId = useId()
  const passwordsMismatch =
    confirmPassword.length > 0 && syncPassword !== confirmPassword
  const passwordFields = useRef<HTMLDivElement>(null)
  const clearSyncPasswords = () => {
    passwordFields.current
      ?.querySelectorAll<HTMLInputElement>("input[type=password]")
      .forEach((input) => {
        input.value = ""
      })
    setSyncPassword("")
    setConfirmPassword("")
  }
  useEffect(() => {
    setSyncPassword("")
    setConfirmPassword("")
    setExistingChoice(undefined)
  }, [cacheKey])
  const encryptionSupported = supportsEncryptedSync(platform)
  const needsSetupPassword = encryptionSupported && !defaultConfigured
  useEffect(() => {
    let active = true
    let request = 0
    const refresh = () => {
      if (!encryptionSupported) return
      const current = ++request
      if (!window.eidosLite.getSyncPasswordSettings) {
        setDefaultConfigured(status.defaultPasswordConfigured === true)
        return
      }
      void window.eidosLite
        .getSyncPasswordSettings()
        .then((value) => {
          if (active && current === request)
            setDefaultConfigured(value.configured)
        })
        .catch(() => {
          if (active && current === request) {
            setDefaultConfigured(
              (configured) =>
                configured || status.defaultPasswordConfigured === true
            )
          }
        })
    }
    refresh()
    window.addEventListener("focus", refresh)
    return () => {
      active = false
      window.removeEventListener("focus", refresh)
    }
  }, [
    encryptionSupported,
    status.account.state,
    status.account.user?.id,
    status.defaultPasswordConfigured,
  ])
  const [preflight, setPreflight] = useState<EidosSyncPreflight | null>(null)
  const [spaceBytes, setSpaceBytes] = useState(initialSnapshot?.spaceBytes)
  const [spaceSizeState, setSpaceSizeState] = useState<SpaceSizeState>(
    initialSnapshot?.spaceBytes === undefined ? "idle" : "cached"
  )
  const [preflightRefreshKey, setPreflightRefreshKey] = useState(0)
  const [preflightChecking, setPreflightChecking] = useState(false)
  const [syncResult, setSyncResult] = useState<EidosSyncRunResult | null>(null)
  const [syncFailure, setSyncFailure] = useState<EidosSyncFailure | null>(null)
  const encryptionLocked =
    status.encryption?.state === "locked" ||
    syncFailure?.code === "encryption-locked"
  const [failureContext, setFailureContext] = useState<FailureContext>("sync")
  const [syncFailureTelemetry, setSyncFailureTelemetry] =
    useState<EidosSyncTelemetry | null>(null)
  const [operationTelemetry, setOperationTelemetry] =
    useState<EidosSyncTelemetry | null>(null)
  const [syncProgress, setSyncProgress] = useState<EidosSyncProgress | null>(
    null
  )
  const [syncQueueStatus, setSyncQueueStatus] =
    useState<EidosSyncQueueStatus | null>(null)
  const [syncProgressHistory, setSyncProgressHistory] = useState<
    EidosSyncProgress[]
  >([])
  const [syncElapsedMs, setSyncElapsedMs] = useState(0)
  const [recoveryResult, setRecoveryResult] =
    useState<EidosSyncRecoveryResult | null>(null)
  const [busy, setBusy] = useState<BusyAction>(null)
  const [customSetup, setCustomSetup] = useState(false)
  const [customFooterTarget, setCustomFooterTarget] =
    useState<HTMLDivElement | null>(null)
  const [initialCustomServer, setInitialCustomServer] = useState<string>()
  const [savedSyncServers, setSavedSyncServers] = useState<
    EidosCustomSyncServer[]
  >([])
  useEffect(() => {
    let active = true
    const load = () => {
      if (!window.eidosLite.listCustomSyncServers) return
      void window.eidosLite
        .listCustomSyncServers()
        .then((servers) => {
          if (active) setSavedSyncServers(servers)
        })
        .catch(() => {
          if (active) setSavedSyncServers([])
        })
    }
    load()
    window.addEventListener("focus", load)
    return () => {
      active = false
      window.removeEventListener("focus", load)
    }
  }, [])
  const [customSwitchFrom, setCustomSwitchFrom] = useState<string | undefined>()
  const [disconnected, setDisconnected] = useState(false)
  useEffect(() => setDisconnected(false), [cacheKey])
  useEffect(() => {
    if (
      mode === "clone" &&
      syncFailure?.code === "encryption-locked" &&
      busy === null
    ) {
      passwordFields.current
        ?.querySelector<HTMLInputElement>('input[type="password"]')
        ?.focus()
    }
  }, [mode, syncFailure, busy])
  const [checking, setChecking] = useState(true)
  const [, setCheckedAtMs] = useState(initialSnapshot?.checkedAtMs ?? 0)
  const [lastSyncedAtMs, setLastSyncedAtMs] = useState(
    initialSnapshot?.lastSyncedAtMs
  )
  const resultHistory = syncResult?.snapshot.graft?.sync
  const syncHistory = disconnected
    ? undefined
    : resultHistory &&
        (!initialSyncHistory?.localHead ||
          initialSyncHistory.localHead === resultHistory.localHead) &&
        (resultHistory.checkedAtMs ?? 0) >=
          (initialSyncHistory?.checkedAtMs ?? 0)
      ? resultHistory
      : initialSyncHistory
  const [refreshingSpace, setRefreshingSpace] = useState(false)
  useEffect(() => {
    if (
      variant !== "inspector" ||
      mode !== "enable" ||
      !window.eidosLite.refreshSpace
    )
      return
    let active = true
    setRefreshingSpace(true)
    void window.eidosLite
      .refreshSpace()
      .then((snapshot) => {
        if (active && snapshot) onSpaceChange?.(snapshot)
      })
      .catch((cause) => {
        if (active)
          setLoadError({
            kind: "unavailable",
            title: "Could not refresh local status",
            message: String(cause),
          })
      })
      .finally(() => {
        if (active) setRefreshingSpace(false)
      })
    return () => {
      active = false
    }
    // Reconcile once per opened Space; callbacks change with each snapshot.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cacheKey, variant, mode])
  const [repositoriesCheckedAtMs, setRepositoriesCheckedAtMs] = useState(
    initialSnapshot?.repositoriesCheckedAtMs
  )
  const [loadError, setLoadError] = useState<LoadError | null>(null)
  const [reloadKey, setReloadKey] = useState(0)
  const [diagnosticsCopied, setDiagnosticsCopied] = useState(false)
  const [mergeActive, setMergeActive] = useState(false)
  const [lastAction, setLastAction] = useState<EidosSyncAction>("fetch")
  const accountRevision = useRef(0)
  const accountIdentity = useRef(status.account.user?.id)

  const loadResources = async (
    value: EidosSyncStatus,
    isCurrent: () => boolean
  ) => {
    if (mode === "clone" && value.canClone) {
      const cached = readSyncStatusSnapshot(cacheKey)
      if (!cached?.repositories) setBusy("repositories")
      try {
        const nextRepositories = await window.eidosLite.listSyncRepositories()
        if (!isCurrent()) return
        setRepositories(nextRepositories)
        const repositoriesCheckedAt = Date.now()
        setRepositoriesCheckedAtMs(repositoriesCheckedAt)
        const current = readSyncStatusSnapshot(cacheKey)
        if (current) {
          writeSyncStatusSnapshot(cacheKey, {
            ...current,
            repositories: nextRepositories,
            repositoriesCheckedAtMs: repositoriesCheckedAt,
          })
        }
      } catch (cause) {
        if (!isCurrent()) return
        if (!cached?.repositories) throw cause
        console.error("Could not refresh synced Spaces", cause)
      }
    }
  }

  useEffect(() => {
    const unsubscribe = window.eidosLite.onAccountChanged?.((account) => {
      if (statusRef.current.provider === "custom") return
      accountRevision.current += 1
      clearSyncPasswords()
      if (accountIdentity.current !== account.user?.id) {
        clearSyncStatusSnapshots()
        setRepositories(null)
        setSelectedRepository(null)
        setExistingChoice(undefined)
        setDefaultConfigured(false)
        setPreflight(null)
        setLastSyncedAtMs(undefined)
        setSyncFailure(null)
        setBusy(null)
        setStatus((current) => ({
          ...initialSyncStatus(),
          environment: current.environment,
          account,
        }))
      }
      accountIdentity.current = account.user?.id
      setReloadKey((key) => key + 1)
    })
    return () => {
      accountRevision.current += 1
      unsubscribe?.()
    }
  }, [])

  useEffect(() => {
    let active = true
    const revision = accountRevision.current
    const isCurrent = () => active && revision === accountRevision.current
    const load = async () => {
      const snapshotBeforeCheck = readSyncStatusSnapshot(cacheKey)
      setChecking(true)
      setLoadError(null)
      try {
        const value = await window.eidosLite.getSyncStatus()
        if (!isCurrent()) return
        if (
          value.provider !== "custom" &&
          value.account.state === "signed-out" &&
          (snapshotBeforeCheck?.status.account.state === "signed-in" ||
            initialAccountContext?.account.state === "signed-in")
        ) {
          clearSyncStatusSnapshots()
          setStatus(value)
          setRepositories(null)
          setPreflight(null)
          setLastSyncedAtMs(undefined)
          setLoadError(null)
          return
        }
        const checkedAt = Date.now()
        accountIdentity.current = value.account.user?.id
        setStatus(value)
        setCheckedAtMs(checkedAt)
        writeSyncStatusSnapshot(cacheKey, {
          ...(snapshotBeforeCheck ?? {}),
          version: 1,
          status: value,
          checkedAtMs: checkedAt,
          ...(lastSyncedAtMs ? { lastSyncedAtMs } : {}),
        })
        await loadResources(value, isCurrent)
        if (isCurrent()) setBusy(null)
      } catch (cause) {
        console.error("Could not load Eidos Sync", cause)
        if (!isCurrent()) return
        const nextLoadError = syncStatusLoadError(
          cause,
          initialSnapshot !== null ||
            initialAccountContext?.account.state === "signed-in"
        )
        if (nextLoadError.kind === "session-expired") {
          clearSyncStatusSnapshots()
          setStatus({
            ...initialSyncStatus(),
            environment:
              initialSnapshot?.status.environment ??
              initialAccountContext?.environment ??
              "production",
          })
          setRepositories(null)
          setPreflight(null)
          setLastSyncedAtMs(undefined)
          setLoadError(null)
        } else {
          setLoadError(nextLoadError)
        }
        setBusy(null)
      } finally {
        if (isCurrent()) setChecking(false)
      }
    }
    void load()
    return () => {
      active = false
    }
    // loadResources intentionally follows the current panel mode.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cacheKey, mode, reloadKey, initialAccountContext, initialSnapshot])

  const shouldLoadSpaceSize =
    mode === "enable" &&
    status.account.state === "signed-in" &&
    status.entitlement.state === "read-write"

  useEffect(() => {
    if (!shouldLoadSpaceSize) {
      setPreflightChecking(false)
      setSpaceSizeState("idle")
      return
    }

    let active = true
    const cachedSpaceBytes = readSyncStatusSnapshot(cacheKey)?.spaceBytes
    setSpaceSizeState(cachedSpaceBytes === undefined ? "loading" : "cached")
    if (typeof window.eidosLite.getSyncPreflight !== "function") {
      setSpaceSizeState(
        cachedSpaceBytes === undefined ? "unavailable" : "cached"
      )
      return
    }
    setPreflightChecking(true)
    void window.eidosLite.getSyncPreflight().then(
      (value) => {
        if (!active) return
        setPreflightChecking(false)
        setPreflight(value)
        setSpaceBytes(value.totalBytes)
        setSpaceSizeState("available")
        const current = readSyncStatusSnapshot(cacheKey)
        if (current) {
          writeSyncStatusSnapshot(cacheKey, {
            ...current,
            spaceBytes: value.totalBytes,
            spaceSizeCheckedAtMs: Date.now(),
          })
        }
      },
      (cause) => {
        if (!active) return
        setPreflightChecking(false)
        console.error("Could not calculate this Space size", cause)
        if (!active) return
        setPreflight(null)
        setSpaceSizeState(
          cachedSpaceBytes === undefined ? "unavailable" : "cached"
        )
      }
    )
    return () => {
      active = false
    }
  }, [cacheKey, preflightRefreshKey, shouldLoadSpaceSize])

  useEffect(
    () =>
      window.eidosLite.onSyncProgress((progress) => {
        setSyncProgress(progress)
        setSyncElapsedMs(progress.elapsedMs)
        setSyncProgressHistory((current) => {
          const sameRun = current.filter(
            (entry) => entry.runId === progress.runId
          )
          const previous = sameRun.at(-1)
          return previous?.phase === progress.phase
            ? [...sameRun.slice(0, -1), progress]
            : [...sameRun, progress]
        })
      }),
    [cacheKey]
  )

  useEffect(() => {
    if (
      status.entitlement.state !== "read-only" &&
      status.entitlement.state !== "read-write"
    ) {
      setSyncQueueStatus(null)
      setSyncFailure(null)
      return
    }
    let active = true
    let receivedEvent = false
    void window.eidosLite.getSyncQueueStatus().then(
      (queue) => {
        if (!active || receivedEvent) return
        setSyncQueueStatus(queue)
        if (queue?.lastFailure) {
          setSyncFailure(queue.lastFailure)
          setFailureContext("sync")
        }
        if (queue?.state === "idle") setSyncFailure(null)
      },
      (cause) => console.error("Could not read the Sync queue", cause)
    )
    const unsubscribe = window.eidosLite.onSyncQueueChanged((queue) => {
      if (!active) return
      receivedEvent = true
      setSyncQueueStatus(queue)
      if (queue.lastFailure) {
        setSyncFailure(queue.lastFailure)
        setFailureContext("sync")
      }
      if (queue.state === "idle") setSyncFailure(null)
    })
    return () => {
      active = false
      unsubscribe()
    }
  }, [status, cacheKey])

  useEffect(() => {
    if (!syncProgress || syncProgress.state !== "active") return
    const update = () =>
      setSyncElapsedMs(Math.max(0, Date.now() - syncProgress.startedAtMs))
    update()
    const timer = window.setInterval(update, 100)
    return () => window.clearInterval(timer)
  }, [syncProgress])

  const rememberStatus = (
    value: EidosSyncStatus,
    options: { synced?: boolean } = {}
  ) => {
    const checkedAt = Date.now()
    const syncedAt =
      value.account.state === "signed-out"
        ? undefined
        : options.synced
          ? checkedAt
          : lastSyncedAtMs
    setStatus(value)
    setCheckedAtMs(checkedAt)
    setLastSyncedAtMs(syncedAt)
    writeSyncStatusSnapshot(cacheKey, {
      ...(readSyncStatusSnapshot(cacheKey) ?? {}),
      version: 1,
      status: value,
      checkedAtMs: checkedAt,
      ...(syncedAt ? { lastSyncedAtMs: syncedAt } : {}),
    })
  }

  const resetOperation = () => {
    setLoadError(null)
    setSyncResult(null)
    setSyncFailure(null)
    setSyncFailureTelemetry(null)
    setOperationTelemetry(null)
    setSyncProgress(null)
    setSyncProgressHistory([])
    setSyncElapsedMs(0)
    setRecoveryResult(null)
  }

  const showUnexpectedError = (
    cause: unknown,
    title: string,
    message: string
  ) => {
    console.error(title, cause)
    setLoadError({ kind: "unavailable", title, message })
  }

  const signIn = async () => {
    const revision = accountRevision.current
    const isCurrent = () => revision === accountRevision.current
    setBusy("sign-in")
    setLoadError(null)
    try {
      const signedIn = await window.eidosLite.beginSyncSignIn()
      // Account broadcasts already trigger a fresh load, including our own
      // successful sign-in. Never overwrite that load with an older response.
      if (!isCurrent()) return
      rememberStatus(signedIn)
      setSyncFailure(null)
      setSyncFailureTelemetry(null)
      await loadResources(signedIn, isCurrent)
    } catch (cause) {
      if (!isCurrent()) return
      showUnexpectedError(
        cause,
        "Sign-in did not finish",
        "No local files were changed. Try signing in again."
      )
    } finally {
      if (isCurrent()) setBusy(null)
    }
  }

  const signOut = async () => {
    const revision = accountRevision.current
    const isCurrent = () => revision === accountRevision.current
    clearSyncPasswords()
    setBusy("sign-out")
    setLoadError(null)
    try {
      const signedOut = await window.eidosLite.signOutSync()
      if (!isCurrent()) return
      clearSyncStatusSnapshots()
      setLastSyncedAtMs(undefined)
      rememberStatus(signedOut)
      setRepositories(null)
      setPreflight(null)
    } catch (cause) {
      if (!isCurrent()) return
      showUnexpectedError(
        cause,
        "Could not sign out",
        "Your local files are unaffected. Try again from Sync details."
      )
    } finally {
      if (isCurrent()) setBusy(null)
    }
  }

  const disconnectCloud = async () => {
    if (busy !== null) return
    setBusy("disconnect")
    try {
      const snapshot = await window.eidosLite.disconnectSync()
      if (!snapshot) return
      accountRevision.current += 1
      resetOperation()
      clearSyncPasswords()
      setDisconnected(true)
      const previousServer =
        status.provider === "custom"
          ? (status.serverId ??
            savedSyncServers.find(
              (server) => server.origin === status.serverOrigin
            )?.id)
          : undefined
      if (previousServer) {
        setInitialCustomServer(previousServer)
        setCustomSwitchFrom(undefined)
        setCustomSetup(true)
      }
      setLastSyncedAtMs(undefined)
      setSyncQueueStatus(null)
      const next: EidosSyncStatus = {
        ...status,
        remote: { state: "not-connected" },
        encryption: undefined,
        canEnable:
          status.account.state === "signed-in" &&
          status.entitlement.state === "read-write",
      }
      setStatus(next)
      writeSyncStatusSnapshot(cacheKey, {
        version: 1,
        status: next,
        checkedAtMs: Date.now(),
      })
      onSpaceChange?.(snapshot)
      setReloadKey((key) => key + 1)
    } catch (cause) {
      showUnexpectedError(
        cause,
        "Could not disconnect cloud sync",
        "Local files and Graft history are safe. Try disconnecting again."
      )
    } finally {
      setBusy(null)
    }
  }

  const enableSync = async () => {
    if (existingChoice === null) return
    if (
      !preflight ||
      !status.canEnable ||
      !encryptionSupported ||
      busy !== null ||
      preflight.blockerCount > 0 ||
      preflightChecking
    )
      return
    if (needsSetupPassword && !passwordReady) return
    const password =
      needsSetupPassword || (existingChoice && syncPassword)
        ? new TextEncoder().encode(syncPassword)
        : undefined
    const revision = accountRevision.current
    const isCurrent = () => revision === accountRevision.current
    clearSyncPasswords()
    resetOperation()
    setFailureContext("connect")
    setBusy("enable")
    try {
      const approval = {
        manifestId: preflight.manifestId,
        ...(existingChoice ? { existingRemote: existingChoice } : {}),
      }
      if (password && rememberUnlock && !existingChoice) {
        try {
          await window.eidosLite.saveDefaultSyncPassword({ password })
        } catch (cause) {
          if (!isCurrent()) return
          showUnexpectedError(
            cause,
            "Could not save the sync password",
            "Check this device's secure storage and try again."
          )
          return
        }
        if (!isCurrent()) return
        setDefaultConfigured(true)
      }
      const response =
        password && (!rememberUnlock || existingChoice)
          ? await window.eidosLite.enableSync(approval, {
              password,
              ...(existingChoice && rememberUnlock ? { remember: true } : {}),
            })
          : await window.eidosLite.enableSync(approval)
      if (!isCurrent()) return
      setOperationTelemetry(response.telemetry)
      if (response.ok) {
        if (response.status.remote.state !== "connected") return
        setDisconnected(false)
        rememberStatus(response.status, { synced: !existingChoice })
      } else {
        setSyncFailure(response.failure)
        setSyncFailureTelemetry(response.telemetry)
        setPreflightRefreshKey((current) => current + 1)
      }
    } catch (cause) {
      if (!isCurrent()) return
      showUnexpectedError(
        cause,
        "Could not connect this Space",
        "Nothing was removed locally. Recheck files and try again."
      )
    } finally {
      password?.fill(0)
      if (isCurrent()) setBusy(null)
    }
  }

  const cloneRepository = async (repository: EidosSyncRepository) => {
    if (busy !== null || (repository.encryption && !encryptionSupported)) return
    if (repository.encryption && !syncPassword && !defaultConfigured) return
    const password =
      repository.encryption && syncPassword
        ? new TextEncoder().encode(syncPassword)
        : undefined
    const revision = accountRevision.current
    const isCurrent = () => revision === accountRevision.current
    clearSyncPasswords()
    resetOperation()
    setSelectedRepository(repository)
    setFailureContext("clone")
    setBusy("clone")
    try {
      const response = password
        ? await window.eidosLite.cloneSyncRepository(
            repository.remoteUrl,
            repository.displayName,
            { password, ...(rememberUnlock ? { remember: true } : {}) }
          )
        : await window.eidosLite.cloneSyncRepository(
            repository.remoteUrl,
            repository.displayName
          )
      if (!isCurrent()) return
      setOperationTelemetry(response.telemetry)
      if (response.ok) {
        if (response.snapshot) {
          setLastSyncedAtMs(Date.now())
          onClone?.(response.snapshot)
        }
      } else {
        setSyncFailure(
          response.failure.code === "encryption-locked"
            ? {
                ...response.failure,
                title: "Could not unlock this Space",
                message:
                  "The sync password did not unlock this Space. Try the password used when Sync was enabled.",
              }
            : response.failure
        )
        setSyncFailureTelemetry(response.telemetry)
      }
    } catch (cause) {
      if (!isCurrent()) return
      showUnexpectedError(
        cause,
        "Could not open this synced Space",
        "No local Space was replaced. Choose the Space and try again."
      )
    } finally {
      password?.fill(0)
      if (isCurrent()) setBusy(null)
    }
  }

  const unlockSync = async () => {
    if (!syncPassword || busy !== null || !encryptionSupported) return
    const password = new TextEncoder().encode(syncPassword)
    const revision = accountRevision.current
    const isCurrent = () => revision === accountRevision.current
    clearSyncPasswords()
    setLoadError(null)
    setBusy("unlock")
    try {
      const unlocked = await window.eidosLite.unlockSync({
        password,
        ...(rememberUnlock ? { remember: true } : {}),
      })
      if (!isCurrent()) return
      rememberStatus(unlocked)
      setSyncFailure(null)
      const queue = await window.eidosLite.getSyncQueueStatus()
      if (isCurrent()) setSyncQueueStatus(queue)
    } catch (cause) {
      if (!isCurrent()) return
      showUnexpectedError(
        cause,
        "Could not unlock encrypted Sync",
        "Check your sync password and try again."
      )
    } finally {
      password.fill(0)
      if (isCurrent()) setBusy(null)
    }
  }

  const syncNow = async (action: EidosSyncAction = "fetch") => {
    const revision = accountRevision.current
    const isCurrent = () => revision === accountRevision.current
    setLastAction(action)
    resetOperation()
    setFailureContext("sync")
    setBusy("sync")
    try {
      const response = await window.eidosLite.runSync(action)
      if (!isCurrent()) return
      if (response.ok) {
        setSyncResult(response.result)
        onSpaceChange?.(response.result.snapshot)
        if (response.result.pulled) {
          await onFilesMaterialized?.(
            response.result.snapshot,
            response.result.materializedPaths ?? null
          )
        }
        const currentStatus = await window.eidosLite.getSyncStatus()
        if (!isCurrent()) return
        rememberStatus(currentStatus, {
          synced: response.result.state === "synced",
        })
        setPreflightRefreshKey((current) => current + 1)
      } else {
        setSyncFailure(response.failure)
        setSyncFailureTelemetry(response.telemetry)
      }
    } catch (cause) {
      if (!isCurrent()) return
      showUnexpectedError(
        cause,
        "Sync did not finish",
        "Your local files are safe. Check your connection and try again."
      )
    } finally {
      if (isCurrent()) setBusy(null)
    }
  }

  const recoverLocal = async () => {
    setBusy("recover-local")
    setLoadError(null)
    setRecoveryResult(null)
    try {
      setRecoveryResult(await window.eidosLite.copyLocalRecoverySpace())
    } catch (cause) {
      showUnexpectedError(
        cause,
        "Could not create the local copy",
        "The current Space was not changed. Choose a new location and try again."
      )
    } finally {
      setBusy(null)
    }
  }

  const recoverHosted = async () => {
    setBusy("recover-hosted")
    setLoadError(null)
    setRecoveryResult(null)
    try {
      setRecoveryResult(await window.eidosLite.cloneHostedRecoverySpace())
    } catch (cause) {
      showUnexpectedError(
        cause,
        "Could not create the cloud copy",
        "The current Space was not changed. Check your connection and try again."
      )
    } finally {
      setBusy(null)
    }
  }

  const openHelp = async (
    destination: "account" | "download" | "sync-access"
  ) => {
    setBusy("help")
    try {
      await window.eidosLite.openSyncHelp(destination)
    } catch (cause) {
      showUnexpectedError(
        cause,
        "Could not open this page",
        "Try again, or open eidos.space in your browser."
      )
    } finally {
      setBusy(null)
    }
  }

  const retryFailure = async () => {
    if (!syncFailure) return
    if (failureContext === "connect") await enableSync()
    else if (failureContext === "clone" && selectedRepository) {
      await cloneRepository(selectedRepository)
    } else if (syncFailure.code === "remote-conflict") {
      // A Remote ref race must re-fetch and reclassify before any upload.
      // Never replay the rejected push against the old expected head.
      await syncNow("fetch")
    } else await syncNow(lastAction)
  }

  const runFailureAction = async () => {
    if (!syncFailure) return
    if (syncFailure.action === "sign-in") {
      await signIn()
      return
    }
    if (syncFailure.action === "manage-account") {
      await openHelp("account")
      return
    }
    if (syncFailure.action === "update") {
      await openHelp("download")
      return
    }
    if (syncFailure.action === "clone-hosted") {
      if (mode === "clone") {
        setSyncFailure(null)
      } else {
        onRequestClone?.()
      }
      return
    }
    if (syncFailure.action === "review-local") {
      onReviewLocal?.()
      return
    }
    setSyncFailure(null)
    setSyncFailureTelemetry(null)
  }

  const runTelemetry =
    syncResult?.telemetry ?? syncFailureTelemetry ?? operationTelemetry
  const visiblePhases = runTelemetry
    ? runTelemetry.phases
    : syncProgressHistory.map((progress) => ({
        phase: progress.phase,
        detail: progress.detail,
        durationMs:
          progress.state === "active"
            ? Math.max(0, Date.now() - progress.phaseStartedAtMs)
            : 0,
      }))
  const cachedSetupUsable = Boolean(
    initialSnapshot &&
    status.remote.state === "not-connected" &&
    !hasCloudConnection &&
    !initialSyncHistory
  )
  const overview = syncOverview({
    mode,
    loadError,
    status,
    queue: syncQueueStatus,
    progress: syncProgress,
    result: syncResult,
    failure: syncFailure,
    hasUncheckpointedChanges,
    selectedRepository,
    checking: checking && !cachedSetupUsable,
    hasCachedAccount:
      initialSnapshot !== null ||
      initialAccountContext?.account.state === "signed-in",
    syncHistory,
  })
  const accountName =
    status.provider === "custom"
      ? (status.serverName ?? t("Custom server"))
      : (status.account.user?.email ??
        status.account.user?.name ??
        t(status.account.state === "signed-in" ? "Signed in" : "Signed out"))
  const storage = syncStorageUsage(status)
  const storageState = storage ? syncStorageState(storage) : "normal"
  const storageNeedsAttention = storageState !== "normal"
  const showSyncedDetails =
    syncHistory?.state === "up_to_date" &&
    !syncFailure &&
    !loadError &&
    !encryptionLocked &&
    !mergeActive &&
    busy === null &&
    (status.provider === "custom" || status.entitlement.state === "read-write")
  const storageBlocksCurrentUpload =
    status.entitlement.state === "read-write" &&
    storage !== null &&
    (storageState === "over" ||
      (storageState === "full" && storage.usedBytes >= storage.quotaBytes)) &&
    (storage.reservedBytes > 0 || syncHistory?.state === "ahead")
  const operationsBlocked =
    loadError !== null || (checking && initialSnapshot === null)
  const spaceStatusPending =
    checking &&
    !cachedSetupUsable &&
    (hasCloudConnection || status.account.state === "signed-in") &&
    (initialSnapshot === null || status.remote.state === "not-connected")
  const unlockControls =
    encryptionSupported &&
    (status.account.state === "signed-in" || status.provider === "custom") &&
    mode === "enable" &&
    encryptionLocked ? (
      <div ref={passwordFields} className="sync-password-form">
        <label>
          {t("Sync password")}
          <input
            type="password"
            autoComplete="current-password"
            required
            value={syncPassword}
            onChange={(event) => setSyncPassword(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && syncPassword && busy === null) {
                event.preventDefault()
                void unlockSync()
              }
            }}
            disabled={busy !== null}
          />
        </label>
        <p className="sync-password-note">
          {t(
            rememberUnlock
              ? "Saved securely on this device so Sync can resume next time."
              : "Enter the password again after restarting."
          )}
        </p>
        <button
          type="button"
          className="primary-action"
          disabled={busy !== null || !syncPassword}
          onClick={() => void unlockSync()}
        >
          {t(busy === "unlock" ? "Unlocking Sync…" : "Unlock Sync")}
        </button>
      </div>
    ) : null
  const passwordError =
    status.account.state === "signed-in" &&
    status.encryption?.rememberError &&
    mode === "enable" ? (
      <p className="sync-caption" role="alert">
        {t(status.encryption.rememberError)}
      </p>
    ) : null
  const unsupportedEncryption =
    !encryptionSupported && encryptionLocked ? (
      <p className="sync-caption" role="status">
        {t(
          "Encrypted cloud sync is not available on this platform yet. Your local files remain available."
        )}
      </p>
    ) : null
  const disconnectControl =
    mode === "enable" &&
    !disconnected &&
    (hasCloudConnection ||
      status.remote.state === "connected" ||
      initialSyncHistory ||
      syncFailure?.code === "remote-already-configured") ? (
      <button
        type="button"
        className="sync-inspector-link"
        data-sync-disconnect
        disabled={busy !== null || mergeActive}
        onClick={() => void disconnectCloud()}
      >
        {t(busy === "disconnect" ? "Disconnecting…" : "Disconnect cloud sync")}
      </button>
    ) : null
  const renderInspector = (
    setupContent?: ReactNode,
    setupFooter?: ReactNode
  ) => {
    return (
      <SyncInspector
        spaceKey={cacheKey}
        setupContent={setupContent}
        setupFooter={setupFooter}
        serverName={
          spaceStatusPending
            ? t("Checking…")
            : status.provider === "custom"
              ? (status.serverName ?? t("Custom server"))
              : "Eidos Sync"
        }
        unlockContent={
          !setupContent &&
          (unlockControls || passwordError || unsupportedEncryption) ? (
            <>
              {unlockControls}
              {passwordError}
              {unsupportedEncryption}
            </>
          ) : undefined
        }
        connectionActions={disconnectControl}
        connectionDetails={
          <div className="sync-inspector-details">
            <details
              className="sync-section sync-about"
              open={showSyncedDetails || undefined}
            >
              <summary className="sync-section-summary">
                <span className="sync-section-label">{t("Connection")}</span>
                <span className="sync-section-value">
                  {status.provider === "custom"
                    ? (status.serverName ?? t("Custom server"))
                    : "Eidos Sync"}
                </span>
                <ChevronRight
                  className="sync-section-caret"
                  aria-hidden="true"
                />
              </summary>
              <div className="sync-section-body">
                <dl className="sync-kv">
                  {status.provider === "custom" ? (
                    <div>
                      <dt>{t("Server address")}</dt>
                      <dd>{status.serverOrigin}</dd>
                    </div>
                  ) : (
                    <>
                      <div>
                        <dt>{t("Account")}</dt>
                        <dd>{accountName}</dd>
                      </div>
                      <div>
                        <dt>{t("Access")}</dt>
                        <dd>
                          {t(
                            status.entitlement.state === "read-write"
                              ? "Read and write"
                              : accessLabel(status)
                          )}
                        </dd>
                      </div>
                    </>
                  )}
                  <div>
                    <dt>{t("Cloud")}</dt>
                    <dd
                      className={
                        status.remote.state === "connected"
                          ? "sync-connected"
                          : undefined
                      }
                    >
                      {t(
                        status.remote.state === "connected"
                          ? "Connected"
                          : "Not connected"
                      )}
                    </dd>
                  </div>
                  {status.encryption ? (
                    <div>
                      <dt>{t("Encryption")}</dt>
                      <dd>
                        {t(
                          status.encryption.state === "unlocked"
                            ? "End-to-end · unlocked"
                            : "End-to-end · locked"
                        )}
                      </dd>
                    </div>
                  ) : null}
                </dl>
                {status.remote.state === "connected" && status.remote.url ? (
                  <button
                    type="button"
                    className="sync-text-action"
                    disabled={busy !== null || mergeActive}
                    onClick={() => {
                      setInitialCustomServer(undefined)
                      setCustomSwitchFrom(status.remote.url)
                      setCustomSetup(true)
                    }}
                  >
                    {t("Switch server")}
                  </button>
                ) : null}
              </div>
            </details>
            {status.provider !== "custom" ? (
              <SyncStorageSection
                defaultOpen={showSyncedDetails}
                storage={storage}
                storageState={storageState}
                spaceBytes={preflight?.totalBytes ?? spaceBytes}
                spaceSizeState={spaceSizeState}
                managing={busy === "help"}
                onManageStorage={
                  storageNeedsAttention || storageBlocksCurrentUpload
                    ? () => void openHelp("account")
                    : undefined
                }
              />
            ) : null}
          </div>
        }
        account={({ buttonRef, expanded, onToggle }) => (
          <button
            ref={buttonRef}
            className="sync-account-meter"
            data-storage-state={storageState}
            onClick={onToggle}
            aria-label={`${t("Account menu")}: ${accountName}`}
            aria-expanded={expanded}
            title={
              storage
                ? `${accountName}\n${formatBytes(storage.usedBytes)} / ${formatBytes(storage.quotaBytes)}${storage.reservedBytes ? ` (+${formatBytes(storage.reservedBytes)})` : ""}`
                : accountName
            }
          >
            {storage ? (
              <span
                className="sync-account-meter-fill"
                role="meter"
                aria-label={t("Cloud storage")}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={Math.min(
                  100,
                  Math.max(
                    0,
                    storage.quotaBytes > 0
                      ? ((storage.usedBytes + storage.reservedBytes) /
                          storage.quotaBytes) *
                          100
                      : 100
                  )
                )}
                aria-valuetext={`${formatBytes(storage.usedBytes)} / ${formatBytes(storage.quotaBytes)}`}
                style={{
                  width: `${Math.min(100, Math.max(0, storage.quotaBytes > 0 ? ((storage.usedBytes + storage.reservedBytes) / storage.quotaBytes) * 100 : 100))}%`,
                }}
              />
            ) : null}
            <MoreHorizontal className="sync-account-icon" aria-hidden="true" />
          </button>
        )}
        state={{
          history: syncHistory,
          dirty: hasUncheckpointedChanges,
          busy: busy !== null,
          syncing: busy === "sync",
          checking: spaceStatusPending || refreshingSpace,
          progress: syncProgress,
          failure:
            syncFailure ??
            (loadError
              ? {
                  code:
                    loadError.kind === "offline"
                      ? "offline"
                      : "authentication-required",
                  state:
                    loadError.kind === "offline"
                      ? "offline"
                      : "needs-attention",
                  title: loadError.title,
                  message: loadError.message,
                  action: "retry-now",
                  actionLabel: "Try again",
                  retryable: true,
                  localSafe: true,
                }
              : null),
          readOnly:
            !spaceStatusPending &&
            status.provider !== "custom" &&
            status.entitlement.state !== "read-write",
          storageBlocked: storageBlocksCurrentUpload,
          encryptionLocked,
        }}
        onClose={onClose}
        onAction={(action) => void syncNow(action)}
        onReview={onReviewLocal}
        onAccount={() => void openHelp("account")}
        onRetry={() => {
          if (loadError) setReloadKey((key) => key + 1)
          else if (syncFailure?.action === "retry-now") void retryFailure()
          else if (syncFailure?.action === "work-locally") onClose()
          else void runFailureAction()
        }}
        onMergeStatusChange={onMergeStatusChange}
        mergeStatus={mergeStatus}
        onReviewMerge={onReviewMerge}
        onSpaceChange={onSpaceChange}
        onFilesMaterialized={onFilesMaterialized}
        onLocalRecovery={() => void recoverLocal()}
        onRemoteRecovery={() => void recoverHosted()}
      />
    )
  }
  if (customSetup && mode === "enable") {
    return renderInspector(
      <CustomSyncSetup
        progress={syncProgress}
        switchFrom={customSwitchFrom}
        switchFromOfficial={status.provider !== "custom"}
        initialServerId={initialCustomServer}
        footerTarget={variant === "inspector" ? customFooterTarget : undefined}
        onBack={() => {
          setCustomSetup(false)
          setCustomSwitchFrom(undefined)
          setInitialCustomServer(undefined)
        }}
        onConnected={(next, initialPush) => {
          setDisconnected(false)
          rememberStatus(next, { synced: initialPush })
          setCustomSetup(false)
          setCustomSwitchFrom(undefined)
          setInitialCustomServer(undefined)
          void window.eidosLite
            .getSpace()
            .then((snapshot) => {
              if (snapshot) onSpaceChange?.(snapshot)
            })
            .catch((cause) =>
              console.error("Could not refresh Space after connecting", cause)
            )
        }}
      />,
      variant === "inspector" ? <div ref={setCustomFooterTarget} /> : undefined
    )
  }
  if (
    variant === "inspector" &&
    mode === "enable" &&
    (status.remote.state === "connected" ||
      (spaceStatusPending && hasCloudConnection) ||
      (!disconnected && initialSyncHistory) ||
      mergeStatus?.state === "merging")
  ) {
    return renderInspector()
  }
  if (shouldRenderSyncAccessGate(status) && mergeStatus?.state !== "merging") {
    return (
      <SyncAccessGate
        key={cacheKey}
        mode={mode}
        variant={variant}
        platform={platform}
        environment={status.environment}
        accountState={status.account.state}
        busy={busy}
        checking={checking}
        accountPending={
          checking && initialSnapshot === null && loadError === null
        }
        loadError={loadError}
        servers={savedSyncServers}
        connectionActions={disconnectControl}
        onClose={onClose}
        onSignIn={() => void signIn()}
        onCustom={(serverId) => {
          setInitialCustomServer(serverId)
          setCustomSwitchFrom(undefined)
          setCustomSetup(true)
        }}
        onManageAccess={() => void openHelp("sync-access")}
        onCheckAgain={() => {
          setLoadError(null)
          setReloadKey((current) => current + 1)
        }}
      />
    )
  }

  const signedIn = status.account.state === "signed-in"
  const connectionSetup =
    mode === "enable" && signedIn && status.remote.state === "not-connected"
  const stagedPassword = variant === "inspector" && needsSetupPassword
  const showingPasswordStep = connectionSetup && stagedPassword && passwordStep
  const setupIntroduction =
    connectionSetup &&
    !showingPasswordStep &&
    !syncFailure &&
    !loadError &&
    !spaceStatusPending &&
    busy !== "enable" &&
    syncProgress?.state !== "active"
  const connectionFooter =
    connectionSetup && !syncFailure && !loadError && !spaceStatusPending ? (
      <div className="sync-connection-actions">
        {!encryptionSupported ||
        preflight?.blockerCount ||
        existingChoice === null ||
        (needsSetupPassword &&
          (!stagedPassword || passwordStep) &&
          !passwordReady) ? (
          <p className="sync-setup-note" role="status">
            {t(
              !encryptionSupported
                ? "Encrypted cloud sync is not available on this platform yet. Your local files remain available."
                : preflight?.blockerCount
                  ? "Resolve blocked files before enabling Sync."
                  : existingChoice === null
                    ? "Choose a remote Space"
                    : needsSetupPassword &&
                        (!stagedPassword || passwordStep) &&
                        !passwordReady
                      ? existingChoice
                        ? "Enter the sync password used for this Space."
                        : "Enter matching sync passwords to continue."
                      : ""
            )}
          </p>
        ) : null}
        {status.canEnable || !encryptionSupported ? (
          <button
            type="button"
            className="primary-action sync-enable"
            data-sync-enable
            disabled={
              existingChoice === null ||
              busy !== null ||
              !encryptionSupported ||
              operationsBlocked ||
              !preflight ||
              preflightChecking ||
              preflight.blockerCount > 0 ||
              (needsSetupPassword &&
                (!stagedPassword || passwordStep) &&
                !passwordReady)
            }
            onClick={() => {
              if (stagedPassword && !passwordStep) setPasswordStep(true)
              else void enableSync()
            }}
          >
            {busy === "enable" ? <LoaderCircle className="spin" /> : null}
            {t(
              busy === "enable"
                ? "Connecting this Space…"
                : existingChoice
                  ? "Review connection"
                  : "Connect"
            )}
          </button>
        ) : (
          <button
            type="button"
            className="primary-action"
            disabled={busy !== null || operationsBlocked}
            onClick={() => void openHelp("account")}
          >
            <UserRound /> {t("Manage account")}
          </button>
        )}
        {!setupIntroduction || variant !== "inspector" ? (
          <button
            type="button"
            className="sync-text-action"
            disabled={preflightChecking || busy !== null}
            onClick={() => {
              if (showingPasswordStep) {
                clearSyncPasswords()
                setPasswordStep(false)
              } else setPreflightRefreshKey((current) => current + 1)
            }}
          >
            {t(showingPasswordStep ? "Back" : "Recheck files")}
          </button>
        ) : null}
      </div>
    ) : null
  const heroMeta =
    signedIn &&
    (mode === "clone" ? repositoriesCheckedAtMs : syncHistory?.checkedAtMs) &&
    !syncFailure &&
    syncProgress?.state !== "active"
      ? `${mode === "clone" ? "List updated" : "Last checked"} ${formatRelativeTime(
          mode === "clone"
            ? (repositoriesCheckedAtMs ?? 0)
            : (syncHistory?.checkedAtMs ?? 0)
        )}`
      : null
  const direction =
    mode === "enable" &&
    signedIn &&
    status.remote.state === "connected" &&
    syncProgress?.state !== "active"
      ? syncDirection(syncHistory)
      : null

  const setupPasswordFields = (
    <div
      ref={passwordFields}
      className="sync-password-form"
      data-sync-password-setup
    >
      {!showingPasswordStep ? (
        <p className="sync-password-note">
          {t(
            mode === "enable" && !existingChoice
              ? "Set a sync password. Use it on your other devices."
              : "Enter the sync password used for this Space."
          )}
        </p>
      ) : null}
      <label>
        {t("Sync password")}
        <input
          type="password"
          autoComplete={
            mode === "enable" && !existingChoice
              ? "new-password"
              : "current-password"
          }
          required
          value={syncPassword}
          onChange={(event) => setSyncPassword(event.target.value)}
          onKeyDown={(event) => {
            if (
              mode === "clone" &&
              event.key === "Enter" &&
              syncPassword &&
              selectedRepository &&
              busy === null
            ) {
              event.preventDefault()
              void cloneRepository(selectedRepository)
            }
          }}
          disabled={busy !== null}
        />
      </label>
      {mode === "enable" && !existingChoice ? (
        <label>
          {t("Confirm sync password")}
          <input
            type="password"
            autoComplete="new-password"
            required
            aria-invalid={passwordsMismatch || undefined}
            aria-describedby={
              passwordsMismatch ? confirmationErrorId : undefined
            }
            value={confirmPassword}
            onChange={(event) => setConfirmPassword(event.target.value)}
            onKeyDown={(event) => {
              if (
                event.key === "Enter" &&
                syncPassword &&
                syncPassword === confirmPassword &&
                busy === null &&
                !operationsBlocked &&
                preflight &&
                !preflightChecking &&
                preflight.blockerCount === 0
              ) {
                event.preventDefault()
                void enableSync()
              }
            }}
            disabled={busy !== null}
          />
        </label>
      ) : null}
      {mode === "enable" && !existingChoice && passwordsMismatch ? (
        <p
          className="sync-password-note"
          id={confirmationErrorId}
          role="status"
        >
          {t("The passwords do not match.")}
        </p>
      ) : null}
      {status.deviceUnlockAvailable ? (
        <label className="sync-remember-password">
          <input
            type="checkbox"
            checked={rememberPassword}
            onChange={(event) => setRememberPassword(event.target.checked)}
            disabled={busy !== null}
          />
          {t("Remember this Space's sync password on this computer")}
        </label>
      ) : null}
      <p className="sync-password-note">
        {t(
          rememberUnlock
            ? "Saved securely on this device. Keep a copy: Eidos cannot recover this password."
            : "Enter the password again after restarting."
        )}
      </p>
      {mode === "enable" && !existingChoice && rememberUnlock ? (
        <p className="sync-password-note">
          {t(
            "One sync password for new Spaces. Each Space keeps its own encryption key."
          )}
        </p>
      ) : null}
      {mode === "clone" &&
      syncFailure?.code === "encryption-locked" &&
      selectedRepository ? (
        <div className="sync-actions">
          <button
            type="button"
            className="primary-action"
            disabled={busy !== null || !syncPassword}
            onClick={() => void cloneRepository(selectedRepository)}
          >
            {t("Open Space")}
          </button>
          <button
            type="button"
            className="sync-text-action"
            disabled={busy !== null}
            onClick={() => {
              resetOperation()
              setSelectedRepository(null)
              clearSyncPasswords()
            }}
          >
            {t("Choose another Space")}
          </button>
        </div>
      ) : null}
    </div>
  )
  const setupContent =
    syncProgress?.state === "active" &&
    syncProgress.operation === "connect" &&
    busy === "enable" ? (
      <div className="sync-dialog-body">
        <SyncConnectProgress
          progress={syncProgress}
          serverName={
            status.provider === "custom"
              ? (status.serverName ?? t("Custom server"))
              : "Eidos Sync"
          }
        />
      </div>
    ) : (
      <div
        className="sync-dialog-body"
        data-sync-tone={overview.tone}
        data-sync-password-step={showingPasswordStep ? "true" : undefined}
        data-sync-connection-setup={connectionSetup ? "true" : undefined}
        data-sync-introduction={setupIntroduction ? "true" : undefined}
      >
        {!setupIntroduction ? (
          <section
            className="sync-hero"
            data-sync-overview={overview.tone}
            data-sync-queue-state={syncQueueStatus?.state ?? "idle"}
            {...(syncFailure
              ? {
                  "data-sync-failure": syncFailure.code,
                  "data-sync-failure-state": syncFailure.state,
                  "data-sync-failure-action": syncFailure.action,
                  "data-sync-local-safe": "true",
                }
              : {})}
            aria-live="polite"
          >
            <span className="sync-hero-icon" aria-hidden="true">
              {showingPasswordStep ? (
                <LockKeyhole />
              ) : (
                <overview.icon className={overview.spin ? "spin" : undefined} />
              )}
            </span>
            <div className="sync-hero-copy">
              <h2>
                {t(
                  showingPasswordStep
                    ? "Set a sync password"
                    : setupIntroduction
                      ? hasCloudConnection && !disconnected
                        ? "Sync setup is incomplete"
                        : "Sync is off"
                      : overview.title
                )}
              </h2>
              {overview.message &&
              !(setupIntroduction && hasCloudConnection && !disconnected) ? (
                <p>
                  {t(
                    showingPasswordStep
                      ? "This Space is encrypted end to end. The password is never sent to the server."
                      : setupIntroduction
                        ? hasCloudConnection && !disconnected
                          ? "Continue connecting this Space, or disconnect its unfinished setup in the Sync menu."
                          : "Connect to keep saved versions available on other devices."
                        : overview.message
                  )}
                </p>
              ) : null}
              {direction ? (
                <span className="sync-direction">
                  {direction.upload > 0 ? (
                    <span
                      className="sync-direction-item"
                      data-sync-direction="upload"
                    >
                      <ArrowUp /> {direction.upload} to upload
                    </span>
                  ) : null}
                  {direction.download > 0 ? (
                    <span
                      className="sync-direction-item"
                      data-sync-direction="download"
                    >
                      <ArrowDown /> {direction.download} to download
                    </span>
                  ) : null}
                </span>
              ) : null}
              {heroMeta ? (
                <small className="sync-hero-meta">{heroMeta}</small>
              ) : null}
              {syncFailure ? (
                <small className="sync-local-safe">
                  <HardDrive /> {t("Local files safe")}
                </small>
              ) : null}
            </div>
          </section>
        ) : null}

        {setupIntroduction ? (
          <SyncServerSelect
            value="official"
            onManageServers={() =>
              void window.eidosLite.openSettingsDestination("account-sync")
            }
            onChange={(value) => {
              if (value !== "official") {
                setExistingChoice(undefined)
                setCustomSwitchFrom(undefined)
                setInitialCustomServer(value)
                setCustomSetup(true)
              }
            }}
          >
            <option value="official">Eidos Sync</option>
            {savedSyncServers.map((server) => (
              <option value={server.id} key={server.id}>
                {server.name}
              </option>
            ))}
          </SyncServerSelect>
        ) : null}

        {status.entitlement.state === "read-only" ? (
          <div
            className="sync-readonly-notice"
            data-sync-readonly
            role="status"
          >
            <AlertTriangle aria-hidden="true" />
            <div>
              <strong>{t("Sync writes are paused")}</strong>
              <p>
                {t(
                  "Your Sync plan is read-only or expired. Downloads and exports still work; renew to upload saved versions again."
                )}
              </p>
            </div>
            <button
              type="button"
              className="primary-action"
              disabled={busy !== null}
              onClick={() => void openHelp("account")}
            >
              <UserRound /> {t("Manage Sync access")}
            </button>
          </div>
        ) : null}

        {loadError ? (
          <div className="sync-actions">
            <button
              type="button"
              className="primary-action"
              onClick={() =>
                loadError.kind === "session-expired" ||
                status.account.state === "signed-out"
                  ? void signIn()
                  : setReloadKey((current) => current + 1)
              }
              disabled={busy !== null}
            >
              {loadError.kind === "session-expired" ||
              status.account.state === "signed-out" ? (
                <LogIn />
              ) : (
                <RefreshCw />
              )}
              {t(
                loadError.kind === "session-expired"
                  ? "Sign in again"
                  : status.account.state === "signed-out"
                    ? "Sign in"
                    : "Try again"
              )}
            </button>
          </div>
        ) : null}

        {syncFailure &&
        !loadError &&
        syncFailure.code !== "encryption-locked" ? (
          <div className="sync-actions">
            {syncFailure.code === "remote-already-configured" ? (
              <button
                type="button"
                className="secondary-action"
                onClick={onClose}
              >
                {t(syncFailure.actionLabel)}
              </button>
            ) : (
              <>
                {syncFailure.action !== "retry-now" ? (
                  <button
                    type="button"
                    className="primary-action"
                    data-sync-failure-primary-action
                    disabled={
                      busy !== null ||
                      (syncFailure.action === "clone-hosted" &&
                        mode !== "clone" &&
                        !onRequestClone) ||
                      (syncFailure.action === "review-local" && !onReviewLocal)
                    }
                    onClick={() =>
                      syncFailure.action === "work-locally"
                        ? onClose()
                        : void runFailureAction()
                    }
                  >
                    {busy === "help" ? (
                      <LoaderCircle className="spin" />
                    ) : (
                      <FailureActionIcon action={syncFailure.action} />
                    )}
                    {syncFailure.actionLabel}
                  </button>
                ) : null}
                {syncFailure.retryable ? (
                  <button
                    type="button"
                    className={
                      syncFailure.action !== "retry-now" &&
                      syncFailure.action !== "work-locally"
                        ? "secondary-action"
                        : "primary-action"
                    }
                    data-sync-failure-retry
                    {...(syncFailure.action === "retry-now" ||
                    syncFailure.action === "work-locally"
                      ? { "data-sync-failure-primary-action": "" }
                      : {})}
                    disabled={busy !== null}
                    onClick={() => void retryFailure()}
                  >
                    {busy === "sync" ||
                    busy === "enable" ||
                    busy === "clone" ? (
                      <LoaderCircle className="spin" />
                    ) : (
                      <RefreshCw />
                    )}
                    Try again
                  </button>
                ) : null}
                {mode === "enable" &&
                (syncFailure.action === "manage-account" ||
                  syncFailure.code === "remote-persistence-failed") ? (
                  <button
                    type="button"
                    className="secondary-action"
                    data-sync-check-remote
                    disabled={busy !== null}
                    onClick={() => void syncNow("fetch")}
                  >
                    <RefreshCw /> Check remote updates
                  </button>
                ) : null}
              </>
            )}
          </div>
        ) : null}

        {syncProgress?.state === "active" ? (
          <>
            <OperationProgress
              progress={syncProgress}
              elapsedMs={syncElapsedMs}
            />
            <div className="sync-actions">
              <button
                type="button"
                className="secondary-action sync-keep-working"
                data-sync-keep-working
                onClick={onClose}
              >
                {mode === "clone" ? "Continue in background" : "Keep working"}
              </button>
            </div>
          </>
        ) : null}

        {unlockControls}
        {mode === "enable" &&
        signedIn &&
        !syncFailure &&
        !loadError &&
        !spaceStatusPending &&
        status.remote.state === "not-connected" &&
        setupIntroduction &&
        status.canEnable ? (
          <ExistingSyncSpacePicker
            choice={existingChoice}
            onChange={setExistingChoice}
            disabled={busy !== null}
          />
        ) : null}
        {encryptionSupported &&
        signedIn &&
        mode === "enable" &&
        !status.encryption &&
        (!stagedPassword || passwordStep) &&
        status.remote.state === "not-connected" ? (
          <div className="sync-setup-security">
            {!showingPasswordStep && !setupIntroduction ? (
              <p>
                <ShieldCheck aria-hidden="true" />
                {t("End-to-end encrypted")}
              </p>
            ) : null}
            {needsSetupPassword ? (
              setupPasswordFields
            ) : existingChoice ? (
              <details
                className="sync-more sync-clone-password"
                onToggle={(event) => {
                  if (!event.currentTarget.open) clearSyncPasswords()
                }}
              >
                <summary>{t("Enter a different sync password")}</summary>
                {setupPasswordFields}
              </details>
            ) : null}
          </div>
        ) : null}
        {encryptionSupported &&
        signedIn &&
        mode === "clone" &&
        repositories?.repositories.some(
          (repository) => repository.encryption
        ) ? (
          needsSetupPassword || syncFailure?.code === "encryption-locked" ? (
            setupPasswordFields
          ) : (
            <details
              className="sync-more sync-clone-password"
              onToggle={(event) => {
                if (!event.currentTarget.open) clearSyncPasswords()
              }}
            >
              <summary>
                <ChevronRight />
                {t("Enter a different sync password")}
              </summary>
              {setupPasswordFields}
            </details>
          )
        ) : null}
        {passwordError}
        {!encryptionSupported &&
        signedIn &&
        ((mode === "enable" && encryptionLocked) ||
          (mode === "clone" &&
            repositories?.repositories.some(
              (repository) => repository.encryption
            ))) ? (
          <p className="sync-caption" role="status">
            {t(
              "Encrypted cloud sync is not available on this platform yet. Your local files remain available."
            )}
          </p>
        ) : null}
        {!syncFailure && !loadError && !spaceStatusPending ? (
          <>
            {!signedIn ? (
              <div className="sync-actions">
                <button
                  type="button"
                  className="primary-action sync-sign-in"
                  data-sync-sign-in
                  disabled={busy !== null || checking}
                  onClick={() => void signIn()}
                >
                  {busy === "sign-in" ? (
                    <LoaderCircle className="spin" />
                  ) : (
                    <LogIn />
                  )}
                  {busy === "sign-in"
                    ? "Waiting for your browser…"
                    : "Sign in to continue"}
                </button>
              </div>
            ) : null}

            {mode === "enable" &&
            signedIn &&
            status.remote.state === "not-connected" ? (
              <>
                {status.canEnable && !showingPasswordStep ? (
                  <SyncFileScope
                    preflight={preflight}
                    onRefresh={() =>
                      setPreflightRefreshKey((current) => current + 1)
                    }
                    refreshing={preflightChecking}
                    compact={setupIntroduction && variant === "inspector"}
                  />
                ) : null}
                {setupIntroduction &&
                encryptionSupported &&
                !status.encryption ? (
                  <p className="sync-setup-encrypted">
                    <ShieldCheck aria-hidden="true" />
                    {t("End-to-end encrypted")}
                  </p>
                ) : null}
                {setupIntroduction && variant === "inspector"
                  ? null
                  : connectionFooter}
                {showingPasswordStep ? (
                  <div className="sync-password-connection-details">
                    <dl className="sync-kv">
                      <div>
                        <dt>{t("Server")}</dt>
                        <dd>Eidos Sync</dd>
                      </div>
                      <div>
                        <dt>{t("Encryption")}</dt>
                        <dd>{t("End-to-end encrypted")}</dd>
                      </div>
                    </dl>
                    <p>
                      {t("Use the same sync password on your other devices.")}
                    </p>
                  </div>
                ) : null}
              </>
            ) : null}

            {mode === "enable" &&
            signedIn &&
            status.remote.state === "connected" ? (
              <div className="sync-actions sync-explicit-actions">
                <button
                  type="button"
                  className="secondary-action sync-check-remote"
                  data-sync-run
                  disabled={busy !== null || operationsBlocked}
                  title="Fetch remote history without changing local files."
                  onClick={() => void syncNow("fetch")}
                >
                  <RefreshCw /> Check remote updates
                </button>
                <button
                  type="button"
                  className={
                    syncHistory?.state === "behind"
                      ? "primary-action"
                      : "secondary-action"
                  }
                  data-sync-pull
                  hidden={!syncHistory?.behind}
                  disabled={
                    busy !== null ||
                    operationsBlocked ||
                    hasUncheckpointedChanges ||
                    !syncHistory?.behind ||
                    mergeActive
                  }
                  title="Receive remote versions. Review and save local changes first."
                  onClick={() => void syncNow("pull")}
                >
                  <CloudDownload /> Receive updates
                </button>
                <button
                  type="button"
                  className={
                    syncHistory?.state === "ahead"
                      ? "primary-action"
                      : "secondary-action"
                  }
                  data-sync-push
                  hidden={
                    !syncHistory?.ahead ||
                    !!syncHistory.behind ||
                    status.entitlement.state !== "read-write" ||
                    storageBlocksCurrentUpload
                  }
                  disabled={
                    busy !== null ||
                    operationsBlocked ||
                    storageBlocksCurrentUpload ||
                    status.entitlement.state !== "read-write" ||
                    !syncHistory?.ahead ||
                    !!syncHistory.behind
                  }
                  title="Upload saved versions only. Local file changes will not be saved as a version."
                  onClick={() => void syncNow("push")}
                >
                  <CloudUpload /> Upload versions
                </button>
                {hasUncheckpointedChanges ? (
                  <button
                    type="button"
                    className={
                      syncHistory?.behind
                        ? "primary-action"
                        : "secondary-action"
                    }
                    data-sync-review-local
                    disabled={
                      busy !== null || operationsBlocked || !onReviewLocal
                    }
                    onClick={onReviewLocal}
                  >
                    <FileWarning /> Review changes
                  </button>
                ) : null}
                {storageBlocksCurrentUpload ? (
                  <button
                    type="button"
                    className="primary-action"
                    data-sync-manage-storage
                    disabled={busy !== null}
                    onClick={() => void openHelp("account")}
                  >
                    <UserRound /> Manage storage
                  </button>
                ) : null}
              </div>
            ) : null}

            {mode === "clone" && signedIn && status.canClone ? (
              <RepositoryPicker
                repositories={repositories}
                busy={busy}
                disabled={operationsBlocked}
                canUnlockEncrypted={
                  encryptionSupported &&
                  (Boolean(syncPassword) || defaultConfigured)
                }
                encryptionSupported={encryptionSupported}
                selectedRepository={selectedRepository}
                onSelect={(repository) => void cloneRepository(repository)}
              />
            ) : null}
          </>
        ) : null}

        {mode === "enable" &&
        signedIn &&
        status.remote.state === "connected" ? (
          <details className="sync-more" data-sync-version-summary>
            <summary>
              <ChevronRight /> Version details
            </summary>
            <p className="sync-caption">
              {hasUncheckpointedChanges
                ? "Local file changes have not been saved as a version."
                : "No local file changes waiting to be saved."}
            </p>
            <div className="sync-stat-grid">
              <div>
                <strong>
                  {syncHistory && syncHistory.state !== "unknown"
                    ? syncHistory.ahead
                    : "—"}
                </strong>
                <span>Versions to upload</span>
              </div>
              <div>
                <strong>
                  {syncHistory?.checkedAtMs && syncHistory.state !== "unknown"
                    ? syncHistory.behind
                    : "—"}
                </strong>
                <span>Versions to receive</span>
              </div>
            </div>
            <p className="sync-caption">
              {syncHistory?.checkedAtMs ? (
                <>
                  <span>Last checked</span>:{" "}
                  {new Date(syncHistory.checkedAtMs).toLocaleString()}
                </>
              ) : (
                "Remote history has not been checked."
              )}
            </p>
            {syncHistory?.state === "diverged" ? (
              <p className="sync-caption">
                Receive and merge remote updates below before uploading local
                versions.
              </p>
            ) : null}
          </details>
        ) : null}

        {(syncResult?.state === "conflict" ||
          syncHistory?.state === "diverged") &&
        status.remote.state === "connected" ? (
          <SyncMergeWorkspace
            onStatusChange={(merge) => {
              setMergeActive(merge.state === "merging")
              onMergeStatusChange?.(merge)
            }}
            onReviewMerge={onReviewMerge}
            onSpaceChange={onSpaceChange}
          />
        ) : null}

        {syncResult?.state === "conflict" ||
        syncHistory?.state === "diverged" ? (
          <details className="sync-more sync-section" data-sync-recovery>
            <summary>
              <ChevronRight /> Recovery copies
            </summary>
            <p className="sync-caption">
              {mergeActive
                ? "Abort the active merge before creating Recovery Spaces."
                : "These copies will not merge or overwrite either side."}
            </p>
            <div className="sync-stat-grid">
              <div>
                <strong data-sync-local-ahead>
                  {syncResult?.ahead ?? syncHistory?.ahead ?? 0}
                </strong>
                <span>Local-only updates</span>
              </div>
              <div>
                <strong data-sync-hosted-ahead>
                  {syncResult?.behind ?? syncHistory?.behind ?? 0}
                </strong>
                <span>Cloud-only updates</span>
              </div>
            </div>
            <div className="sync-actions sync-recovery-actions">
              <button
                type="button"
                className="secondary-action"
                data-sync-recover-local
                disabled={busy !== null || mergeActive}
                onClick={() => void recoverLocal()}
              >
                {busy === "recover-local" ? (
                  <LoaderCircle className="spin" />
                ) : (
                  <Copy />
                )}
                {busy === "recover-local"
                  ? "Creating local copy…"
                  : "Keep a local copy"}
              </button>
              <button
                type="button"
                className="secondary-action"
                data-sync-recover-hosted
                disabled={busy !== null || mergeActive}
                onClick={() => void recoverHosted()}
              >
                {busy === "recover-hosted" ? (
                  <LoaderCircle className="spin" />
                ) : (
                  <FolderDown />
                )}
                {busy === "recover-hosted"
                  ? "Creating cloud copy…"
                  : "Open a cloud copy"}
              </button>
            </div>
          </details>
        ) : null}

        {recoveryResult ? (
          <section
            className="sync-inline-result"
            data-sync-recovery-result={recoveryResult.kind}
            role="status"
          >
            <CheckCircle2 />
            <div>
              <strong>
                {recoveryResult.kind === "local-copy"
                  ? "Local Recovery Space created"
                  : "Cloud Recovery Space opened"}
              </strong>
              <p>
                {recoveryResult.name} opened in a new window. Its folder is{" "}
                {recoveryResult.displayPath}.
              </p>
            </div>
          </section>
        ) : null}

        {variant !== "inspector" && disconnectControl ? (
          <div className="sync-ghost-row">{disconnectControl}</div>
        ) : null}
        {signedIn && variant !== "inspector" ? (
          <details
            className="sync-more sync-account-details"
            open={storageNeedsAttention || undefined}
          >
            <summary>
              <ChevronRight /> Account and storage
            </summary>
            {mode === "enable" ? (
              <SyncStorageSection
                storage={storage}
                storageState={storageState}
                spaceBytes={preflight?.totalBytes ?? spaceBytes}
                spaceSizeState={spaceSizeState}
                managing={busy === "help"}
                onManageStorage={
                  storageNeedsAttention || storageBlocksCurrentUpload
                    ? () => void openHelp("account")
                    : undefined
                }
              />
            ) : null}

            <details className="sync-section sync-about" data-sync-details open>
              <summary className="sync-section-summary">
                <span className="sync-section-label">Connection</span>
                <span className="sync-section-value">
                  {status.provider === "custom"
                    ? "Custom server"
                    : "Eidos Sync"}
                </span>
                <ChevronRight
                  className="sync-section-caret"
                  aria-hidden="true"
                />
              </summary>
              <div className="sync-section-body">
                <dl className="sync-kv">
                  <div>
                    <dt>Account</dt>
                    <dd>{accountName}</dd>
                  </div>
                  <div>
                    <dt>Access</dt>
                    <dd>{accessLabel(status)}</dd>
                  </div>
                  <div>
                    <dt>Cloud</dt>
                    <dd>
                      {status.remote.state === "connected"
                        ? "Connected"
                        : "Not connected"}
                    </dd>
                  </div>
                  {!storage && status.entitlement.quotaBytes !== undefined ? (
                    <div>
                      <dt>Cloud storage</dt>
                      <dd>Usage temporarily unavailable</dd>
                    </div>
                  ) : null}
                </dl>

                {visiblePhases.length > 0 ? (
                  <details className="sync-more sync-diagnostics">
                    <summary>
                      <ChevronRight /> Last operation
                      <span>
                        {formatDuration(
                          runTelemetry?.durationMs ?? syncElapsedMs
                        )}
                      </span>
                    </summary>
                    <ol>
                      {visiblePhases.map((phase, index) => (
                        <li
                          data-sync-phase={phase.phase}
                          key={`${phase.phase}-${index}`}
                        >
                          <span>
                            <Check /> {technicalPhaseLabel(phase.phase)}
                          </span>
                          <small>
                            {phase.detail}
                            {runTelemetry
                              ? ` · ${formatDuration(phase.durationMs)}`
                              : ""}
                          </small>
                        </li>
                      ))}
                    </ol>
                  </details>
                ) : null}

                <div className="sync-ghost-row">
                  <button
                    type="button"
                    className="sync-ghost"
                    disabled={busy !== null}
                    onClick={() => {
                      setBusy("diagnostics")
                      void window.eidosLite
                        .copyDiagnostics()
                        .then(() => setDiagnosticsCopied(true))
                        .catch((cause) =>
                          showUnexpectedError(
                            cause,
                            "Could not copy diagnostics",
                            "Open the logs folder and try again."
                          )
                        )
                        .finally(() => setBusy(null))
                    }}
                  >
                    <Copy />{" "}
                    {diagnosticsCopied
                      ? "Diagnostics copied"
                      : "Copy diagnostics"}
                  </button>
                  <button
                    type="button"
                    className="sync-ghost"
                    disabled={busy !== null}
                    onClick={() =>
                      void window.eidosLite.openSettingsDestination("logs")
                    }
                  >
                    <FolderDown /> Open logs
                  </button>
                  <button
                    type="button"
                    className="sync-ghost sync-sign-out"
                    disabled={busy !== null}
                    onClick={() => void signOut()}
                  >
                    <UserRound />
                    {busy === "sign-out" ? "Signing out…" : "Sign out"}
                  </button>
                </div>
              </div>
            </details>
          </details>
        ) : null}
      </div>
    )
  if (variant === "inspector" && mode === "enable") {
    return renderInspector(
      status.remote.state === "connected" ? undefined : setupContent,
      setupIntroduction ? connectionFooter : undefined
    )
  }

  return (
    <div
      className={
        variant === "dialog" ? "sync-dialog-backdrop" : "sync-inspector-host"
      }
      role="presentation"
      data-platform={platform}
    >
      <aside
        className={`sync-dialog${variant === "inspector" ? " sync-dialog-inspector" : ""}`}
        role={variant === "dialog" ? "dialog" : "complementary"}
        aria-modal={variant === "dialog" ? "true" : undefined}
        aria-labelledby="sync-dialog-title"
        data-sync-mode={mode}
        data-sync-environment={status.environment}
        data-sync-account-state={status.account.state}
        data-sync-can-enable={status.canEnable ? "true" : "false"}
        data-sync-can-clone={status.canClone ? "true" : "false"}
        data-sync-remote-state={status.remote.state}
      >
        <header>
          <div>
            <span className="sync-dialog-copy">
              <span className="sync-dialog-title-line">
                <strong id="sync-dialog-title">{t("Sync")}</strong>
                {status.environment === "staging" ? (
                  <span
                    className="environment-badge"
                    data-service-environment="staging"
                  >
                    Staging
                  </span>
                ) : null}
              </span>
              <small>
                {mode === "clone"
                  ? "Open a cloud Space locally"
                  : "Keep this Space up to date"}
              </small>
            </span>
          </div>
          <div className="sync-dialog-header-side">
            {signedIn ? (
              <SyncIdentityChip
                user={status.account.user}
                checking={checking}
              />
            ) : (
              <span className="sync-local-only">Local only</span>
            )}
            <button
              type="button"
              className="icon-button"
              onClick={onClose}
              aria-label="Close Eidos Sync"
            >
              <X />
            </button>
          </div>
        </header>

        <SyncTransportTabs key={cacheKey} enabled={mode === "enable"}>
          {setupContent}
        </SyncTransportTabs>
      </aside>
    </div>
  )
}

function shouldRenderSyncAccessGate(status: EidosSyncStatus): boolean {
  return (
    status.account.state === "signed-out" ||
    (status.entitlement.state !== "read-only" &&
      status.entitlement.state !== "read-write")
  )
}

export function SyncLocalVersionGate({
  variant = "inspector",
  platform = "unknown",
  onClose,
  onOpenVersions,
  onSpaceChange,
}: {
  variant?: "dialog" | "inspector"
  platform?: string
  onClose(): void
  onOpenVersions(): void
  onSpaceChange?(snapshot: SpaceSnapshot): void
}) {
  const { t } = useEidosLiteI18n()
  const [enabling, setEnabling] = useState(false)
  const [enableError, setEnableError] = useState(false)
  return (
    <div
      className={
        variant === "dialog" ? "sync-dialog-backdrop" : "sync-inspector-host"
      }
      role="presentation"
      data-platform={platform}
    >
      <aside
        className={`sync-dialog${variant === "inspector" ? " sync-dialog-inspector" : ""}`}
        role={variant === "dialog" ? "dialog" : "complementary"}
        aria-modal={variant === "dialog" ? "true" : undefined}
        aria-labelledby="sync-dialog-title"
        data-sync-mode="enable"
        data-sync-local-versions="required"
      >
        <header>
          <div>
            <span className="sync-dialog-title-line">
              <strong id="sync-dialog-title">{t("Sync")}</strong>
            </span>
          </div>
          <button
            type="button"
            className="icon-button"
            onClick={onClose}
            aria-label={t("Close Eidos Sync")}
          >
            <X />
          </button>
        </header>
        <SyncTransportTabs>
          <div
            className="sync-dialog-body sync-gate"
            data-sync-tone="warning"
            data-sync-local-versions="required"
          >
            <section className="sync-hero" data-sync-overview="warning">
              <span className="sync-hero-icon" aria-hidden="true">
                <GitBranch />
              </span>
              <div className="sync-hero-copy">
                <h2>{t("Enable local versions first")}</h2>
                <p>
                  {t(
                    "Cloud sync uses this Space's local version history. Enable versioning before connecting to Sync."
                  )}
                </p>
              </div>
            </section>
            <div className="sync-actions">
              <button
                type="button"
                className="primary-action"
                disabled={enabling}
                onClick={() => {
                  setEnabling(true)
                  setEnableError(false)
                  void window.eidosLite
                    .enableVersioning()
                    .then((snapshot) => onSpaceChange?.(snapshot))
                    .catch(() => setEnableError(true))
                    .finally(() => setEnabling(false))
                }}
              >
                <GitBranch aria-hidden="true" />
                {t(enabling ? "Enabling…" : "Enable local versions")}
              </button>
              <button
                type="button"
                className="sync-inspector-link"
                data-sync-open-versions
                onClick={onOpenVersions}
              >
                {t("Open Versions")}
              </button>
            </div>
            {enableError ? (
              <p role="alert">
                {t("Could not enable local versions")}.{" "}
                {t("Your files are safe. Try enabling local versions again.")}
              </p>
            ) : null}
            <div className="sync-facts">
              <div className="sync-fact" data-tone="warning">
                <span>{t("Version history")}</span>
                <span>{t("Off")}</span>
              </div>
              <div className="sync-fact">
                <span>{t("Connection")}</span>
                <span>{t("Not connected")}</span>
              </div>
            </div>
            <p className="sync-note sync-version-gate-note">
              <FileText aria-hidden="true" />
              <span>
                {t(
                  "Version history is stored in this folder. Turning it on does not upload anything."
                )}
              </span>
            </p>
          </div>
        </SyncTransportTabs>
      </aside>
    </div>
  )
}

function SyncAccessGate({
  mode,
  variant,
  platform,
  environment,
  accountState,
  busy,
  checking,
  accountPending,
  loadError,
  servers,
  onClose,
  onSignIn,
  onCustom,
  onManageAccess,
  onCheckAgain,
  connectionActions,
}: {
  mode: "enable" | "clone"
  variant: "dialog" | "inspector"
  platform: string
  environment: EidosSyncStatus["environment"]
  accountState: EidosSyncStatus["account"]["state"]
  busy: BusyAction
  checking: boolean
  accountPending: boolean
  loadError: LoadError | null
  servers: EidosCustomSyncServer[]
  onClose(): void
  onSignIn(): void
  onCustom(serverId?: string): void
  onManageAccess(): void
  onCheckAgain(): void
  connectionActions?: ReactNode
}) {
  const { t } = useEidosLiteI18n()
  const signedOut = accountState === "signed-out"
  return (
    <div
      className={
        variant === "dialog" ? "sync-dialog-backdrop" : "sync-inspector-host"
      }
      role="presentation"
      data-platform={platform}
    >
      <aside
        className={`sync-dialog${variant === "inspector" ? " sync-dialog-inspector" : ""}`}
        role={variant === "dialog" ? "dialog" : "complementary"}
        aria-modal={variant === "dialog" ? "true" : undefined}
        aria-labelledby="sync-dialog-title"
        data-sync-mode={mode}
        data-sync-environment={environment}
        data-sync-account-state={accountState}
        data-sync-can-enable="false"
        data-sync-access-gate={
          accountPending
            ? "checking"
            : signedOut
              ? "sign-in"
              : "access-required"
        }
      >
        <header>
          <div>
            <span className="sync-dialog-title-line">
              <strong id="sync-dialog-title">{t("Sync")}</strong>
              {environment === "staging" ? (
                <span
                  className="environment-badge"
                  data-service-environment="staging"
                >
                  Staging
                </span>
              ) : null}
            </span>
          </div>
          <button
            type="button"
            className="icon-button"
            onClick={onClose}
            aria-label={t("Close Eidos Sync")}
          >
            <X />
          </button>
        </header>
        <SyncTransportTabs enabled={mode === "enable"}>
          <div className="sync-dialog-body sync-gate">
            {mode === "enable" ? (
              <>
                <SyncServerSelect
                  value="official"
                  disabled={busy !== null}
                  onManageServers={() =>
                    void window.eidosLite.openSettingsDestination(
                      "account-sync"
                    )
                  }
                  onChange={(value) => {
                    if (value !== "official") onCustom(value)
                  }}
                >
                  <option value="official">Eidos Sync</option>
                  {servers.map((server) => (
                    <option value={server.id} key={server.id}>
                      {server.name}
                    </option>
                  ))}
                </SyncServerSelect>
              </>
            ) : null}
            {connectionActions ? (
              <div className="sync-ghost-row">{connectionActions}</div>
            ) : null}
            {accountPending ? (
              <p role="status">{t("Checking Sync access…")}</p>
            ) : loadError ? (
              <>
                <h2>{t(loadError.title)}</h2>
                <p role="alert">{t(loadError.message)}</p>
                <button
                  type="button"
                  className="primary-action"
                  data-sync-check-access=""
                  disabled={busy !== null || checking}
                  onClick={onCheckAgain}
                >
                  <RefreshCw aria-hidden="true" />
                  {t(checking ? "Checking…" : "Try again")}
                </button>
              </>
            ) : (
              <>
                <div className="sync-access-summary">
                  <Cloud aria-hidden="true" />
                  <div>
                    <h2>
                      {t(
                        signedOut
                          ? "Sign in to use Sync"
                          : "Sync access required"
                      )}
                    </h2>
                    {mode === "enable" ? (
                      <p>
                        {t(
                          "Sync this Space's files and saved versions across your devices."
                        )}
                      </p>
                    ) : null}
                  </div>
                </div>
                <div className="sync-actions">
                  {signedOut ? (
                    <>
                      <button
                        type="button"
                        className="primary-action"
                        data-sync-sign-in=""
                        disabled={busy !== null}
                        onClick={onSignIn}
                      >
                        {busy === "sign-in" ? (
                          <LoaderCircle className="spin" />
                        ) : (
                          <LogIn />
                        )}
                        {t(
                          busy === "sign-in"
                            ? "Waiting for your browser…"
                            : "Sign in"
                        )}
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        className="primary-action"
                        data-sync-manage-access=""
                        disabled={busy !== null}
                        onClick={onManageAccess}
                      >
                        <UserRound /> {t("Manage Sync access")}
                      </button>
                      <button
                        type="button"
                        className="secondary-action"
                        data-sync-check-access=""
                        disabled={busy !== null || checking}
                        onClick={onCheckAgain}
                      >
                        {checking ? (
                          <LoaderCircle className="spin" />
                        ) : (
                          <RefreshCw />
                        )}
                        {t(checking ? "Checking…" : "Check again")}
                      </button>
                    </>
                  )}
                </div>
              </>
            )}
          </div>
        </SyncTransportTabs>
      </aside>
    </div>
  )
}

function FailureActionIcon({ action }: { action: EidosSyncFailure["action"] }) {
  if (action === "sign-in") return <LogIn />
  if (action === "manage-account") return <UserRound />
  if (action === "clone-hosted") return <FolderDown />
  if (action === "review-local") return <FileWarning />
  if (action === "update") return <CloudDownload />
  return <RefreshCw />
}

function syncOverview({
  mode,
  loadError,
  status,
  queue,
  progress,
  result,
  failure,
  hasUncheckpointedChanges,
  selectedRepository,
  checking,
  hasCachedAccount,
  syncHistory,
}: {
  mode: "enable" | "clone"
  loadError: LoadError | null
  status: EidosSyncStatus
  queue: EidosSyncQueueStatus | null
  progress: EidosSyncProgress | null
  result: EidosSyncRunResult | null
  failure: EidosSyncFailure | null
  hasUncheckpointedChanges: boolean
  selectedRepository: EidosSyncRepository | null
  checking: boolean
  hasCachedAccount: boolean
  syncHistory?: SpaceSyncHistoryStatus
}): SyncOverview {
  if (loadError) {
    if (loadError.kind === "offline") {
      return {
        icon: CloudOff,
        title: loadError.title,
        message: loadError.message,
        tone: "warning",
      }
    }
    if (loadError.kind === "session-expired") {
      return {
        icon: LogIn,
        title: loadError.title,
        message: loadError.message,
        tone: "warning",
      }
    }
    return {
      icon: AlertTriangle,
      title: loadError.title,
      message: loadError.message,
      tone: "danger",
    }
  }
  if (failure) {
    if (queue?.state === "retry-wait") {
      return {
        icon: Clock,
        title: "Sync will try again soon",
        message: queue.nextAttemptAtMs
          ? `Next attempt around ${new Date(queue.nextAttemptAtMs).toLocaleTimeString()}. Your local files are safe.`
          : "Eidos will retry when the service is available. Your local files are safe.",
        tone: "warning",
      }
    }
    if (failure.state === "offline") {
      return {
        icon: CloudOff,
        title: failure.title,
        message: failure.message,
        tone: "warning",
      }
    }
    return {
      icon: AlertTriangle,
      title: failure.title,
      message: failure.message,
      tone: "danger",
    }
  }
  if (progress?.state === "active") {
    return {
      icon: LoaderCircle,
      spin: true,
      title:
        progress.operation === "clone" && selectedRepository
          ? `Opening ${repositoryDisplayName(selectedRepository)}`
          : OPERATION_LABELS[progress.operation],
      tone: "active",
    }
  }
  if (checking && hasCachedAccount) {
    return {
      icon: LoaderCircle,
      spin: true,
      title:
        mode === "clone" ? "Refreshing your Spaces" : "Checking this Space",
      tone: "neutral",
    }
  }
  if (mode === "clone") {
    if (status.account.state === "signed-out") {
      return {
        icon: LogIn,
        title: "Sign in to see your Spaces",
        message:
          "Choose a synced Space and Eidos will keep an ordinary local copy for offline work.",
        tone: "neutral",
      }
    }
    if (!status.canClone) {
      return {
        icon: ShieldCheck,
        title: "Sync access is required",
        message:
          "Manage your account to open a synced Space. Existing local Spaces are unaffected.",
        tone: "warning",
      }
    }
    return {
      icon: FolderDown,
      title: "Choose a synced Space",
      message:
        status.entitlement.state === "read-only"
          ? "You can download cloud updates. Changes you make will stay on this device."
          : "Eidos will download it to a local folder and keep it available offline.",
      tone: "neutral",
    }
  }
  if (result?.state === "conflict") {
    return {
      icon: AlertTriangle,
      title: "Local and cloud both changed",
      message:
        "Review conflicting files and tables in Changes. Nothing was overwritten.",
      tone: "danger",
    }
  }
  if (result?.state === "read-only") {
    return {
      icon: CheckCircle2,
      title: "Everything is up to date",
      message:
        "Cloud updates were downloaded. Your changes remain on this device.",
      tone: "success",
    }
  }
  if (result?.state === "synced") {
    const message =
      result.pulled && result.pushed
        ? "Downloaded and uploaded saved versions."
        : result.pulled
          ? "Downloaded cloud updates."
          : result.pushed
            ? "Uploaded saved versions."
            : undefined
    return {
      icon: CheckCircle2,
      title: "Everything is up to date",
      message,
      tone: "success",
    }
  }
  if (status.account.state === "signed-out") {
    return {
      icon: Cloud,
      title: "Keep this Space in sync",
      message:
        "Back up your work and continue on another device. Local work never requires an account.",
      tone: "neutral",
    }
  }
  if (status.remote.state === "not-connected") {
    if (!status.canEnable) {
      return {
        icon: ShieldCheck,
        title: "Sync access is required",
        message:
          "Manage your account to connect this Space. Local files are unaffected.",
        tone: "warning",
      }
    }
    return {
      icon: Cloud,
      title: "Sync is off for this Space",
      message:
        "Connect once to keep saved versions available on your other devices.",
      tone: "neutral",
    }
  }
  if (hasUncheckpointedChanges) {
    return {
      icon: FileWarning,
      title: "Unsaved changes",
      message: "Local edits stay on this device until saved as a version.",
      tone: "active",
    }
  }
  if (queue?.state === "running") {
    return {
      icon: LoaderCircle,
      spin: true,
      title: "Syncing this Space",
      tone: "active",
    }
  }
  if (queue?.state === "pending") {
    return {
      icon: Clock,
      title: "Check queued",
      message:
        "Cloud updates will be checked in the background. Upload and receive versions when you are ready.",
      tone: "active",
    }
  }
  if (queue?.state === "retry-wait") {
    return {
      icon: Clock,
      title: "Sync will try again soon",
      message: queue.nextAttemptAtMs
        ? `Next attempt around ${new Date(queue.nextAttemptAtMs).toLocaleTimeString()}. Local files are safe.`
        : "Local files are safe while Eidos waits for the service.",
      tone: "warning",
    }
  }
  if (status.entitlement.state === "read-only") {
    return {
      icon: AlertTriangle,
      title: "Sync writes are paused",
      message:
        "Your Sync plan is read-only or expired. Downloads and exports still work; renew to upload saved versions again.",
      tone: "warning",
    }
  }
  if (progress?.operation === "connect" && progress.state === "completed") {
    return {
      icon: CheckCircle2,
      title: "Sync is ready",
      message: "The first cloud copy is complete.",
      tone: "success",
    }
  }
  if (syncHistory?.state === "diverged") {
    return {
      icon: AlertTriangle,
      title: "Local and cloud both changed",
      message:
        "Review conflicting files and tables in Changes. Nothing was overwritten.",
      tone: "warning",
    }
  }
  const storage = syncStorageUsage(status)
  const storageState = storage ? syncStorageState(storage) : "normal"
  const storageLimitsCurrentUpload =
    storage !== null &&
    (storage.reservedBytes > 0 || syncHistory?.state === "ahead")
  if (
    status.entitlement.state === "read-write" &&
    storage &&
    storageLimitsCurrentUpload
  ) {
    const projectedBytes = storage.usedBytes + storage.reservedBytes
    if (storageState === "over") {
      const pendingExceedsPlan =
        storage.reservedBytes > 0 && storage.usedBytes <= storage.quotaBytes
      return {
        icon: HardDrive,
        title: pendingExceedsPlan
          ? "Pending upload exceeds your plan"
          : "Cloud storage is over its limit",
        message: pendingExceedsPlan
          ? "Manage storage before this upload can finish. Your local files remain safe."
          : "Manage storage before uploading more. Your local files remain safe.",
        tone: "danger",
      }
    }
    if (storageState === "full") {
      const pendingFillsPlan =
        storage.reservedBytes > 0 && storage.usedBytes < storage.quotaBytes
      return {
        icon: HardDrive,
        title: pendingFillsPlan
          ? "Pending upload will fill cloud storage"
          : "Cloud storage is full",
        message: pendingFillsPlan
          ? "This upload uses the remaining plan capacity. Your local files remain safe."
          : "Manage storage before uploading more. Your local files remain safe.",
        tone: "danger",
      }
    }
  }
  if (syncHistory?.state === "ahead") {
    return {
      icon: CloudUpload,
      title: `${syncHistory.ahead} saved ${syncHistory.ahead === 1 ? "version" : "versions"} to upload`,
      tone: "active",
    }
  }
  if (syncHistory?.state === "behind") {
    return {
      icon: CloudDownload,
      title: `${syncHistory.behind} ${syncHistory.behind === 1 ? "update is" : "updates are"} available`,
      tone: "active",
    }
  }
  if (syncHistory?.state === "up_to_date" && syncHistory.checkedAtMs) {
    return {
      icon: CheckCircle2,
      title: "Saved versions matched at the last check",
      tone: "success",
    }
  }
  return {
    icon: Cloud,
    title: "Sync is on",
    tone: "neutral",
  }
}

function syncDirection(
  syncHistory?: SpaceSyncHistoryStatus
): { upload: number; download: number } | null {
  if (!syncHistory || syncHistory.state === "unknown") return null
  const upload = Math.max(0, syncHistory.ahead)
  const download = Math.max(0, syncHistory.behind)
  return upload > 0 || download > 0 ? { upload, download } : null
}

function transferPercent(progress: EidosSyncProgress): number | null {
  return syncProgressPresentation(progress).percent
}

function SyncIdentityChip({
  user,
  checking,
}: {
  user?: SyncAccountUser
  checking: boolean
}) {
  const { t } = useEidosLiteI18n()
  const label = user?.email ?? user?.name ?? t("Signed in")
  const identity = user?.name || user?.email
  const initials = identity ? accountInitials(identity) : null
  return (
    <span
      className="sync-identity-chip"
      data-sync-account-summary
      data-sync-account-checking={checking ? "true" : "false"}
      title={label}
    >
      <span className="sync-account-avatar" aria-hidden="true">
        {initials ? <span>{initials}</span> : <UserRound size={12} />}
        {user?.avatarDataUrl || user?.avatarUrl ? (
          <img src={user.avatarDataUrl ?? user.avatarUrl} alt="" />
        ) : null}
      </span>
      <span className="sync-identity-label">{label}</span>
    </span>
  )
}

function SyncStorageSection({
  defaultOpen = false,
  storage,
  storageState,
  spaceBytes,
  spaceSizeState,
  managing,
  onManageStorage,
}: {
  defaultOpen?: boolean
  storage: SyncStorageUsage | null
  storageState: SyncStorageState
  spaceBytes?: number
  spaceSizeState: SpaceSizeState
  managing: boolean
  onManageStorage?: () => void
}) {
  const projectedBytes = storage
    ? storage.usedBytes + storage.reservedBytes
    : undefined
  const overageBytes =
    storage && projectedBytes
      ? Math.max(0, projectedBytes - storage.quotaBytes)
      : 0
  const hasQuota = storage !== null && storage.quotaBytes > 0
  const usedTrackBytes =
    storage && hasQuota
      ? Math.min(Math.max(0, storage.usedBytes), storage.quotaBytes)
      : 0
  const pendingTrackBytes =
    storage && hasQuota
      ? Math.min(
          Math.max(0, storage.reservedBytes),
          Math.max(0, storage.quotaBytes - usedTrackBytes)
        )
      : 0
  const segmentWidth = (value: number) =>
    storage && hasQuota ? `${(value / storage.quotaBytes) * 100}%` : "0%"
  const flag =
    storageState === "warning"
      ? "Running low"
      : storageState === "full"
        ? storage &&
          storage.reservedBytes > 0 &&
          storage.usedBytes < storage.quotaBytes
          ? "Full after pending upload"
          : "Storage full"
        : storageState === "over"
          ? `${formatBytes(overageBytes)} over plan`
          : null
  return (
    <details
      className="sync-section sync-storage"
      open={defaultOpen || undefined}
      aria-label="Storage"
      data-sync-space-bytes={
        spaceSizeState === "available" || spaceSizeState === "cached"
          ? spaceBytes
          : undefined
      }
      data-sync-space-size-state={spaceSizeState}
      data-sync-storage-used={storage?.usedBytes}
      data-sync-storage-remaining={storage?.remainingBytes}
      data-sync-storage-quota={storage?.quotaBytes}
      data-sync-storage-state={storage ? storageState : "unavailable"}
    >
      <summary className="sync-section-summary">
        <span className="sync-section-label">Storage</span>
        <span className="sync-section-value">
          {flag
            ? flag
            : hasQuota && storage
              ? `${formatBytes(storage.usedBytes)} of ${formatBytes(storage.quotaBytes)}`
              : storage
                ? "No cloud storage"
                : "Unavailable"}
        </span>
        <ChevronRight className="sync-section-caret" aria-hidden="true" />
      </summary>
      <div className="sync-section-body">
        {hasQuota && storage ? (
          <>
            <div className="sync-meter">
              <progress
                className="sync-storage-semantic-progress"
                aria-label={`${formatBytes(storage.usedBytes)} of ${formatBytes(storage.quotaBytes)} cloud storage used`}
                max={storage.quotaBytes}
                value={storage.usedBytes}
              />
              <div className="sync-storage-segments" aria-hidden="true">
                <span
                  className="sync-storage-segment sync-storage-segment-cloud"
                  data-sync-storage-segment="cloud-used"
                  data-sync-storage-segment-bytes={usedTrackBytes}
                  style={{ width: segmentWidth(usedTrackBytes) }}
                />
                <span
                  className="sync-storage-segment sync-storage-segment-pending"
                  data-sync-storage-segment="pending"
                  data-sync-storage-segment-bytes={pendingTrackBytes}
                  style={{ width: segmentWidth(pendingTrackBytes) }}
                />
              </div>
            </div>
            <p className="sync-caption" data-sync-storage-caption>
              {formatBytes(storage.usedBytes)} of{" "}
              {formatBytes(storage.quotaBytes)}
              {" · "}
              {formatStoragePercent(storage.usedBytes, storage.quotaBytes)} used
              {storage.reservedBytes > 0
                ? ` · ${formatBytes(storage.reservedBytes)} pending`
                : ""}
            </p>
          </>
        ) : (
          <p className="sync-caption" data-sync-storage-caption>
            {storage
              ? "No cloud storage is available on this plan."
              : "Cloud usage is temporarily unavailable."}
          </p>
        )}

        <p className="sync-caption" data-sync-space-size>
          This Space on this device ·{" "}
          {spaceSizeState === "loading"
            ? "Calculating…"
            : (spaceSizeState === "available" || spaceSizeState === "cached") &&
                spaceBytes !== undefined
              ? formatBytes(spaceBytes)
              : "Unavailable"}
        </p>
        {storage &&
        storage.reservedBytes > 0 &&
        projectedBytes !== undefined &&
        storageState === "over" ? (
          <p
            className="sync-caption"
            data-sync-storage-reserved={storage.reservedBytes}
          >
            Pending upload: {formatBytes(storage.reservedBytes)} ·{" "}
            {formatBytes(projectedBytes)} projected
          </p>
        ) : null}
        {onManageStorage ? (
          <div className="sync-actions">
            <button
              type="button"
              className="secondary-action sync-storage-manage"
              data-sync-manage-storage
              disabled={managing}
              onClick={onManageStorage}
            >
              <UserRound /> {managing ? "Opening account…" : "Manage storage"}
            </button>
          </div>
        ) : null}
      </div>
    </details>
  )
}

function OperationProgress({
  progress,
  elapsedMs,
}: {
  progress: EidosSyncProgress
  elapsedMs: number
}) {
  const percent = transferPercent(progress)
  const { t } = useEidosLiteI18n()
  const presentation = syncProgressPresentation(progress)
  const transfer = progress.transfer
  const transferVerb =
    transfer?.direction === "upload" ? "Uploaded" : "Downloaded"
  const transferValueText = transfer
    ? transfer.totalBytes === null
      ? `${transferVerb} ${formatBytes(transfer.transferredBytes)}`
      : `${transferVerb} ${formatBytes(transfer.transferredBytes)} of ${formatBytes(transfer.totalBytes)}`
    : undefined
  return (
    <section
      className="sync-progress"
      data-sync-progress={progress.state}
      data-sync-operation={progress.operation}
      data-sync-progress-phase={progress.phase}
      data-sync-native-phase={progress.nativePhase}
      role="status"
    >
      <div
        className="sync-progress-track"
        role="progressbar"
        aria-label={
          percent === null
            ? t(friendlyProgressDetail(progress))
            : t("{percent}% transferred", { percent })
        }
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent ?? undefined}
        aria-valuetext={transferValueText}
      >
        {percent === null ? (
          <span className="sync-progress-indeterminate" />
        ) : (
          <span
            className="sync-progress-fill"
            style={{ width: `${percent}%` }}
          />
        )}
      </div>
      <div className="sync-progress-meta">
        <span>{t(friendlyProgressDetail(progress))}</span>
        <span>
          {percent === null ? formatDuration(elapsedMs) : `${percent}%`}
        </span>
      </div>
      {presentation.hint ? (
        <p className="sync-progress-hint">{t(presentation.hint)}</p>
      ) : null}
      {transfer ? (
        <div
          className="sync-progress-metrics"
          data-sync-transfer={transfer.direction}
        >
          <span data-sync-transfer-bytes>
            {transferVerb}{" "}
            <strong>{formatBytes(transfer.transferredBytes)}</strong>
            {!presentation.transferring || transfer.totalBytes === null
              ? ""
              : ` of ${formatBytes(transfer.totalBytes)}`}
          </span>
          {presentation.transferring ? (
            <span data-sync-transfer-speed>
              {transfer.bytesPerSecond > 0
                ? `${formatBytes(transfer.bytesPerSecond)}/s`
                : "Measuring speed…"}
            </span>
          ) : null}
          {presentation.transferring && transfer.totalBytes !== null ? (
            <span data-sync-transfer-remaining>
              {transfer.estimatedRemainingMs === null
                ? "Estimating time left…"
                : transfer.estimatedRemainingMs <= 0
                  ? "Finishing…"
                  : `${formatDuration(transfer.estimatedRemainingMs)} left`}
            </span>
          ) : null}
        </div>
      ) : null}
    </section>
  )
}

function RepositoryPicker({
  repositories,
  busy,
  disabled,
  canUnlockEncrypted = false,
  encryptionSupported,
  selectedRepository,
  onSelect,
}: {
  repositories: EidosSyncRepositoryList | null
  busy: BusyAction
  disabled: boolean
  canUnlockEncrypted?: boolean
  encryptionSupported: boolean
  selectedRepository: EidosSyncRepository | null
  onSelect(repository: EidosSyncRepository): void
}) {
  const { t } = useEidosLiteI18n()
  const [query, setQuery] = useState("")
  const visibleRepositories = [...(repositories?.repositories ?? [])]
    .sort((left, right) => {
      const namedDifference =
        Number(isOpaqueRepositoryName(left)) -
        Number(isOpaqueRepositoryName(right))
      return (
        namedDifference ||
        right.createdAtMs - left.createdAtMs ||
        left.displayName.localeCompare(right.displayName)
      )
    })
    .filter((repository) => {
      const needle = query.trim().toLocaleLowerCase()
      if (!needle) return true
      return `${repositoryDisplayName(repository)} ${repository.name}`
        .toLocaleLowerCase()
        .includes(needle)
    })
  return (
    <section className="sync-repositories" data-sync-repositories>
      <div className="sync-section-head">
        <h3>{t("Your synced Spaces")}</h3>
        {repositories ? (
          <span className="sync-section-flag sync-section-count">
            {repositories.repositories.length}{" "}
            {repositories.repositories.length === 1 ? "Space" : "Spaces"}
          </span>
        ) : null}
      </div>
      {busy === "repositories" ? (
        <p className="sync-loading" role="status">
          <LoaderCircle className="spin" /> {t("Loading your synced Spaces…")}
        </p>
      ) : repositories?.repositories.length ? (
        <div className="sync-repository-list">
          {repositories.repositories.length > 8 ? (
            <label className="sync-repository-search">
              <span className="sr-only">{t("Search synced Spaces")}</span>
              <input
                type="search"
                placeholder={t("Search Spaces")}
                value={query}
                onChange={(event) => setQuery(event.currentTarget.value)}
              />
            </label>
          ) : null}
          {visibleRepositories.map((repository) => {
            const selected =
              selectedRepository?.remoteUrl === repository.remoteUrl
            const displayName = repositoryDisplayName(repository)
            return (
              <button
                type="button"
                className="sync-repository"
                data-sync-open-space={displayName}
                key={repository.remoteUrl}
                disabled={
                  busy !== null ||
                  disabled ||
                  (Boolean(repository.encryption) && !canUnlockEncrypted)
                }
                title={
                  repository.encryption
                    ? t(
                        encryptionSupported
                          ? "Enter the sync password to open this encrypted Space"
                          : "Encrypted cloud sync is not available on this platform yet."
                      )
                    : undefined
                }
                onClick={() => onSelect(repository)}
              >
                <span className="sync-repository-icon" aria-hidden="true">
                  {busy === "clone" && selected ? (
                    <LoaderCircle className="spin" />
                  ) : repository.encryption ? (
                    <ShieldCheck />
                  ) : (
                    <FolderDown />
                  )}
                </span>
                <span className="sync-repository-copy">
                  <strong>{displayName}</strong>
                  <small>
                    {repository.encryption ? `${t("Encrypted")} · ` : ""}
                    {t("Created")}{" "}
                    {new Date(repository.createdAtMs).toLocaleDateString()}
                    {isOpaqueRepositoryName(repository)
                      ? ` · ${shortRepositoryId(repository.name)}`
                      : ""}
                  </small>
                </span>
                <ChevronRight />
              </button>
            )
          })}
          {visibleRepositories.length === 0 ? (
            <p className="sync-empty">
              {t("No Spaces match “{query}”.", { query })}
            </p>
          ) : null}
        </div>
      ) : (
        <p className="sync-empty">
          {t(
            "No synced Spaces yet. Connect a local Space first, then it will appear here."
          )}
        </p>
      )}
    </section>
  )
}

function isOpaqueRepositoryName(repository: EidosSyncRepository): boolean {
  const normalizedDisplayName = repository.displayName.trim().toLowerCase()
  const normalizedName = repository.name.trim().toLowerCase()
  return (
    normalizedDisplayName === normalizedName ||
    /^[a-f0-9]{24,}$/i.test(repository.displayName.trim())
  )
}

function repositoryDisplayName(repository: EidosSyncRepository): string {
  return isOpaqueRepositoryName(repository)
    ? "Unnamed Space"
    : repository.displayName
}

function shortRepositoryId(value: string): string {
  return value.length > 10 ? `${value.slice(0, 8)}…` : value
}

function friendlyProgressDetail(progress: EidosSyncProgress): string {
  const observedDetail = syncProgressPresentation(progress).detail
  if (observedDetail) return observedDetail
  if (progress.operation === "connect") {
    return {
      authorization: "Checking that this account can use Sync…",
      analyze: "Preparing the first cloud copy…",
      drain: "Preparing local files…",
      push: "Uploading this Space for the first time…",
      validate: "Confirming the cloud copy…",
      fetch: "Checking cloud access…",
      pull: "Getting cloud updates…",
      reopen: "Finishing the connection…",
    }[progress.phase]
  }
  if (progress.operation === "clone") {
    return {
      authorization: "Checking access to this Space…",
      drain: "Choose where to keep the local copy…",
      fetch: "Downloading files from the cloud…",
      analyze: "Preparing the local copy…",
      pull: "Downloading files from the cloud…",
      validate: "Checking the downloaded files…",
      reopen: "Opening the local Space…",
      push: "Finishing the local copy…",
    }[progress.phase]
  }
  return {
    authorization: "Starting a secure Sync…",
    fetch: "Checking for cloud updates…",
    analyze: "Comparing local and cloud changes…",
    drain: "Preparing local files for updates…",
    pull: "Getting cloud updates…",
    validate: "Checking updated files…",
    reopen: "Reopening your files…",
    push: "Uploading local changes…",
  }[progress.phase]
}

function technicalPhaseLabel(phase: EidosSyncPhase): string {
  return {
    authorization: "Authorization",
    fetch: "Fetch",
    analyze: "Compare",
    drain: "Prepare files",
    pull: "Pull",
    validate: "Validate",
    reopen: "Reopen",
    push: "Push",
  }[phase]
}

function accessLabel(status: EidosSyncStatus): string {
  if (status.account.state === "signed-out") return "Sign-in required"
  if (status.entitlement.state === "read-write") return "Download and upload"
  if (status.entitlement.state === "read-only") return "Download only"
  if (status.entitlement.state === "blocked") return "Blocked"
  return "Sync access required"
}

function initialSyncStatus(): EidosSyncStatus {
  return {
    environment: "production",
    account: { state: "signed-out" },
    device: { state: "not-registered" },
    entitlement: {
      state: "not-checked",
      detail: "Sync account details have not been checked yet.",
    },
    remote: { state: "not-connected" },
    canEnable: false,
    canClone: false,
    blocker: {
      code: "authentication-required",
      message: "Sign in with your eidos.space account to continue.",
    },
  }
}

function syncStatusFromAccountContext(
  context: ReturnType<typeof readSyncAccountContext>
): EidosSyncStatus | null {
  if (!context) return null
  return {
    environment: context.environment,
    account: context.account,
    device: context.device,
    entitlement: context.entitlement,
    remote: { state: "not-connected" },
    canEnable: false,
    canClone:
      context.account.state === "signed-in" &&
      (context.entitlement.state === "read-only" ||
        context.entitlement.state === "read-write"),
    blocker:
      context.account.state === "signed-out"
        ? {
            code: "authentication-required",
            message: "Sign in with your eidos.space account to continue.",
          }
        : context.entitlement.state === "blocked"
          ? {
              code: "access-blocked",
              message: "Eidos Sync access is currently blocked.",
            }
          : context.entitlement.state === "none" ||
              context.entitlement.state === "not-checked"
            ? {
                code: "access-required",
                message: "Eidos Sync access is required.",
              }
            : context.entitlement.state === "read-only"
              ? {
                  code: "read-only",
                  message: "Eidos Sync access is read-only.",
                }
              : null,
  }
}

function syncStatusLoadError(
  cause: unknown,
  hasCachedStatus: boolean
): LoadError {
  const message = cause instanceof Error ? cause.message.toLowerCase() : ""
  const sessionExpired =
    message.includes("session expired") ||
    message.includes("sign in again") ||
    message.includes("not authorized") ||
    message.includes("authentication-required")
  if (sessionExpired) {
    return {
      kind: "session-expired",
      title: "Sign in again to continue syncing",
      message:
        "Your local data is safe. We kept your account summary so you can continue without reselecting anything.",
    }
  }
  if (
    hasCachedStatus ||
    message.includes("offline") ||
    message.includes("unavailable") ||
    message.includes("timed out") ||
    message.includes("could not be reached")
  ) {
    return {
      kind: "offline",
      title: "We’ll sync when you’re back online",
      message: hasCachedStatus
        ? "Showing the last known Sync status. You can keep working on this device and try again later."
        : "Sync could not be reached. You can keep working on this device and try again later.",
    }
  }
  return {
    kind: "unavailable",
    title: "Sync couldn’t be checked",
    message:
      "Your local files are safe and remain available. Try checking your account and cloud status again.",
  }
}

function accountInitials(value: string): string {
  const words = value
    .replace(/@.*$/, "")
    .split(/[\s._-]+/)
    .filter(Boolean)
  return (
    words.length > 1
      ? `${words[0]?.[0] ?? ""}${words.at(-1)?.[0] ?? ""}`
      : (words[0]?.slice(0, 2) ?? "E")
  ).toUpperCase()
}

function formatRelativeTime(value: number): string {
  if (!value) return "recently"
  const elapsed = Math.max(0, Date.now() - value)
  if (elapsed < 60_000) return "just now"
  if (elapsed < 3_600_000) return `${Math.floor(elapsed / 60_000)}m ago`
  if (elapsed < 86_400_000) return `${Math.floor(elapsed / 3_600_000)}h ago`
  return new Date(value).toLocaleDateString()
}

function syncStorageUsage(status: EidosSyncStatus): SyncStorageUsage | null {
  const { usedBytes, reservedBytes, quotaBytes, remainingBytes } =
    status.entitlement
  if (usedBytes === undefined || quotaBytes === undefined) {
    return null
  }
  const pendingBytes = reservedBytes ?? 0
  return {
    usedBytes,
    reservedBytes: pendingBytes,
    quotaBytes,
    remainingBytes:
      remainingBytes ?? Math.max(0, quotaBytes - usedBytes - pendingBytes),
  }
}

function syncStorageState(storage: SyncStorageUsage): SyncStorageState {
  const projectedBytes = storage.usedBytes + storage.reservedBytes
  if (storage.quotaBytes <= 0) return projectedBytes > 0 ? "over" : "full"
  if (projectedBytes > storage.quotaBytes) return "over"
  if (projectedBytes === storage.quotaBytes) return "full"
  return projectedBytes / storage.quotaBytes >= 0.9 ? "warning" : "normal"
}

function formatStoragePercent(usedBytes: number, quotaBytes: number): string {
  if (quotaBytes <= 0) return usedBytes > 0 ? "Over 100%" : "0%"
  if (usedBytes <= 0) return "0%"
  const percent = (usedBytes / quotaBytes) * 100
  if (percent < 1) return "<1%"
  if (percent < 10) {
    return `${percent.toLocaleString(undefined, {
      maximumFractionDigits: 1,
    })}%`
  }
  return `${Math.round(percent).toLocaleString()}%`
}

function formatDuration(value: number): string {
  if (value < 1_000) return `${Math.round(value)} ms`
  return `${(value / 1_000).toFixed(value < 10_000 ? 1 : 0)} s`
}
