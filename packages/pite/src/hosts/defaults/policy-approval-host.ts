import type {
  ApprovalDecision,
  ApprovalRequest,
} from "../../protocol/approvals"
import type { ApprovalHost } from "../approval-host"

export type PolicyApprovalMode = "fail" | "auto-workspace" | "allow-all"

export class PolicyApprovalHost implements ApprovalHost {
  constructor(
    private readonly mode: PolicyApprovalMode = "fail",
    private readonly customHandler?: (
      req: ApprovalRequest & { signal?: AbortSignal }
    ) => Promise<ApprovalDecision>
  ) {}

  async requestApproval(
    req: ApprovalRequest & { signal?: AbortSignal }
  ): Promise<ApprovalDecision> {
    if (this.customHandler) {
      return this.customHandler(req)
    }
    if (this.mode === "allow-all") {
      return { decision: "allow_once" }
    }
    if (this.mode === "auto-workspace") {
      if (
        req.kind.type === "space.access_escalation" &&
        req.kind.targetMode === "write"
      ) {
        return { decision: "allow_for_thread" }
      }
      return {
        decision: "deny",
        note: `Blocked by auto-workspace policy (${req.kind.type})`,
      }
    }
    return {
      decision: "deny",
      note: `Non-interactive approval denied (${req.kind.type})`,
    }
  }
}
