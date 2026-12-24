package space.eidos.android

import android.os.SystemClock
import android.text.format.Formatter
import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.Alignment
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.delay
import kotlin.math.roundToInt

enum class PeerSyncStage(val wireId: String, val label: String) {
    CONNECTING("connecting", "正在寻找并连接电脑"),
    CHECKPOINTING("checkpointing", "保存本机版本"),
    UPLOADING("uploading", "发送本机版本"),
    MERGING("merging", "电脑正在合并版本"),
    PLANNING_DOWNLOAD("planning_download", "获取清单"),
    DOWNLOADING("downloading", "下载数据"),
    APPLYING("applying", "写入文件"),
    FINALIZING("finalizing", "正在完成下载"),
    REFRESHING("refreshing", "正在刷新本地文件列表"),
    COMPLETED("completed", "completed"),
    REVIEW("review", "review"),
    FAILED("failed", "failed");

    companion object {
        fun fromWireId(wireId: String): PeerSyncStage? =
            entries.firstOrNull { it.wireId == wireId }

        fun fromLabel(label: String): PeerSyncStage? =
            when (label) {
                "正在查找已配对电脑" -> CONNECTING
                "保存本地版本" -> CHECKPOINTING
                else -> entries.firstOrNull { it.label == label || it.wireId == label }
            }

        fun resolveDownloadStage(current: PeerSyncStage, planned: Boolean): PeerSyncStage =
            when (current) {
                PLANNING_DOWNLOAD, DOWNLOADING -> if (planned) DOWNLOADING else PLANNING_DOWNLOAD
                else -> current
            }
    }
}

data class PeerSyncProgress(
    val spaceName: String = "",
    val stage: String = tr(PeerSyncStage.CONNECTING.label),
    val startedAt: Long = SystemClock.elapsedRealtime(),
    val finishedAt: Long? = null,
    val received: Long = 0,
    val sent: Long = 0,
    val error: String? = null,
    val fingerprint: String? = null,
    val remoteId: String? = null,
    val downloadBytes: Long = 0,
    val downloadTotal: Long? = null,
    val downloadPlanned: Boolean = false,
    val uploadBytes: Long = 0,
    val uploadTotal: Long? = null,
    val uploadPlanned: Boolean = false,
    val transferRateBytesPerSec: Long = 0,
    val warning: String? = null,
)

// Only the native download plan determines when the manifest is complete.
// Late progress polls must never move local application back into downloading.
internal fun peerDownloadStage(stage: String, planned: Boolean): String {
    val current = PeerSyncStage.fromLabel(stage) ?: return stage
    val next = PeerSyncStage.resolveDownloadStage(current, planned)
    return if (next == current) stage else next.label
}

internal fun PeerSyncProgress.transferFraction(): Float? {
    val (bytes, total) = when (PeerSyncStage.fromLabel(stage)) {
        PeerSyncStage.DOWNLOADING -> if (downloadPlanned) downloadBytes to downloadTotal else return null
        PeerSyncStage.UPLOADING -> if (uploadPlanned) uploadBytes to uploadTotal else return null
        else -> return null
    }
    return total?.takeIf { it > 0 }?.let { (bytes.toDouble() / it).coerceIn(0.0, 1.0).toFloat() }
}

@Composable
internal fun PeerTransferStatus(progress: PeerSyncProgress) {
    val context = LocalContext.current
    val fraction = progress.transferFraction()
    val speedSuffix =
        if (progress.transferRateBytesPerSec >= 1024)
            " · ${Formatter.formatShortFileSize(context, progress.transferRateBytesPerSec)}/s"
        else ""
    val resolvedStage = PeerSyncStage.fromLabel(progress.stage)
    if (fraction != null) {
        val downloading = resolvedStage != PeerSyncStage.UPLOADING
        val bytes = if (downloading) progress.downloadBytes else progress.uploadBytes
        val total = if (downloading) progress.downloadTotal!! else progress.uploadTotal!!
        val amount = Formatter.formatShortFileSize(context, bytes)
        val direction = if (downloading) tr("已接收 ").trimEnd() else tr("上传")
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            Text("$direction $amount / ${Formatter.formatShortFileSize(context, total)}",
                modifier = Modifier.weight(1f), fontWeight = FontWeight.Bold)
            val percent = if (bytes >= total) 100 else (fraction * 100).roundToInt().coerceAtMost(99)
            Text("$percent%", fontWeight = FontWeight.SemiBold, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        LinearProgressIndicator(
            progress = { fraction },
            modifier = Modifier.fillMaxWidth().height(6.dp),
            trackColor = MaterialTheme.colorScheme.outlineVariant,
            gapSize = 0.dp,
            drawStopIndicator = {},
            strokeCap = androidx.compose.ui.graphics.StrokeCap.Round,
        )
        if (speedSuffix.isNotEmpty()) Text(speedSuffix.removePrefix(" · "), style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant)
    } else {
        val writing =
            resolvedStage == PeerSyncStage.APPLYING || resolvedStage == PeerSyncStage.FINALIZING
        Box(Modifier.fillMaxWidth().heightIn(min = 24.dp), contentAlignment = Alignment.CenterStart) {
            when {
                resolvedStage == PeerSyncStage.PLANNING_DOWNLOAD ->
                    Text(tr("正在计算本次下载总量"), style = MaterialTheme.typography.bodyMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant)
                writing && progress.downloadPlanned && progress.downloadBytes > 0 ->
                    Text(tr("已接收 ") + Formatter.formatShortFileSize(context, progress.downloadBytes),
                        fontWeight = FontWeight.Bold)
                progress.received > 0 || progress.sent > 0 ->
                    Text(tr("已接收 {0} · 已发送 {1}", Formatter.formatShortFileSize(context, progress.received),
                        Formatter.formatShortFileSize(context, progress.sent)) + if (writing) "" else speedSuffix,
                        style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        }
        LinearProgressIndicator(
            modifier = Modifier.fillMaxWidth().height(6.dp),
            trackColor = MaterialTheme.colorScheme.outlineVariant,
            strokeCap = androidx.compose.ui.graphics.StrokeCap.Round,
        )
    }
}

@Composable
internal fun PeerSyncProgressView(progress: PeerSyncProgress) {
    var now by remember(progress.startedAt) { mutableLongStateOf(SystemClock.elapsedRealtime()) }
    LaunchedEffect(progress.startedAt, progress.finishedAt) {
        while (progress.finishedAt == null) {
            now = SystemClock.elapsedRealtime()
            delay(1000)
        }
    }
    val context = LocalContext.current
    val seconds = ((progress.finishedAt ?: now) - progress.startedAt).coerceAtLeast(0) / 1000
    Surface(tonalElevation = 1.dp, shape = MaterialTheme.shapes.medium) {
        Column(
            Modifier.fillMaxWidth().padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            if (progress.spaceName.isNotBlank())
                Text(progress.spaceName, style = MaterialTheme.typography.labelLarge)
            Text(tr(progress.stage), style = MaterialTheme.typography.titleMedium)
            Box(Modifier.fillMaxWidth().height(4.dp)) {
                if (progress.finishedAt == null) {
                    val fraction = progress.transferFraction()
                    if (fraction != null) LinearProgressIndicator(progress = { fraction }, modifier = Modifier.fillMaxWidth())
                    else LinearProgressIndicator(Modifier.fillMaxWidth())
                }
            }
            Text(tr("已用时 {0}分 {1}秒", seconds / 60, seconds % 60))
            val speedText =
                if (progress.finishedAt == null && progress.transferRateBytesPerSec >= 1024)
                    " · ${Formatter.formatShortFileSize(context, progress.transferRateBytesPerSec)}/s"
                else ""
            Text(
                tr("已接收 {0} · 已发送 {1}", Formatter.formatShortFileSize(context, progress.received), Formatter.formatShortFileSize(context, progress.sent)) + speedText
            )
            Text(
                progress.error
                    ?: if (progress.finishedAt != null) tr("本地文件已更新，可离线使用")
                    else when (PeerSyncStage.fromLabel(progress.stage)) {
                        PeerSyncStage.PLANNING_DOWNLOAD -> tr("正在获取版本清单并计算下载总量")
                        PeerSyncStage.APPLYING -> tr("数据已下载，正在应用快照并写入文件")
                        PeerSyncStage.FINALIZING -> tr("文件已写入，正在更新 Space 列表")
                        else -> progress.transferFraction()?.let { tr("传输 {0}%", (it * 100).toInt()) } ?: tr("正在准备同步")
                    },
                style = MaterialTheme.typography.bodySmall,
                color =
                    if (progress.error != null) MaterialTheme.colorScheme.error
                    else MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
    }
}
