/**
 * Host-side registry for editors that can flush an unsubmitted draft on
 * demand (currently the record body editor, see #457).
 *
 * Editors report through `onPendingEditChange(id, pending, save?)`: editors
 * without a draft flush (grid cells, popovers, …) register no callback and
 * never gate navigation. When a save is supplied it is kept only while the
 * editor reports pending, and dropped as soon as the editor is clean or
 * unmounts.
 */
export type PendingEditSave = () => Promise<boolean>

export class PendingEditSaveRegistry {
  private readonly saves = new Map<string, PendingEditSave>()

  /** Record one editor's pending state and optional draft flush. */
  update(
    editorId: string,
    pending: boolean,
    save?: PendingEditSave | null
  ): void {
    if (pending && save) this.saves.set(editorId, save)
    else this.saves.delete(editorId)
  }

  /** Whether any registered save callback is currently retained. */
  get hasSaves(): boolean {
    return this.saves.size > 0
  }

  /**
   * Await every retained save in registration order. Resolves false on the
   * first save that reports failure or throws; remaining saves still run so
   * independent drafts are not stranded, but the caller must not navigate.
   * Editors without a save callback are never invoked.
   */
  async flush(): Promise<boolean> {
    let ok = true
    for (const save of [...this.saves.values()]) {
      try {
        if (!(await save())) ok = false
      } catch {
        ok = false
      }
    }
    return ok
  }

  clear(): void {
    this.saves.clear()
  }
}
