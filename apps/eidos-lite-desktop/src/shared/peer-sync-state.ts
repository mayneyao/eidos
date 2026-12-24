/**
 * Canonical peer sync state machine types and transition helpers shared across
 * Desktop, Rust (`crates/eidos-mobile-host/src/peer_state.rs`), Android, and iOS.
 */

export type PeerSyncActivityState = "syncing" | "completed" | "review" | "failed"

export type PeerTransferDirection = "sending" | "receiving" | "merging"

export type PeerSyncStage =
  | "connecting"
  | "checkpointing"
  | "uploading"
  | "merging"
  | "planning_download"
  | "downloading"
  | "applying"
  | "finalizing"
  | "refreshing"
  | "completed"
  | "review"
  | "failed"

export const PEER_STAGE_TO_ACTIVITY: Readonly<
  Record<PeerSyncStage, PeerSyncActivityState>
> = {
  connecting: "syncing",
  checkpointing: "syncing",
  uploading: "syncing",
  merging: "syncing",
  planning_download: "syncing",
  downloading: "syncing",
  applying: "syncing",
  finalizing: "syncing",
  refreshing: "syncing",
  completed: "completed",
  review: "review",
  failed: "failed",
}

export type PeerActivitySnapshot = {
  device?: string
  spaceName?: string
  state: PeerSyncActivityState
  updatedAt: number
}

export function transitionPeerActivity(
  current: PeerActivitySnapshot | undefined,
  next: PeerActivitySnapshot,
  options: { fromTransferFinish?: boolean } = {}
): PeerActivitySnapshot {
  if (
    options.fromTransferFinish &&
    (current?.state === "review" || current?.state === "failed")
  ) {
    return current
  }
  return next
}
