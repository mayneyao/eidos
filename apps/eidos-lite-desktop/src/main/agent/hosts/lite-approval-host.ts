import type {
  ApprovalDecision,
  ApprovalHost,
  ApprovalRequest,
} from "@eidos.space/pite/client"
import { dialog, type BrowserWindow } from "electron"
import type { EidosLiteMessageValues } from "../../../shared/i18n"

export interface LiteApprovalHostDeps {
  resolveWindow: (threadId: string) => BrowserWindow | undefined
  isEnabled: () => Promise<boolean>
  mainText: (message: string, values?: EidosLiteMessageValues) => string
}

/**
 * Electron Main ApprovalHost adapter mapping Pite's approval
 * requests (`space.*`, `extension.trust`) to native
 * `dialog.showMessageBox` confirmations with window-lifetime guards.
 */
export function createLiteApprovalHost(
  deps: LiteApprovalHostDeps
): ApprovalHost {
  return {
    async requestApproval(
      req: ApprovalRequest & { signal?: AbortSignal }
    ): Promise<ApprovalDecision> {
      try {
        if (req.signal?.aborted) return { decision: "deny", note: "aborted" }
        if (!(await deps.isEnabled())) {
          return { decision: "deny", note: "Pite is disabled" }
        }
        const parent = deps.resolveWindow(req.threadId)
        if (!parent || parent.isDestroyed()) {
          return { decision: "deny", note: "No active window" }
        }

        let approveLabel = deps.mainText("Allow")
        if (req.kind.type === "space.access_escalation") {
          approveLabel = deps.mainText("Full access")
        } else if (req.kind.type === "space.eidos_lossy_conversion") {
          approveLabel = deps.mainText("Convert")
        } else if (req.kind.type === "space.archive_delete") {
          approveLabel = deps.mainText("Delete permanently")
        } else if (req.kind.type === "extension.trust") {
          approveLabel = deps.mainText("Trust and enable")
        }

        const result = await dialog.showMessageBox(parent, {
          type: "warning",
          message: String(req.title ?? "").slice(0, 400),
          detail: String(req.detail ?? "").slice(0, 1600),
          buttons: [deps.mainText("Cancel"), approveLabel],
          defaultId: 0,
          cancelId: 0,
          noLink: true,
        })

        if (
          result.response !== 1 ||
          req.signal?.aborted ||
          parent.isDestroyed() ||
          !(await deps.isEnabled())
        ) {
          return { decision: "deny" }
        }

        return {
          decision:
            req.kind.type === "space.access_escalation"
              ? "allow_for_scope"
              : "allow_once",
        }
      } catch {
        return { decision: "deny" }
      }
    },
  }
}
