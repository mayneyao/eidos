import type { ApprovalDecision, ApprovalRequest } from "../protocol/approvals"

export interface ApprovalHost {
  requestApproval(
    req: ApprovalRequest & { signal?: AbortSignal }
  ): Promise<ApprovalDecision>
}
