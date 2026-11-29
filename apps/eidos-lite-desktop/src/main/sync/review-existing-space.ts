import { dialog, type BrowserWindow } from "electron"
import type {
  SpaceSyncHistoryStatus,
  SpaceVersionPathChange,
} from "../../shared/contracts"
import type { EidosLiteMessageValues } from "../../shared/i18n"

export async function reviewExistingSpace(
  parent: BrowserWindow,
  target: { displayName: string; remoteUrl: string },
  related: boolean,
  history: SpaceSyncHistoryStatus | undefined,
  paths: SpaceVersionPathChange[],
  t: (message: string, values?: EidosLiteMessageValues) => string,
  signal: AbortSignal
): Promise<boolean> {
  const summary = related
    ? t("Local-only checkpoints: {ahead}. Remote-only checkpoints: {behind}.", {
        ahead: history?.ahead ?? 0,
        behind: history?.behind ?? 0,
      })
    : t(
        "These Spaces have no verified common history. Open the remote Space in a separate folder to reconcile your files."
      )
  const pageSize = 15
  for (let start = 0; ; start += pageSize) {
    signal.throwIfAborted()
    const page = paths.slice(start, start + pageSize)
    const detail = [
      new URL(target.remoteUrl).pathname,
      summary,
      t("Files that differ: {count}", { count: paths.length }),
      ...page.map(
        (item) =>
          `${item.change === "added" ? "+" : item.change === "deleted" ? "−" : "∆"} ${item.path}`
      ),
    ].join("\n")
    const buttons = related
      ? [t("Cancel"), t("Connect to existing Space")]
      : [t("Close")]
    const more = start + pageSize < paths.length
    if (more) buttons.push(t("Show more files"))
    const { response } = await dialog.showMessageBox(parent, {
      type: related ? "question" : "info",
      message: target.displayName,
      detail,
      buttons,
      defaultId: 0,
      cancelId: 0,
      noLink: true,
      signal,
    })
    if (!more || response !== buttons.length - 1)
      return related && response === 1
  }
}
