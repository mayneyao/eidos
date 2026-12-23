import type { SpaceAccessMode, ThreadPermissions } from "./schema"

export interface EidosSchemaImpactWarning {
  code: string
  message?: string
}

export interface EidosSchemaImpactValueChange {
  code: string
  rows: number
}

export interface EidosSchemaImpact {
  classification: "safe" | "explicit-lossy" | "forbidden" | string
  affectedRows: number
  valueChanges: EidosSchemaImpactValueChange[]
  warnings: EidosSchemaImpactWarning[]
}

export type ApprovalTrack = "space" | "extension"

export type ApprovalKind =
  | {
      type: "space.access_escalation"
      spaceId: string
      targetMode: SpaceAccessMode
    }
  | {
      type: "space.eidos_lossy_conversion"
      path: string
      table: string
      field: string
      from: string
      to: string
      impact: EidosSchemaImpact
    }
  | {
      type: "space.archive_delete"
      spaceId: string
      count: number
    }
  | {
      type: "extension.trust"
      name: string
      version?: string
    }

export interface ApprovalRequest {
  requestId: string
  threadId: string
  turnId?: string
  track: ApprovalTrack
  kind: ApprovalKind
  title: string
  detail: string
}

export type ApprovalDecisionValue =
  | "allow_once"
  | "allow_for_thread"
  | "allow_for_scope"
  | "deny"

export interface ApprovalDecision {
  decision: ApprovalDecisionValue
  note?: string
  updatedPermissions?: Partial<ThreadPermissions>
}

export function isApprovalAllowed(decision: ApprovalDecisionValue): boolean {
  return (
    decision === "allow_once" ||
    decision === "allow_for_thread" ||
    decision === "allow_for_scope"
  )
}
