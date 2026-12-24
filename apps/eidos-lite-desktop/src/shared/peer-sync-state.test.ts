import {
  PEER_STAGE_TO_ACTIVITY,
  transitionPeerActivity,
  type PeerActivitySnapshot,
  type PeerSyncStage,
} from "./peer-sync-state"

describe("peer-sync-state", () => {
  it("maps every canonical PeerSyncStage to its Desktop activity state", () => {
    const syncingStages: PeerSyncStage[] = [
      "connecting",
      "checkpointing",
      "uploading",
      "merging",
      "planning_download",
      "downloading",
      "applying",
      "finalizing",
      "refreshing",
    ]
    for (const stage of syncingStages) {
      expect(PEER_STAGE_TO_ACTIVITY[stage]).toBe("syncing")
    }
    expect(PEER_STAGE_TO_ACTIVITY.completed).toBe("completed")
    expect(PEER_STAGE_TO_ACTIVITY.review).toBe("review")
    expect(PEER_STAGE_TO_ACTIVITY.failed).toBe("failed")
    expect(Object.keys(PEER_STAGE_TO_ACTIVITY)).toHaveLength(12)
  })

  it("preserves terminal review and failed states on trailing transfer-finish callbacks", () => {
    const review: PeerActivitySnapshot = {
      device: "Phone",
      spaceName: "Notes",
      state: "review",
      updatedAt: 1000,
    }
    const failed: PeerActivitySnapshot = {
      device: "Phone",
      state: "failed",
      updatedAt: 1000,
    }
    const transferCompleted: PeerActivitySnapshot = {
      device: "Phone",
      state: "completed",
      updatedAt: 2000,
    }
    const transferFailed: PeerActivitySnapshot = {
      device: "Phone",
      state: "failed",
      updatedAt: 2000,
    }

    expect(
      transitionPeerActivity(review, transferCompleted, {
        fromTransferFinish: true,
      })
    ).toBe(review)
    expect(
      transitionPeerActivity(review, transferFailed, {
        fromTransferFinish: true,
      })
    ).toBe(review)
    expect(
      transitionPeerActivity(failed, transferCompleted, {
        fromTransferFinish: true,
      })
    ).toBe(failed)
  })

  it("applies normal transitions and transfer-finish transitions from non-terminal states", () => {
    const syncing: PeerActivitySnapshot = {
      device: "Phone",
      state: "syncing",
      updatedAt: 1000,
    }
    const completed: PeerActivitySnapshot = {
      device: "Phone",
      state: "completed",
      updatedAt: 2000,
    }
    const review: PeerActivitySnapshot = {
      device: "Phone",
      spaceName: "Notes",
      state: "review",
      updatedAt: 3000,
    }
    const nextSync: PeerActivitySnapshot = {
      device: "Phone",
      state: "syncing",
      updatedAt: 4000,
    }

    expect(
      transitionPeerActivity(undefined, completed, {
        fromTransferFinish: true,
      })
    ).toEqual(completed)
    expect(
      transitionPeerActivity(syncing, completed, {
        fromTransferFinish: true,
      })
    ).toEqual(completed)
    expect(transitionPeerActivity(completed, review)).toEqual(review)
    // Explicit new sync (not fromTransferFinish) clears previous review/failed state
    expect(transitionPeerActivity(review, nextSync)).toEqual(nextSync)
  })
})
