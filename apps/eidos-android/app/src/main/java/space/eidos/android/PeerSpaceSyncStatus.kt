package space.eidos.android

import android.content.Context
import kotlinx.coroutines.TimeoutCancellationException
import org.json.JSONObject

enum class PeerSpaceSyncState(val wireId: String) {
    SYNCED("synced"),
    PENDING_UPLOAD("pending_upload"),
    OFFLINE_BACKOFF("offline_backoff"),
    NEEDS_ATTENTION("needs_attention");

    companion object {
        fun fromWireId(wireId: String): PeerSpaceSyncState? =
            entries.firstOrNull { it.wireId == wireId || it.name == wireId }
    }
}

enum class PeerAttentionReason(val wireId: String) {
    REVOKED("revoked"),
    SPACE_CLOSED("space_closed"),
    DIVERGED("diverged"),
    PEER_CHANGED("peer_changed"),
    INCOMPATIBLE_GATEWAY("incompatible_gateway"),
    SEED_REFUSED("seed_refused"),
    PAYLOAD_TOO_LARGE("payload_too_large"),
    OTHER("other");

    companion object {
        fun fromWireId(wireId: String): PeerAttentionReason? =
            entries.firstOrNull { it.wireId == wireId || it.name == wireId }
    }
}

data class PeerSpaceSyncStatus(
    val lastAttemptAt: Long? = null,
    val lastSuccessAt: Long? = null,
    val pendingUpload: Boolean = false,
    val state: PeerSpaceSyncState = PeerSpaceSyncState.SYNCED,
    val attentionReason: PeerAttentionReason? = null,
    val detail: String? = null,
    val consecutiveFailures: Int = 0,
    val nextRetryAt: Long? = null,
) {
    fun shouldAttemptAutoReceive(nowMillis: Long): Boolean {
        if (
            state == PeerSpaceSyncState.NEEDS_ATTENTION &&
                attentionReason in nonTransientAttentionReasons
        ) {
            return false
        }
        if (nextRetryAt != null && nextRetryAt > nowMillis) {
            return false
        }
        return true
    }

    companion object {
        private val nonTransientAttentionReasons =
            setOf(
                PeerAttentionReason.REVOKED,
                PeerAttentionReason.SPACE_CLOSED,
                PeerAttentionReason.DIVERGED,
                PeerAttentionReason.INCOMPATIBLE_GATEWAY,
            )
    }
}

/** Bounded exponential backoff for offline / transient peer failures (capped at 10 minutes). */
internal fun peerOfflineBackoffMillis(consecutiveFailures: Int): Long =
    when {
        consecutiveFailures <= 1 -> 30_000L
        consecutiveFailures == 2 -> 60_000L
        consecutiveFailures == 3 -> 120_000L
        consecutiveFailures == 4 -> 300_000L
        else -> 600_000L
    }

internal fun mapPeerAutoCheckOutcome(outcome: String, reason: String?): String {
    if (outcome == "ready") return "ready"
    return when (reason?.trim()) {
        "local_changes" -> "skipped:local_changes"
        "diverged" -> "skipped:diverged"
        "peer_changed" -> "skipped:peer_changed"
        "uninitialized" -> "skipped:not_ready"
        else -> "skipped:not_ready"
    }
}

internal fun mapPeerAutoApplyOutcome(outcome: String, reason: String?): String =
    when (outcome) {
        "updated" -> "updated"
        "unchanged" -> "unchanged"
        else ->
            when (reason?.trim()) {
                "local_changes" -> "skipped:local_changes"
                "diverged" -> "skipped:diverged"
                "peer_changed" -> "skipped:peer_changed"
                "uninitialized" -> "skipped:not_ready"
                else -> "skipped:not_ready"
            }
    }

internal fun classifyPeerAttentionReason(error: Throwable): PeerAttentionReason? {
    val message = error.message.orEmpty()
    return when {
        isPeerUnauthorizedError(error) -> PeerAttentionReason.REVOKED
        isPeerSpaceClosedError(error) -> PeerAttentionReason.SPACE_CLOSED
        message.contains("413") ||
            message.contains("Request too large", ignoreCase = true) ||
            message.contains("exceeds 256", ignoreCase = true) ||
            message.contains("256 MiB", ignoreCase = true) ||
            message.contains("too large", ignoreCase = true) ->
            PeerAttentionReason.PAYLOAD_TOO_LARGE
        message.contains("同步基线") ||
            message.contains("尚未审阅导出") ||
            message.contains("未导出基线") ||
            message.contains("not_reviewed", ignoreCase = true) ||
            message.contains("base_not_exported", ignoreCase = true) ->
            PeerAttentionReason.SEED_REFUSED
        message.contains("needs_merge", ignoreCase = true) ||
            message.contains("needs_review", ignoreCase = true) ||
            message.contains("处理冲突") ->
            PeerAttentionReason.DIVERGED
        message.contains("请更新电脑端") ||
            message.contains("old_gateway", ignoreCase = true) ->
            PeerAttentionReason.INCOMPATIBLE_GATEWAY
        message.contains("设备身份已改变") ||
            message.contains("设备连接信息已变更") ->
            PeerAttentionReason.PEER_CHANGED
        else -> null
    }
}

internal fun isTransientPeerFailure(error: Throwable): Boolean {
    if (error is TimeoutCancellationException || error is java.io.IOException) return true
    val message = error.message.orEmpty()
    return message.contains("未找到已配对电脑") ||
        message.contains("无法连接电脑") ||
        message.contains("timed out", ignoreCase = true) ||
        message.contains("timeout", ignoreCase = true) ||
        message.contains("Connection refused", ignoreCase = true) ||
        message.contains("unreachable", ignoreCase = true)
}

internal fun recordPeerSyncSuccess(
    previous: PeerSpaceSyncStatus,
    nowMillis: Long,
    pendingUpload: Boolean = false,
): PeerSpaceSyncStatus =
    PeerSpaceSyncStatus(
        lastAttemptAt = nowMillis,
        lastSuccessAt = nowMillis,
        pendingUpload = pendingUpload,
        state = if (pendingUpload) PeerSpaceSyncState.PENDING_UPLOAD else PeerSpaceSyncState.SYNCED,
        attentionReason = null,
        detail = null,
        consecutiveFailures = 0,
        nextRetryAt = null,
    )

internal fun recordPeerAutoOutcome(
    previous: PeerSpaceSyncStatus,
    outcome: String,
    nowMillis: Long,
): PeerSpaceSyncStatus =
    when (outcome) {
        "updated", "unchanged" ->
            PeerSpaceSyncStatus(
                lastAttemptAt = nowMillis,
                lastSuccessAt = nowMillis,
                pendingUpload = false,
                state = PeerSpaceSyncState.SYNCED,
                attentionReason = null,
                detail = null,
                consecutiveFailures = 0,
                nextRetryAt = null,
            )
        "skipped:drafts", "skipped:editor_open" ->
            // Silent skip: preserve previous status without clobbering lastSuccessAt or backing off.
            previous
        "skipped:local_changes" ->
            previous.copy(
                lastAttemptAt = nowMillis,
                pendingUpload = true,
                state = PeerSpaceSyncState.PENDING_UPLOAD,
                attentionReason = null,
                detail = null,
                consecutiveFailures = 0,
                nextRetryAt = null,
            )
        "skipped:diverged" ->
            previous.copy(
                lastAttemptAt = nowMillis,
                pendingUpload = true,
                state = PeerSpaceSyncState.NEEDS_ATTENTION,
                attentionReason = PeerAttentionReason.DIVERGED,
                detail = tr("电脑版本有新变化，本机文件已保留。请手动同步并在电脑处理冲突。"),
                consecutiveFailures = 0,
                nextRetryAt = null,
            )
        "skipped:peer_changed" ->
            previous.copy(
                lastAttemptAt = nowMillis,
                state = PeerSpaceSyncState.NEEDS_ATTENTION,
                attentionReason = PeerAttentionReason.PEER_CHANGED,
                detail = tr("设备连接信息已变更，请重新检查设备连接。"),
                consecutiveFailures = 0,
                nextRetryAt = null,
            )
        "skipped:old_gateway" ->
            previous.copy(
                lastAttemptAt = nowMillis,
                state = PeerSpaceSyncState.NEEDS_ATTENTION,
                attentionReason = PeerAttentionReason.INCOMPATIBLE_GATEWAY,
                detail = tr("请更新电脑端后再同步。本机文件已保留。"),
                consecutiveFailures = 0,
                nextRetryAt = null,
            )
        else ->
            previous.copy(lastAttemptAt = nowMillis)
    }

internal fun recordPeerSyncFailure(
    previous: PeerSpaceSyncStatus,
    error: Throwable,
    nowMillis: Long,
    isAutoReceive: Boolean,
): PeerSpaceSyncStatus {
    val classified = classifyPeerError(error)
    val detail = classified.message ?: error.message
    val attentionReason = classifyPeerAttentionReason(classified) ?: classifyPeerAttentionReason(error)
    if (attentionReason != null) {
        return previous.copy(
            lastAttemptAt = nowMillis,
            state = PeerSpaceSyncState.NEEDS_ATTENTION,
            attentionReason = attentionReason,
            detail = detail,
            consecutiveFailures = 0,
            nextRetryAt = null,
        )
    }
    if (isAutoReceive || isTransientPeerFailure(classified) || isTransientPeerFailure(error)) {
        val failures = previous.consecutiveFailures + 1
        val backoff = peerOfflineBackoffMillis(failures)
        return previous.copy(
            lastAttemptAt = nowMillis,
            state = PeerSpaceSyncState.OFFLINE_BACKOFF,
            attentionReason = null,
            detail = detail,
            consecutiveFailures = failures,
            nextRetryAt = nowMillis + backoff,
        )
    }
    return previous.copy(
        lastAttemptAt = nowMillis,
        state = PeerSpaceSyncState.NEEDS_ATTENTION,
        attentionReason = PeerAttentionReason.OTHER,
        detail = detail,
        consecutiveFailures = 0,
        nextRetryAt = null,
    )
}

internal fun clearPeerRevokedStatus(previous: PeerSpaceSyncStatus): PeerSpaceSyncStatus {
    val shouldClear =
        previous.state == PeerSpaceSyncState.OFFLINE_BACKOFF ||
            (previous.state == PeerSpaceSyncState.NEEDS_ATTENTION &&
                (previous.attentionReason == PeerAttentionReason.REVOKED ||
                    previous.attentionReason == PeerAttentionReason.PEER_CHANGED))
    if (!shouldClear) return previous
    return previous.copy(
        state = if (previous.pendingUpload) PeerSpaceSyncState.PENDING_UPLOAD else PeerSpaceSyncState.SYNCED,
        attentionReason = null,
        detail = null,
        consecutiveFailures = 0,
        nextRetryAt = null,
    )
}

internal fun peerAttentionTitle(reason: PeerAttentionReason?): String =
    when (reason) {
        PeerAttentionReason.REVOKED -> tr("设备授权已撤销")
        PeerAttentionReason.SPACE_CLOSED -> tr("电脑已关闭此 Space")
        PeerAttentionReason.DIVERGED -> tr("需要手动同步并处理冲突")
        PeerAttentionReason.PEER_CHANGED -> tr("设备连接信息已变更")
        PeerAttentionReason.INCOMPATIBLE_GATEWAY -> tr("需要更新电脑端")
        PeerAttentionReason.SEED_REFUSED -> tr("同步基线未就绪")
        PeerAttentionReason.PAYLOAD_TOO_LARGE -> tr("本次同步内容超过上限")
        PeerAttentionReason.OTHER, null -> tr("同步需要处理")
    }

internal class PeerSpaceSyncStatusStore(context: Context) {
    private val preferences =
        context.getSharedPreferences("peer-space-sync-status", Context.MODE_PRIVATE)

    fun get(spaceId: String): PeerSpaceSyncStatus {
        val raw = preferences.getString(spaceId, null) ?: return PeerSpaceSyncStatus()
        return runCatching {
            val json = JSONObject(raw)
            val state =
                PeerSpaceSyncState.fromWireId(json.optString("state", PeerSpaceSyncState.SYNCED.wireId))
                    ?: PeerSpaceSyncState.SYNCED
            val reasonRaw = if (json.isNull("attentionReason")) null else json.optString("attentionReason")
            val attentionReason =
                reasonRaw?.takeIf { it.isNotBlank() }?.let { PeerAttentionReason.fromWireId(it) }
            PeerSpaceSyncStatus(
                lastAttemptAt = if (json.isNull("lastAttemptAt")) null else json.optLong("lastAttemptAt"),
                lastSuccessAt = if (json.isNull("lastSuccessAt")) null else json.optLong("lastSuccessAt"),
                pendingUpload = json.optBoolean("pendingUpload", false),
                state = state,
                attentionReason = attentionReason,
                detail = if (json.isNull("detail")) null else json.optString("detail").takeIf { it.isNotBlank() },
                consecutiveFailures = json.optInt("consecutiveFailures", 0).coerceAtLeast(0),
                nextRetryAt = if (json.isNull("nextRetryAt")) null else json.optLong("nextRetryAt"),
            )
        }.getOrDefault(PeerSpaceSyncStatus())
    }

    fun save(spaceId: String, status: PeerSpaceSyncStatus) {
        val json =
            JSONObject()
                .put("lastAttemptAt", status.lastAttemptAt ?: JSONObject.NULL)
                .put("lastSuccessAt", status.lastSuccessAt ?: JSONObject.NULL)
                .put("pendingUpload", status.pendingUpload)
                .put("state", status.state.wireId)
                .put("attentionReason", status.attentionReason?.wireId ?: JSONObject.NULL)
                .put("detail", status.detail ?: JSONObject.NULL)
                .put("consecutiveFailures", status.consecutiveFailures)
                .put("nextRetryAt", status.nextRetryAt ?: JSONObject.NULL)
        preferences.edit().putString(spaceId, json.toString()).commit()
    }

    fun remove(spaceId: String) {
        preferences.edit().remove(spaceId).commit()
    }

    fun clearRevokedForSpaces(spaceIds: Collection<String>) {
        spaceIds.forEach { spaceId ->
            val current = get(spaceId)
            val cleared = clearPeerRevokedStatus(current)
            if (cleared != current) save(spaceId, cleared)
        }
    }
}
