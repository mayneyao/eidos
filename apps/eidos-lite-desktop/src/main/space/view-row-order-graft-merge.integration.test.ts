import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { DatabaseSync } from "node:sqlite"
import {
  EIDOS_SYSTEM_METADATA_TABLES,
  EidosFileRuntime,
  mergeEidosSystemMetadata,
  validateEidosFile,
} from "@eidos.space/eidos-file"
import {
  NodeSqliteEidosFileConnection,
  createEidosFile,
  openEidosFile,
} from "@eidos.space/eidos-file/node-sqlite"
import { describe, expect, it } from "vitest"

import type { GraftMergePolicy } from "../../shared/graft-merge-contracts"
import { GraftClient } from "../graft/graft-client"
import { GraftInProcessTransport } from "../graft/graft-in-process-transport"

const PROVIDER = "eidos.system-merge-1.0"

function openConn(filePath: string, readOnly: boolean): NodeSqliteEidosFileConnection {
  return new NodeSqliteEidosFileConnection(
    new DatabaseSync(filePath, {
      readOnly,
      defensive: true,
      enableDoubleQuotedStringLiterals: false,
      enableForeignKeyConstraints: true,
      timeout: 5_000,
    })
  )
}

async function runGraftSemanticMerge(options: {
  clone: string
  cloneClient: GraftClient
  relativePath: string
  localHead: string
  planToken: string
}): Promise<{
  outcome: ReturnType<typeof mergeEidosSystemMetadata>
  unmanagedConflictTables: string[]
}> {
  const { clone, cloneClient, relativePath, localHead, planToken } = options
  let status = await cloneClient.applyMerge(
    clone,
    "origin/main",
    localHead,
    planToken
  )
  if (status.state !== "merging") {
    throw new Error(`Expected merging state, got ${status.state}`)
  }

  const conflictsPage = await cloneClient.listMergeConflicts(
    clone,
    relativePath,
    status.stateToken,
    { limit: 100 }
  )
  const unmanagedConflictTables = conflictsPage.items
    .filter(
      (c) =>
        c.status === "unresolved" &&
        c.table !== undefined &&
        !EIDOS_SYSTEM_METADATA_TABLES.includes(c.table)
    )
    .map((c) => c.table!)

  const workspace = await cloneClient.prepareSemanticMerge(
    clone,
    relativePath,
    PROVIDER,
    EIDOS_SYSTEM_METADATA_TABLES,
    status.stateToken
  )
  const inputPath = (version: "base" | "ours" | "theirs") => {
    const found = workspace.inputs.find((i) => i.version === version)?.file_path
    if (!found) throw new Error(`Missing ${version} snapshot from Graft workspace`)
    return found
  }

  const baseConn = openConn(inputPath("base"), true)
  const oursConn = openConn(inputPath("ours"), true)
  const theirsConn = openConn(inputPath("theirs"), true)
  const resultConn = openConn(workspace.result_path, false)
  let outcome: ReturnType<typeof mergeEidosSystemMetadata>
  try {
    outcome = mergeEidosSystemMetadata({
      base: baseConn,
      ours: oursConn,
      theirs: theirsConn,
      result: resultConn,
      oursKey: workspace.orig_head,
      theirsKey: workspace.merge_head,
      operationInstant: new Date(workspace.prepared_at_unix_ms).toISOString(),
    })
  } finally {
    baseConn.close()
    oursConn.close()
    theirsConn.close()
    resultConn.close()
  }

  if (outcome.outcome === "merged") {
    status = await cloneClient.acceptSemanticMergeResult(
      clone,
      workspace.provider_token,
      outcome.validation,
      outcome.automaticResolutions,
      status.stateToken
    )
    if (status.state === "merging") {
      await cloneClient.continueMerge(
        clone,
        "Merge view row order",
        status.stateToken
      )
    }
  }
  return { outcome, unmanagedConflictTables }
}

async function setupMergePolicy(client: GraftClient, repoDir: string): Promise<void> {
  const current = await client.getMergePolicy(repoDir)
  const columnResolvers: NonNullable<GraftMergePolicy["column_resolvers"]> = {
    ...(current.policy.column_resolvers ?? {}),
    Tasks: { _updated_at: "max_timestamp" },
  }
  for (const sysTable of EIDOS_SYSTEM_METADATA_TABLES) {
    columnResolvers[sysTable] = {
      ...(columnResolvers[sysTable] ?? {}),
      updated_at: "max_timestamp",
    }
  }
  await client.setMergePolicy(
    repoDir,
    {
      ...current.policy,
      version: 1,
      same_row_merge: true,
      default_semantic_keys: ["_id"],
      column_resolvers: columnResolvers,
    },
    current.policy_token
  )
}

describe("Real Graft semantic merge with eidos__view_row_orders", () => {
  it("merges first-time eidos:view-row-order@1 enablement with plain 1.0 offline cell & view edits through real Graft", async () => {
    const root = await fs.mkdtemp(
      path.join(os.tmpdir(), "eidos-graft-row-order-upgrade-")
    )
    const source = path.join(root, "source")
    const remote = path.join(root, "remote")
    const clone = path.join(root, "clone")
    await Promise.all([
      fs.mkdir(source, { recursive: true }),
      fs.mkdir(remote, { recursive: true }),
    ])
    const sourceClient = new GraftClient({
      sdkTransport: new GraftInProcessTransport(),
    })
    const cloneClient = new GraftClient({
      sdkTransport: new GraftInProcessTransport(),
    })
    const relativePath = "tasks.eidos"
    let tableId = ""
    let viewId = ""
    let r1 = ""
    let r2 = ""
    let r3 = ""
    let r4 = ""

    try {
      // Base: plain 1.0 file with 4 rows
      const basePath = path.join(source, relativePath)
      const baseRt = createEidosFile(basePath, {
        title: "Tasks",
        createdAt: "2026-10-01T00:00:00.000Z",
      })
      try {
        const table = baseRt.createTable({
          name: "Tasks",
          fields: [{ name: "Title", type: "text", isRecordLabel: true }],
        })
        tableId = table.id
        viewId = baseRt.createView(table.id, { name: "All", type: "grid" }).id
        r1 = String(baseRt.insertRow(table.id, { Title: "One" })._id)
        r2 = String(baseRt.insertRow(table.id, { Title: "Two" })._id)
        r3 = String(baseRt.insertRow(table.id, { Title: "Three" })._id)
        r4 = String(baseRt.insertRow(table.id, { Title: "Four" })._id)
      } finally {
        baseRt.close()
      }

      await sourceClient.open(source)
      await sourceClient.initialize(source)
      await sourceClient.stageAll(source)
      await sourceClient.commit(source, "Base 1.0")
      const remoteUrl = `fs://${remote}`
      await sourceClient.addRemote(source, "origin", remoteUrl)
      await sourceClient.setMainUpstream(source)
      await sourceClient.push(source)

      await cloneClient.clone(clone, remoteUrl)
      await cloneClient.open(clone)
      await setupMergePolicy(cloneClient, clone)

      // Hosted (source): stays plain 1.0, edits view name AND business cell r2.Title
      const hostedRt = openEidosFile(path.join(source, relativePath))
      try {
        hostedRt.updateView(viewId, { name: "Sprint Board" })
        hostedRt.updateRow(tableId, r2, { Title: "Two (hosted edit)" })
      } finally {
        hostedRt.close()
      }
      await sourceClient.stageAll(source)
      await sourceClient.commit(source, "Hosted plain 1.0 edit")
      await sourceClient.push(source)

      // Local (clone): first-time manual reorder installs eidos:view-row-order@1
      const localRt = openEidosFile(path.join(clone, relativePath))
      try {
        localRt.reorderViewRows({
          viewId,
          rowIds: [r4],
          placement: { position: "start" },
        })
      } finally {
        localRt.close()
      }
      await cloneClient.stageAll(clone)
      const localCommit = await cloneClient.commit(clone, "Local first reorder")

      await cloneClient.fetch(clone)
      const plan = await cloneClient.planMerge(clone, "origin/main", localCommit.id)
      expect(plan.kind).toBe("three_way")

      const { outcome, unmanagedConflictTables } = await runGraftSemanticMerge({
        clone,
        cloneClient,
        relativePath,
        localHead: localCommit.id,
        planToken: plan.planToken,
      })
      expect(unmanagedConflictTables).toEqual([])
      expect(outcome.outcome).toBe("merged")

      // Reopen merged file and verify full integrity, business edit, view edit, and manual order
      const mergedConn = openConn(path.join(clone, relativePath), true)
      try {
        const validation = validateEidosFile(mergedConn, { level: "full" })
        expect(validation.valid).toBe(true)
        const rt = new EidosFileRuntime(mergedConn, true)
        expect(rt.listViews(tableId).find((v) => v.id === viewId)?.name).toBe(
          "Sprint Board"
        )
        expect(rt.getRow(tableId, r2)?.Title).toBe("Two (hosted edit)")
        const order = rt
          .queryRows(tableId, { query: { manualOrderViewId: viewId } })
          .rows.map((r) => r.id)
        expect(order).toEqual([r4, r1, r2, r3])
      } finally {
        mergedConn.close()
      }
    } finally {
      await Promise.allSettled([cloneClient.close(), sourceClient.close()])
      await fs.rm(root, { recursive: true, force: true })
    }
  })

  it("delegates concurrent same-row reorder conflicts in eidos__view_row_orders to Eidos semantic merge", async () => {
    const root = await fs.mkdtemp(
      path.join(os.tmpdir(), "eidos-graft-row-order-concurrent-")
    )
    const source = path.join(root, "source")
    const remote = path.join(root, "remote")
    const clone = path.join(root, "clone")
    await Promise.all([
      fs.mkdir(source, { recursive: true }),
      fs.mkdir(remote, { recursive: true }),
    ])
    const sourceClient = new GraftClient({
      sdkTransport: new GraftInProcessTransport(),
    })
    const cloneClient = new GraftClient({
      sdkTransport: new GraftInProcessTransport(),
    })
    const relativePath = "tasks.eidos"
    let tableId = ""
    let viewId = ""
    let r1 = ""
    let r2 = ""
    let r3 = ""
    let r4 = ""

    try {
      // Base: eidos:view-row-order@1 already enabled with explicit entry for r4
      const basePath = path.join(source, relativePath)
      const baseRt = createEidosFile(basePath, {
        title: "Tasks",
        createdAt: "2026-10-01T00:00:00.000Z",
      })
      try {
        const table = baseRt.createTable({
          name: "Tasks",
          fields: [{ name: "Title", type: "text", isRecordLabel: true }],
        })
        tableId = table.id
        viewId = baseRt.createView(table.id, { name: "All", type: "grid" }).id
        r1 = String(baseRt.insertRow(table.id, { Title: "One" })._id)
        r2 = String(baseRt.insertRow(table.id, { Title: "Two" })._id)
        r3 = String(baseRt.insertRow(table.id, { Title: "Three" })._id)
        r4 = String(baseRt.insertRow(table.id, { Title: "Four" })._id)
        // Place r4 explicitly before r3 in base -> [r1, r2, r4, r3]
        baseRt.reorderViewRows({
          viewId,
          rowIds: [r4],
          placement: { position: "before", anchorRowId: r3 },
        })
      } finally {
        baseRt.close()
      }

      await sourceClient.open(source)
      await sourceClient.initialize(source)
      await sourceClient.stageAll(source)
      await sourceClient.commit(source, "Base with view row order")
      const remoteUrl = `fs://${remote}`
      await sourceClient.addRemote(source, "origin", remoteUrl)
      await sourceClient.setMainUpstream(source)
      await sourceClient.push(source)

      await cloneClient.clone(clone, remoteUrl)
      await cloneClient.open(clone)
      await setupMergePolicy(cloneClient, clone)

      // Local (clone, earlier timestamp): moves r4 after r1 -> [r1, r4, r2, r3]
      const localConn = openConn(path.join(clone, relativePath), false)
      try {
        const localRt = new EidosFileRuntime(localConn, false, {
          nowInstant: () => "2026-10-01T01:00:00.000Z",
        })
        localRt.reorderViewRows({
          viewId,
          rowIds: [r4],
          placement: { position: "after", anchorRowId: r1 },
        })
      } finally {
        localConn.close()
      }
      await cloneClient.stageAll(clone)
      const localCommit = await cloneClient.commit(clone, "Local move r4 after r1")

      // Hosted (source, later timestamp): moves r4 to start -> [r4, r1, r2, r3]
      const hostedConn = openConn(path.join(source, relativePath), false)
      try {
        const hostedRt = new EidosFileRuntime(hostedConn, false, {
          nowInstant: () => "2026-10-01T02:00:00.000Z",
        })
        hostedRt.reorderViewRows({
          viewId,
          rowIds: [r4],
          placement: { position: "start" },
        })
      } finally {
        hostedConn.close()
      }
      await sourceClient.stageAll(source)
      await sourceClient.commit(source, "Hosted move r4 to start")
      await sourceClient.push(source)

      await cloneClient.fetch(clone)
      const plan = await cloneClient.planMerge(clone, "origin/main", localCommit.id)
      expect(plan.kind).toBe("three_way")

      const { outcome, unmanagedConflictTables } = await runGraftSemanticMerge({
        clone,
        cloneClient,
        relativePath,
        localHead: localCommit.id,
        planToken: plan.planToken,
      })
      // Critical assertion: eidos__view_row_orders MUST NOT be classified as an unmanaged data-table conflict!
      expect(unmanagedConflictTables).toEqual([])
      expect(outcome.outcome).toBe("merged")

      const mergedConn = openConn(path.join(clone, relativePath), true)
      try {
        const validation = validateEidosFile(mergedConn, { level: "full" })
        expect(validation.valid).toBe(true)
        const rt = new EidosFileRuntime(mergedConn, true)
        const order = rt
          .queryRows(tableId, { query: { manualOrderViewId: viewId } })
          .rows.map((r) => r.id)
        // Hosted side had the newer updated_at (02:00 > 01:00), so r4 wins at start
        expect(order).toEqual([r4, r1, r2, r3])
      } finally {
        mergedConn.close()
      }
    } finally {
      await Promise.allSettled([cloneClient.close(), sourceClient.close()])
      await fs.rm(root, { recursive: true, force: true })
    }
  })
})
