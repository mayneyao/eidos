//! Canonical shared peer sync state machine for desktop and mobile hosts.
//! Pure, deterministic, stateless JSON RPC dispatched via `peer:<operation>`.

use anyhow::{anyhow, ensure, Result};
use serde_json::{json, Value};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PeerSyncStage {
    Connecting,
    Checkpointing,
    Uploading,
    Merging,
    PlanningDownload,
    Downloading,
    Applying,
    Finalizing,
    Refreshing,
    Completed,
    Review,
    Failed,
}

impl PeerSyncStage {
    pub fn wire_id(self) -> &'static str {
        match self {
            Self::Connecting => "connecting",
            Self::Checkpointing => "checkpointing",
            Self::Uploading => "uploading",
            Self::Merging => "merging",
            Self::PlanningDownload => "planning_download",
            Self::Downloading => "downloading",
            Self::Applying => "applying",
            Self::Finalizing => "finalizing",
            Self::Refreshing => "refreshing",
            Self::Completed => "completed",
            Self::Review => "review",
            Self::Failed => "failed",
        }
    }

    pub fn label(self) -> &'static str {
        match self {
            Self::Connecting => "正在寻找并连接电脑",
            Self::Checkpointing => "保存本机版本",
            Self::Uploading => "发送本机版本",
            Self::Merging => "电脑正在合并版本",
            Self::PlanningDownload => "获取清单",
            Self::Downloading => "下载数据",
            Self::Applying => "写入文件",
            Self::Finalizing => "正在完成下载",
            Self::Refreshing => "正在刷新本地文件列表",
            Self::Completed => "completed",
            Self::Review => "review",
            Self::Failed => "failed",
        }
    }

    pub fn activity(self) -> &'static str {
        match self {
            Self::Completed => "completed",
            Self::Review => "review",
            Self::Failed => "failed",
            Self::Connecting
            | Self::Checkpointing
            | Self::Uploading
            | Self::Merging
            | Self::PlanningDownload
            | Self::Downloading
            | Self::Applying
            | Self::Finalizing
            | Self::Refreshing => "syncing",
        }
    }

    pub fn parse(raw: &str) -> Option<Self> {
        match raw.trim() {
            "connecting" | "正在寻找并连接电脑" | "正在查找已配对电脑" => {
                Some(Self::Connecting)
            }
            "checkpointing" | "保存本机版本" | "保存本地版本" => {
                Some(Self::Checkpointing)
            }
            "uploading" | "发送本机版本" => Some(Self::Uploading),
            "merging" | "电脑正在合并版本" => Some(Self::Merging),
            "planning_download" | "获取清单" => Some(Self::PlanningDownload),
            "downloading" | "下载数据" => Some(Self::Downloading),
            "applying" | "写入文件" => Some(Self::Applying),
            "finalizing" | "正在完成下载" => Some(Self::Finalizing),
            "refreshing" | "正在刷新本地文件列表" => Some(Self::Refreshing),
            "completed" => Some(Self::Completed),
            "review" => Some(Self::Review),
            "failed" => Some(Self::Failed),
            _ => None,
        }
    }

    pub fn resolve_download(self, download_planned: bool) -> Self {
        match self {
            Self::PlanningDownload | Self::Downloading => {
                if download_planned {
                    Self::Downloading
                } else {
                    Self::PlanningDownload
                }
            }
            other => other,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PeerSpaceSyncState {
    Synced,
    PendingUpload,
    OfflineBackoff,
    NeedsAttention,
}

impl PeerSpaceSyncState {
    pub fn wire_id(self) -> &'static str {
        match self {
            Self::Synced => "synced",
            Self::PendingUpload => "pending_upload",
            Self::OfflineBackoff => "offline_backoff",
            Self::NeedsAttention => "needs_attention",
        }
    }

    pub fn parse(raw: &str) -> Option<Self> {
        match raw.trim() {
            "synced" | "SYNCED" => Some(Self::Synced),
            "pending_upload" | "pendingUpload" | "PENDING_UPLOAD" => Some(Self::PendingUpload),
            "offline_backoff" | "offlineBackoff" | "OFFLINE_BACKOFF" => Some(Self::OfflineBackoff),
            "needs_attention" | "needsAttention" | "NEEDS_ATTENTION" => Some(Self::NeedsAttention),
            _ => None,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PeerAttentionReason {
    Revoked,
    SpaceClosed,
    Diverged,
    PeerChanged,
    IncompatibleGateway,
    SeedRefused,
    PayloadTooLarge,
    Other,
}

impl PeerAttentionReason {
    pub fn wire_id(self) -> &'static str {
        match self {
            Self::Revoked => "revoked",
            Self::SpaceClosed => "space_closed",
            Self::Diverged => "diverged",
            Self::PeerChanged => "peer_changed",
            Self::IncompatibleGateway => "incompatible_gateway",
            Self::SeedRefused => "seed_refused",
            Self::PayloadTooLarge => "payload_too_large",
            Self::Other => "other",
        }
    }

    pub fn parse(raw: &str) -> Option<Self> {
        match raw.trim() {
            "revoked" | "REVOKED" => Some(Self::Revoked),
            "space_closed" | "spaceClosed" | "SPACE_CLOSED" => Some(Self::SpaceClosed),
            "diverged" | "DIVERGED" => Some(Self::Diverged),
            "peer_changed" | "peerChanged" | "PEER_CHANGED" => Some(Self::PeerChanged),
            "incompatible_gateway"
            | "incompatibleGateway"
            | "INCOMPATIBLE_GATEWAY"
            | "old_gateway" => Some(Self::IncompatibleGateway),
            "seed_refused" | "seedRefused" | "SEED_REFUSED" => Some(Self::SeedRefused),
            "payload_too_large" | "payloadTooLarge" | "PAYLOAD_TOO_LARGE" => {
                Some(Self::PayloadTooLarge)
            }
            "other" | "OTHER" => Some(Self::Other),
            _ => None,
        }
    }

    pub fn is_non_transient(self) -> bool {
        matches!(
            self,
            Self::Revoked | Self::SpaceClosed | Self::Diverged | Self::IncompatibleGateway
        )
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PeerSpaceStatus {
    pub last_attempt_at_ms: Option<i64>,
    pub last_success_at_ms: Option<i64>,
    pub pending_upload: bool,
    pub state: PeerSpaceSyncState,
    pub attention_reason: Option<PeerAttentionReason>,
    pub detail: Option<String>,
    pub consecutive_failures: u32,
    pub next_retry_at_ms: Option<i64>,
}

impl Default for PeerSpaceStatus {
    fn default() -> Self {
        Self {
            last_attempt_at_ms: None,
            last_success_at_ms: None,
            pending_upload: false,
            state: PeerSpaceSyncState::Synced,
            attention_reason: None,
            detail: None,
            consecutive_failures: 0,
            next_retry_at_ms: None,
        }
    }
}

impl PeerSpaceStatus {
    fn from_value(value: Option<&Value>) -> Self {
        let Some(object) = value.and_then(Value::as_object) else {
            return Self::default();
        };
        let state = object
            .get("state")
            .and_then(Value::as_str)
            .and_then(PeerSpaceSyncState::parse)
            .unwrap_or(PeerSpaceSyncState::Synced);
        let attention_reason = object
            .get("attentionReason")
            .and_then(Value::as_str)
            .and_then(PeerAttentionReason::parse);
        let detail = object
            .get("detail")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|text| !text.is_empty())
            .map(str::to_string);
        let consecutive_failures = object
            .get("consecutiveFailures")
            .and_then(Value::as_i64)
            .map(|value| value.max(0) as u32)
            .unwrap_or(0);
        Self {
            last_attempt_at_ms: object.get("lastAttemptAtMs").and_then(Value::as_i64),
            last_success_at_ms: object.get("lastSuccessAtMs").and_then(Value::as_i64),
            pending_upload: object
                .get("pendingUpload")
                .and_then(Value::as_bool)
                .unwrap_or(false),
            state,
            attention_reason,
            detail,
            consecutive_failures,
            next_retry_at_ms: object.get("nextRetryAtMs").and_then(Value::as_i64),
        }
    }

    fn to_value(&self) -> Value {
        json!({
            "lastAttemptAtMs": self.last_attempt_at_ms,
            "lastSuccessAtMs": self.last_success_at_ms,
            "pendingUpload": self.pending_upload,
            "state": self.state.wire_id(),
            "attentionReason": self.attention_reason.map(PeerAttentionReason::wire_id),
            "detail": self.detail,
            "consecutiveFailures": self.consecutive_failures,
            "nextRetryAtMs": self.next_retry_at_ms,
        })
    }
}

pub fn backoff_millis(consecutive_failures: u32) -> u64 {
    match consecutive_failures {
        0 => 0,
        1 => 30_000,
        2 => 60_000,
        3 => 120_000,
        4 => 300_000,
        _ => 600_000,
    }
}

fn normalized_opt_str(value: Option<&Value>) -> Option<String> {
    value
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|text| !text.is_empty())
        .map(str::to_string)
}

fn required_i64(request: &Value, field: &str) -> Result<i64> {
    request
        .get(field)
        .and_then(Value::as_i64)
        .ok_or_else(|| anyhow!("Missing or invalid integer field: {field}"))
}

fn seed_decision(request: &Value) -> Value {
    let seeded = request.get("seeded").and_then(Value::as_bool);
    let already_seeded = request
        .get("alreadySeeded")
        .and_then(Value::as_bool)
        .unwrap_or(false);
    let reason = normalized_opt_str(request.get("reason"));

    match seeded {
        Some(true) => json!({ "action": "proceed", "reason": Value::Null }),
        None => {
            let effective_reason = match reason.as_deref() {
                Some("already_seeded") => None,
                _ => reason,
            };
            json!({ "action": "refuse", "reason": effective_reason })
        }
        Some(false) => {
            if already_seeded || reason.as_deref() == Some("already_seeded") {
                json!({ "action": "proceed", "reason": Value::Null })
            } else if let Some(reason) = reason {
                json!({ "action": "refuse", "reason": reason })
            } else {
                json!({ "action": "probe_incoming_ref", "reason": Value::Null })
            }
        }
    }
}

fn parse_incoming_main_ref(request: &Value) -> Result<Value> {
    let status_raw = request
        .get("status")
        .and_then(Value::as_u64)
        .ok_or_else(|| anyhow!("Missing or invalid HTTP status"))?;
    ensure!(
        status_raw <= u16::MAX as u64,
        "HTTP status out of range: {status_raw}"
    );
    let status = status_raw as u16;
    if status == 404 {
        return Ok(json!({ "ok": true, "ref": Value::Null }));
    }
    if status == 401 {
        return Ok(json!({ "ok": false, "errorKind": "unauthorized", "status": status }));
    }
    if status != 200 {
        return Ok(json!({ "ok": false, "errorKind": "http_error", "status": status }));
    }
    let body = request
        .get("body")
        .and_then(Value::as_str)
        .unwrap_or_default();
    let bytes = body.as_bytes();
    if bytes.len() > 66 {
        return Ok(json!({ "ok": true, "ref": Value::Null }));
    }
    let trimmed = if let Some(stripped) = bytes.strip_suffix(b"\r\n") {
        stripped
    } else if let Some(stripped) = bytes.strip_suffix(b"\n") {
        stripped
    } else {
        bytes
    };
    let valid = trimmed.len() == 64
        && trimmed
            .iter()
            .all(|byte| matches!(byte, b'0'..=b'9' | b'a'..=b'f'));
    if !valid {
        return Ok(json!({ "ok": true, "ref": Value::Null }));
    }
    let hex = std::str::from_utf8(trimmed)?;
    Ok(json!({ "ok": true, "ref": hex }))
}

fn should_attempt_auto_receive(request: &Value) -> Result<Value> {
    let now_ms = required_i64(request, "nowMs")?;
    let attention_reason = request
        .get("attentionReason")
        .and_then(Value::as_str)
        .and_then(PeerAttentionReason::parse);
    if attention_reason.is_some_and(PeerAttentionReason::is_non_transient) {
        return Ok(json!({ "allowed": false }));
    }
    if let Some(next_retry_at_ms) = request.get("nextRetryAtMs").and_then(Value::as_i64) {
        if next_retry_at_ms > now_ms {
            return Ok(json!({ "allowed": false }));
        }
    }
    Ok(json!({ "allowed": true }))
}

fn transition_auto_outcome(request: &Value) -> Result<Value> {
    let now_ms = required_i64(request, "nowMs")?;
    let previous = PeerSpaceStatus::from_value(request.get("previous"));
    let outcome = request
        .get("outcome")
        .and_then(Value::as_str)
        .ok_or_else(|| anyhow!("Missing outcome"))?
        .trim();
    let skip_reason = normalized_opt_str(request.get("skipReason"));
    let failure_kind = normalized_opt_str(request.get("failureKind"));
    let detail = normalized_opt_str(request.get("detail"));

    let next = match outcome {
        "updated" => PeerSpaceStatus {
            last_attempt_at_ms: Some(now_ms),
            last_success_at_ms: Some(now_ms),
            pending_upload: false,
            state: PeerSpaceSyncState::Synced,
            attention_reason: None,
            detail: None,
            consecutive_failures: 0,
            next_retry_at_ms: None,
        },
        "unchanged" => PeerSpaceStatus {
            last_attempt_at_ms: Some(now_ms),
            last_success_at_ms: previous.last_success_at_ms,
            pending_upload: false,
            state: PeerSpaceSyncState::Synced,
            attention_reason: None,
            detail: None,
            consecutive_failures: 0,
            next_retry_at_ms: None,
        },
        "skipped" => match skip_reason.as_deref() {
            Some(
                "drafts" | "editor_open" | "editorOpen" | "cancelled" | "not_initialized"
                | "notInitialized",
            )
            | None => previous,
            Some("local_changes" | "localChanges") => PeerSpaceStatus {
                last_attempt_at_ms: Some(now_ms),
                last_success_at_ms: previous.last_success_at_ms,
                pending_upload: true,
                state: PeerSpaceSyncState::PendingUpload,
                attention_reason: None,
                detail,
                consecutive_failures: 0,
                next_retry_at_ms: None,
            },
            Some("diverged") => PeerSpaceStatus {
                last_attempt_at_ms: Some(now_ms),
                last_success_at_ms: previous.last_success_at_ms,
                pending_upload: true,
                state: PeerSpaceSyncState::NeedsAttention,
                attention_reason: Some(PeerAttentionReason::Diverged),
                detail,
                consecutive_failures: 0,
                next_retry_at_ms: None,
            },
            Some("peer_changed" | "peerChanged") => PeerSpaceStatus {
                last_attempt_at_ms: Some(now_ms),
                last_success_at_ms: previous.last_success_at_ms,
                pending_upload: previous.pending_upload,
                state: PeerSpaceSyncState::NeedsAttention,
                attention_reason: Some(PeerAttentionReason::PeerChanged),
                detail,
                consecutive_failures: 0,
                next_retry_at_ms: None,
            },
            Some("incompatible_gateway" | "incompatibleGateway" | "old_gateway") => {
                PeerSpaceStatus {
                    last_attempt_at_ms: Some(now_ms),
                    last_success_at_ms: previous.last_success_at_ms,
                    pending_upload: previous.pending_upload,
                    state: PeerSpaceSyncState::NeedsAttention,
                    attention_reason: Some(PeerAttentionReason::IncompatibleGateway),
                    detail,
                    consecutive_failures: 0,
                    next_retry_at_ms: None,
                }
            }
            Some(_) => previous,
        },
        "failed" => match failure_kind.as_deref() {
            Some("revoked" | "unauthorized") => PeerSpaceStatus {
                last_attempt_at_ms: Some(now_ms),
                last_success_at_ms: previous.last_success_at_ms,
                pending_upload: previous.pending_upload,
                state: PeerSpaceSyncState::NeedsAttention,
                attention_reason: Some(PeerAttentionReason::Revoked),
                detail,
                consecutive_failures: 0,
                next_retry_at_ms: None,
            },
            Some("space_closed" | "spaceClosed") => PeerSpaceStatus {
                last_attempt_at_ms: Some(now_ms),
                last_success_at_ms: previous.last_success_at_ms,
                pending_upload: previous.pending_upload,
                state: PeerSpaceSyncState::NeedsAttention,
                attention_reason: Some(PeerAttentionReason::SpaceClosed),
                detail,
                consecutive_failures: 0,
                next_retry_at_ms: None,
            },
            _ => {
                let failures = previous.consecutive_failures.saturating_add(1);
                let backoff = backoff_millis(failures) as i64;
                PeerSpaceStatus {
                    last_attempt_at_ms: Some(now_ms),
                    last_success_at_ms: previous.last_success_at_ms,
                    pending_upload: previous.pending_upload,
                    state: PeerSpaceSyncState::OfflineBackoff,
                    attention_reason: None,
                    detail,
                    consecutive_failures: failures,
                    next_retry_at_ms: Some(now_ms.saturating_add(backoff)),
                }
            }
        },
        other => return Err(anyhow!("Unsupported auto outcome: {other}")),
    };

    Ok(next.to_value())
}

fn transition_manual_result(request: &Value) -> Result<Value> {
    let now_ms = required_i64(request, "nowMs")?;
    let previous = PeerSpaceStatus::from_value(request.get("previous"));
    let ok = request
        .get("ok")
        .and_then(Value::as_bool)
        .ok_or_else(|| anyhow!("Missing boolean field: ok"))?;
    let error_kind = normalized_opt_str(request.get("errorKind"));
    let detail = normalized_opt_str(request.get("detail"));

    if ok {
        return Ok(PeerSpaceStatus {
            last_attempt_at_ms: Some(now_ms),
            last_success_at_ms: Some(now_ms),
            pending_upload: false,
            state: PeerSpaceSyncState::Synced,
            attention_reason: None,
            detail: None,
            consecutive_failures: 0,
            next_retry_at_ms: None,
        }
        .to_value());
    }

    let attention = match error_kind.as_deref() {
        Some("unauthorized" | "revoked") => Some(PeerAttentionReason::Revoked),
        Some("space_closed" | "spaceClosed") => Some(PeerAttentionReason::SpaceClosed),
        Some("payload_too_large" | "payloadTooLarge") => Some(PeerAttentionReason::PayloadTooLarge),
        Some("seed_refused" | "seedRefused") => Some(PeerAttentionReason::SeedRefused),
        Some("incompatible_gateway" | "incompatibleGateway" | "old_gateway") => {
            Some(PeerAttentionReason::IncompatibleGateway)
        }
        Some("conflict_review" | "conflictReview" | "needs_merge" | "needsMerge" | "diverged") => {
            Some(PeerAttentionReason::Diverged)
        }
        Some("peer_changed" | "peerChanged") => Some(PeerAttentionReason::PeerChanged),
        _ => None,
    };

    let next = if let Some(reason) = attention {
        PeerSpaceStatus {
            last_attempt_at_ms: Some(now_ms),
            last_success_at_ms: previous.last_success_at_ms,
            pending_upload: previous.pending_upload,
            state: PeerSpaceSyncState::NeedsAttention,
            attention_reason: Some(reason),
            detail,
            consecutive_failures: 0,
            next_retry_at_ms: None,
        }
    } else {
        let failures = previous.consecutive_failures.saturating_add(1);
        let backoff = backoff_millis(failures) as i64;
        PeerSpaceStatus {
            last_attempt_at_ms: Some(now_ms),
            last_success_at_ms: previous.last_success_at_ms,
            pending_upload: previous.pending_upload,
            state: PeerSpaceSyncState::OfflineBackoff,
            attention_reason: None,
            detail,
            consecutive_failures: failures,
            next_retry_at_ms: Some(now_ms.saturating_add(backoff)),
        }
    };

    Ok(next.to_value())
}

fn resolve_stage(request: &Value) -> Result<Value> {
    let current = request
        .get("current")
        .and_then(Value::as_str)
        .ok_or_else(|| anyhow!("Missing string field: current"))?;
    let stage = PeerSyncStage::parse(current)
        .ok_or_else(|| anyhow!("Unknown peer sync stage: {current}"))?;
    let download_planned = request
        .get("downloadPlanned")
        .and_then(Value::as_bool)
        .unwrap_or(false);
    let resolved = stage.resolve_download(download_planned);
    Ok(json!({
        "stage": resolved.wire_id(),
        "label": resolved.label(),
        "activity": resolved.activity(),
    }))
}

fn classify_error(request: &Value) -> Value {
    let message = request
        .get("message")
        .and_then(Value::as_str)
        .unwrap_or_default();
    let status = request
        .get("status")
        .and_then(Value::as_u64)
        .and_then(|value| u16::try_from(value).ok());
    let lower = message.to_ascii_lowercase();

    let kind = if lower.contains("cancelled")
        || lower.contains("canceled")
        || message.contains("已停止")
        || message.contains("已取消")
    {
        "cancelled"
    } else if status == Some(413)
        || message.contains("413")
        || lower.contains("request too large")
        || lower.contains("payload too large")
        || lower.contains("exceeds 256")
        || lower.contains("256 mib")
        || lower.contains("too large")
        || message.contains("超过电脑单次接收上限")
    {
        "payload_too_large"
    } else if lower.contains("pairing code expired") || message.contains("配对码已过期") {
        "pairing_expired"
    } else if lower.contains("space is closed")
        || lower.contains("space_closed")
        || message.contains("电脑已关闭此 Space")
    {
        "space_closed"
    } else if status == Some(401)
        || lower.contains("device is not authorized")
        || lower.contains("not authorized")
        || lower.contains("unauthorized")
        || message.contains("电脑尚未授权此手机")
        || message.contains("设备授权已撤销")
    {
        "unauthorized"
    } else if lower.contains("conflict_review")
        || lower.contains("needs_review")
        || lower.contains("conflict review")
        || message.contains("处理冲突")
    {
        "conflict_review"
    } else if lower.contains("needs_merge")
        || lower.contains("needs merge")
        || lower.contains("diverged")
        || message.contains("版本已分叉")
    {
        "needs_merge"
    } else if lower.contains("incompatible_gateway")
        || lower.contains("old_gateway")
        || message.contains("请更新电脑端")
    {
        "incompatible_gateway"
    } else if lower.contains("seed_refused")
        || lower.contains("not_reviewed")
        || lower.contains("base_not_exported")
        || message.contains("同步基线")
        || message.contains("尚未审阅导出")
        || message.contains("未导出基线")
    {
        "seed_refused"
    } else if lower.contains("timed out")
        || lower.contains("timeout")
        || lower.contains("connection refused")
        || lower.contains("unreachable")
        || lower.contains("offline")
        || lower.contains("cannot connect")
        || lower.contains("network")
        || message.contains("未找到已配对电脑")
        || message.contains("无法连接电脑")
    {
        "offline"
    } else {
        "unknown"
    };

    json!({ "kind": kind })
}

pub fn execute(operation: &str, request: Value) -> Result<Value> {
    match operation {
        "seedDecision" => Ok(seed_decision(&request)),
        "parseIncomingMainRef" => parse_incoming_main_ref(&request),
        "backoffMillis" => {
            let failures = request
                .get("consecutiveFailures")
                .and_then(Value::as_i64)
                .ok_or_else(|| anyhow!("Missing or invalid integer field: consecutiveFailures"))?
                .max(0) as u32;
            Ok(json!({ "backoffMs": backoff_millis(failures) }))
        }
        "shouldAttemptAutoReceive" => should_attempt_auto_receive(&request),
        "transitionAutoOutcome" => transition_auto_outcome(&request),
        "transitionManualResult" => transition_manual_result(&request),
        "resolveStage" => resolve_stage(&request),
        "classifyError" => Ok(classify_error(&request)),
        _ => Err(anyhow!("Unsupported peer state operation: {operation}")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn seed_decision_follows_section_5_contract() -> Result<()> {
        assert_eq!(
            execute("seedDecision", json!({ "seeded": true }))?,
            json!({ "action": "proceed", "reason": Value::Null })
        );
        assert_eq!(
            execute(
                "seedDecision",
                json!({ "seeded": Value::Null, "reason": "already_seeded" })
            )?,
            json!({ "action": "refuse", "reason": Value::Null })
        );
        assert_eq!(
            execute("seedDecision", json!({ "reason": "not_reviewed" }))?,
            json!({ "action": "refuse", "reason": "not_reviewed" })
        );
        assert_eq!(
            execute("seedDecision", json!({ "seeded": "true" }))?,
            json!({ "action": "refuse", "reason": Value::Null })
        );
        assert_eq!(
            execute(
                "seedDecision",
                json!({ "seeded": false, "alreadySeeded": true })
            )?,
            json!({ "action": "proceed", "reason": Value::Null })
        );
        assert_eq!(
            execute(
                "seedDecision",
                json!({ "seeded": false, "reason": "already_seeded" })
            )?,
            json!({ "action": "proceed", "reason": Value::Null })
        );
        assert_eq!(
            execute(
                "seedDecision",
                json!({ "seeded": false, "reason": "base_not_exported" })
            )?,
            json!({ "action": "refuse", "reason": "base_not_exported" })
        );
        assert_eq!(
            execute("seedDecision", json!({ "seeded": false, "reason": "   " }))?,
            json!({ "action": "probe_incoming_ref", "reason": Value::Null })
        );
        assert_eq!(
            execute("seedDecision", json!({ "seeded": false }))?,
            json!({ "action": "probe_incoming_ref", "reason": Value::Null })
        );
        Ok(())
    }

    #[test]
    fn parse_incoming_main_ref_validates_strict_hex_and_length() -> Result<()> {
        let valid_hex = "0123456789abcdef".repeat(4);
        assert_eq!(
            execute(
                "parseIncomingMainRef",
                json!({ "status": 200, "body": valid_hex })
            )?,
            json!({ "ok": true, "ref": valid_hex })
        );
        assert_eq!(
            execute(
                "parseIncomingMainRef",
                json!({ "status": 200, "body": format!("{valid_hex}\n") })
            )?,
            json!({ "ok": true, "ref": valid_hex })
        );
        assert_eq!(
            execute(
                "parseIncomingMainRef",
                json!({ "status": 200, "body": format!("{valid_hex}\r\n") })
            )?,
            json!({ "ok": true, "ref": valid_hex })
        );
        assert_eq!(
            execute(
                "parseIncomingMainRef",
                json!({ "status": 200, "body": format!("{valid_hex}\n\n") })
            )?,
            json!({ "ok": true, "ref": Value::Null })
        );
        assert_eq!(
            execute(
                "parseIncomingMainRef",
                json!({ "status": 200, "body": format!("{valid_hex} extra") })
            )?,
            json!({ "ok": true, "ref": Value::Null })
        );
        assert_eq!(
            execute(
                "parseIncomingMainRef",
                json!({ "status": 200, "body": valid_hex.to_ascii_uppercase() })
            )?,
            json!({ "ok": true, "ref": Value::Null })
        );
        assert_eq!(
            execute("parseIncomingMainRef", json!({ "status": 404, "body": "" }))?,
            json!({ "ok": true, "ref": Value::Null })
        );
        assert_eq!(
            execute(
                "parseIncomingMainRef",
                json!({ "status": 401, "body": "Device is not authorized" })
            )?,
            json!({ "ok": false, "errorKind": "unauthorized", "status": 401 })
        );
        assert_eq!(
            execute(
                "parseIncomingMainRef",
                json!({ "status": 503, "body": "busy" })
            )?,
            json!({ "ok": false, "errorKind": "http_error", "status": 503 })
        );
        Ok(())
    }

    #[test]
    fn backoff_curve_is_bounded() -> Result<()> {
        let cases = [
            (0, 0),
            (1, 30_000),
            (2, 60_000),
            (3, 120_000),
            (4, 300_000),
            (5, 600_000),
            (9, 600_000),
        ];
        for (failures, expected) in cases {
            assert_eq!(
                execute("backoffMillis", json!({ "consecutiveFailures": failures }))?,
                json!({ "backoffMs": expected })
            );
        }
        Ok(())
    }

    #[test]
    fn should_attempt_auto_receive_respects_non_transient_and_backoff() -> Result<()> {
        for blocked in [
            "revoked",
            "space_closed",
            "diverged",
            "incompatible_gateway",
        ] {
            assert_eq!(
                execute(
                    "shouldAttemptAutoReceive",
                    json!({ "state": "needs_attention", "attentionReason": blocked, "nowMs": 1_000 })
                )?,
                json!({ "allowed": false })
            );
        }
        for allowed in ["peer_changed", "seed_refused", "payload_too_large", "other"] {
            assert_eq!(
                execute(
                    "shouldAttemptAutoReceive",
                    json!({ "state": "needs_attention", "attentionReason": allowed, "nowMs": 1_000 })
                )?,
                json!({ "allowed": true })
            );
        }
        assert_eq!(
            execute(
                "shouldAttemptAutoReceive",
                json!({ "state": "offline_backoff", "nextRetryAtMs": 2_000, "nowMs": 1_000 })
            )?,
            json!({ "allowed": false })
        );
        assert_eq!(
            execute(
                "shouldAttemptAutoReceive",
                json!({ "state": "offline_backoff", "nextRetryAtMs": 1_000, "nowMs": 1_000 })
            )?,
            json!({ "allowed": true })
        );
        Ok(())
    }

    #[test]
    fn transition_auto_outcome_preserves_s3_semantics() -> Result<()> {
        let updated = execute(
            "transitionAutoOutcome",
            json!({ "outcome": "updated", "nowMs": 10_000 }),
        )?;
        assert_eq!(updated["state"], "synced");
        assert_eq!(updated["lastSuccessAtMs"], 10_000);
        assert_eq!(updated["consecutiveFailures"], 0);

        let unchanged = execute(
            "transitionAutoOutcome",
            json!({ "previous": updated, "outcome": "unchanged", "nowMs": 20_000 }),
        )?;
        assert_eq!(unchanged["state"], "synced");
        assert_eq!(unchanged["lastAttemptAtMs"], 20_000);
        assert_eq!(unchanged["lastSuccessAtMs"], 10_000);

        for reason in ["drafts", "editor_open", "cancelled"] {
            let skipped = execute(
                "transitionAutoOutcome",
                json!({ "previous": unchanged, "outcome": "skipped", "skipReason": reason, "nowMs": 30_000 }),
            )?;
            assert_eq!(skipped, unchanged);
        }

        let pending = execute(
            "transitionAutoOutcome",
            json!({ "previous": unchanged, "outcome": "skipped", "skipReason": "local_changes", "nowMs": 40_000 }),
        )?;
        assert_eq!(pending["state"], "pending_upload");
        assert_eq!(pending["pendingUpload"], true);
        assert_eq!(pending["lastSuccessAtMs"], 10_000);

        let diverged = execute(
            "transitionAutoOutcome",
            json!({ "previous": unchanged, "outcome": "skipped", "skipReason": "diverged", "nowMs": 50_000 }),
        )?;
        assert_eq!(diverged["state"], "needs_attention");
        assert_eq!(diverged["attentionReason"], "diverged");

        let revoked = execute(
            "transitionAutoOutcome",
            json!({ "previous": unchanged, "outcome": "failed", "failureKind": "revoked", "detail": "revoked", "nowMs": 60_000 }),
        )?;
        assert_eq!(revoked["state"], "needs_attention");
        assert_eq!(revoked["attentionReason"], "revoked");

        let offline1 = execute(
            "transitionAutoOutcome",
            json!({ "previous": unchanged, "outcome": "failed", "failureKind": "offline", "detail": "timeout", "nowMs": 70_000 }),
        )?;
        assert_eq!(offline1["state"], "offline_backoff");
        assert_eq!(offline1["consecutiveFailures"], 1);
        assert_eq!(offline1["nextRetryAtMs"], 100_000);

        let offline2 = execute(
            "transitionAutoOutcome",
            json!({ "previous": offline1, "outcome": "failed", "failureKind": "other", "nowMs": 110_000 }),
        )?;
        assert_eq!(offline2["consecutiveFailures"], 2);
        assert_eq!(offline2["nextRetryAtMs"], 170_000);
        Ok(())
    }

    #[test]
    fn transition_manual_result_maps_errors_and_resets_on_success() -> Result<()> {
        let failed_offline = execute(
            "transitionManualResult",
            json!({ "ok": false, "errorKind": "offline", "detail": "unreachable", "nowMs": 1_000 }),
        )?;
        assert_eq!(failed_offline["state"], "offline_backoff");
        assert_eq!(failed_offline["consecutiveFailures"], 1);
        assert_eq!(failed_offline["nextRetryAtMs"], 31_000);

        let mappings = [
            ("unauthorized", "revoked"),
            ("space_closed", "space_closed"),
            ("payload_too_large", "payload_too_large"),
            ("seed_refused", "seed_refused"),
            ("incompatible_gateway", "incompatible_gateway"),
            ("conflict_review", "diverged"),
            ("needs_merge", "diverged"),
        ];
        for (error_kind, expected_reason) in mappings {
            let status = execute(
                "transitionManualResult",
                json!({ "previous": failed_offline, "ok": false, "errorKind": error_kind, "nowMs": 2_000 }),
            )?;
            assert_eq!(status["state"], "needs_attention");
            assert_eq!(status["attentionReason"], expected_reason);
            assert_eq!(status["consecutiveFailures"], 0);
            assert_eq!(status["nextRetryAtMs"], Value::Null);
        }

        let recovered = execute(
            "transitionManualResult",
            json!({ "previous": failed_offline, "ok": true, "nowMs": 5_000 }),
        )?;
        assert_eq!(recovered["state"], "synced");
        assert_eq!(recovered["lastSuccessAtMs"], 5_000);
        assert_eq!(recovered["consecutiveFailures"], 0);
        assert_eq!(recovered["attentionReason"], Value::Null);
        Ok(())
    }

    #[test]
    fn resolve_stage_handles_aliases_and_never_regresses_post_download() -> Result<()> {
        assert_eq!(
            execute(
                "resolveStage",
                json!({ "current": "正在查找已配对电脑", "downloadPlanned": true })
            )?,
            json!({ "stage": "connecting", "label": "正在寻找并连接电脑", "activity": "syncing" })
        );
        assert_eq!(
            execute(
                "resolveStage",
                json!({ "current": "保存本地版本", "downloadPlanned": true })
            )?,
            json!({ "stage": "checkpointing", "label": "保存本机版本", "activity": "syncing" })
        );
        assert_eq!(
            execute(
                "resolveStage",
                json!({ "current": "planning_download", "downloadPlanned": false })
            )?,
            json!({ "stage": "planning_download", "label": "获取清单", "activity": "syncing" })
        );
        assert_eq!(
            execute(
                "resolveStage",
                json!({ "current": "获取清单", "downloadPlanned": true })
            )?,
            json!({ "stage": "downloading", "label": "下载数据", "activity": "syncing" })
        );
        assert_eq!(
            execute(
                "resolveStage",
                json!({ "current": "downloading", "downloadPlanned": false })
            )?,
            json!({ "stage": "planning_download", "label": "获取清单", "activity": "syncing" })
        );
        for post_download in ["applying", "finalizing", "refreshing"] {
            let resolved = execute(
                "resolveStage",
                json!({ "current": post_download, "downloadPlanned": true }),
            )?;
            assert_eq!(resolved["stage"], post_download);
            assert_eq!(resolved["activity"], "syncing");
        }
        assert_eq!(
            execute("resolveStage", json!({ "current": "review" }))?,
            json!({ "stage": "review", "label": "review", "activity": "review" })
        );
        Ok(())
    }

    #[test]
    fn classify_error_covers_all_canonical_kinds() -> Result<()> {
        let cases = [
            (
                json!({ "message": "HTTP 413 Request too large", "status": 413 }),
                "payload_too_large",
            ),
            (
                json!({ "message": "Pairing code expired" }),
                "pairing_expired",
            ),
            (json!({ "message": "Space is closed" }), "space_closed"),
            (
                json!({ "message": "Device is not authorized", "status": 401 }),
                "unauthorized",
            ),
            (json!({ "message": "请到电脑处理冲突" }), "conflict_review"),
            (json!({ "message": "needs_merge" }), "needs_merge"),
            (
                json!({ "message": "请更新电脑端后再同步" }),
                "incompatible_gateway",
            ),
            (json!({ "message": "base_not_exported" }), "seed_refused"),
            (json!({ "message": "Connection refused" }), "offline"),
            (json!({ "message": "已停止" }), "cancelled"),
            (json!({ "message": "something unexpected" }), "unknown"),
        ];
        for (input, expected) in cases {
            assert_eq!(
                execute("classifyError", input)?,
                json!({ "kind": expected })
            );
        }
        Ok(())
    }
}
