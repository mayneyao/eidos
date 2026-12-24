package space.eidos.android

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.ui.semantics.Role
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.draw.scale
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

@Composable
internal fun PeerSpacePreview(
    name: String,
    computer: String?,
    ready: Boolean,
    confirm: () -> Unit,
    scan: () -> Unit,
) {
    val colors = MaterialTheme.colorScheme
    Column(
        Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(top = 44.dp, bottom = 24.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Icon(LibraryIcons.space, null, Modifier.size(52.dp), tint = colors.primary)
        Text(name, Modifier.padding(top = 20.dp), fontWeight = FontWeight.Bold,
            fontSize = 23.sp, lineHeight = 31.sp, textAlign = TextAlign.Center)
        if (!computer.isNullOrBlank()) {
            Text(tr("来自 {0}", computer), Modifier.padding(top = 10.dp), color = colors.onSurfaceVariant,
                fontSize = 15.sp, lineHeight = 22.sp, textAlign = TextAlign.Center)
        }
        Row(Modifier.padding(top = 42.dp).fillMaxWidth().heightIn(min = 48.dp),
            horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
            Icon(LibraryIcons.folder, null, Modifier.size(19.dp), tint = colors.onSurfaceVariant)
            Text(tr("空间内容"), Modifier.weight(1f), fontSize = 14.sp, fontWeight = FontWeight.SemiBold)
            Text(tr("可离线使用"), fontSize = 14.sp, color = colors.onSurfaceVariant)
        }
        HorizontalDivider(color = colors.outlineVariant)
        Text(tr("将单独保存到此设备。之后两端的更改会自动同步，现有空间不受影响。"),
            Modifier.fillMaxWidth().padding(top = 12.dp, bottom = 26.dp),
            color = colors.onSurfaceVariant, fontSize = 15.sp, lineHeight = 24.sp)
        SheetButton(tr("连接并打开"), ready, onClick = confirm)
        Spacer(Modifier.height(14.dp))
        LibrarySecondaryButton(tr("重新扫描"), ready, scan)
    }
}

@Composable
internal fun PeerSpaceSummary(
    state: AppState,
    model: EidosModel,
    local: PeerLocalSpace,
    availability: PeerAvailability?,
    ready: Boolean,
    versions: (String) -> Unit,
    deviceRow: @Composable () -> Unit,
    onRepair: (() -> Unit)? = null,
) {
    val colors = MaterialTheme.colorScheme
    val latest = state.peerProgress?.takeIf {
        it.fingerprint == local.fingerprint && it.remoteId == local.remoteId
    }
    val failure = latest?.error
    val syncStatus = local.syncStatus
    val revoked =
        availability?.revoked == true ||
            (syncStatus.state == PeerSpaceSyncState.NEEDS_ATTENTION &&
                syncStatus.attentionReason == PeerAttentionReason.REVOKED)
    val needsAttention = syncStatus.state == PeerSpaceSyncState.NEEDS_ATTENTION
    val pendingUpload =
        state.graft?.dirty == true ||
            syncStatus.pendingUpload ||
            syncStatus.state == PeerSpaceSyncState.PENDING_UPLOAD
    val lastSuccess = local.lastSynced ?: syncStatus.lastSuccessAt
    val offlineBackoff =
        syncStatus.state == PeerSpaceSyncState.OFFLINE_BACKOFF && syncStatus.nextRetryAt != null
    val accessible = availability?.canSync(local.remoteId) == true
    val title = when {
        failure != null -> tr("同步未完成")
        revoked -> tr("设备授权已撤销")
        availability?.fresh() != true -> tr("正在检测连接…")
        !availability.reachable -> tr("等待重新连接")
        !accessible -> tr("电脑尚未开放此 Space。请在电脑打开此 Space 并开启设备同步，再刷新重试。")
        needsAttention -> peerAttentionTitle(syncStatus.attentionReason)
        pendingUpload -> tr("有本地修改，等待同步")
        latest != null -> tr(latest.stage)
        lastSuccess != null -> tr("上次同步成功")
        else -> tr("已下载 · 等待同步")
    }
    val detail = when {
        failure != null -> peerErrorMessage(failure)
        revoked -> syncStatus.detail?.let(::peerErrorMessage)
            ?: tr("电脑已取消此设备的同步授权。本机文件已保留，请用电脑的新配对码重新配对。")
        needsAttention && !syncStatus.detail.isNullOrBlank() -> peerErrorMessage(syncStatus.detail)
        !accessible && pendingUpload -> tr("有本地修改，等待同步")
        !accessible && offlineBackoff -> tr("连接暂不可用，已暂停高频重试 · 文件可离线查看和编辑")
        !accessible || lastSuccess == null -> tr("文件可离线查看和编辑")
        else -> tr("上次同步 · {0}", libraryTimeLabel(lastSuccess))
    }
    val showErrorTone = failure != null || revoked || (needsAttention && accessible)
    Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(bottom = 20.dp)) {
        Column(
            Modifier.fillMaxWidth().heightIn(min = 240.dp).padding(top = 46.dp, bottom = 18.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.Center,
        ) {
            Icon(if (accessible && !showErrorTone) LibraryIcons.syncCloud else LibraryIcons.cloudOff,
                null, Modifier.size(48.dp), tint = if (showErrorTone) colors.error else colors.primary)
            Text(title, Modifier.padding(top = 18.dp), fontSize = 22.sp, lineHeight = 29.sp,
                fontWeight = FontWeight.Bold, textAlign = TextAlign.Center)
            Text(detail, Modifier.padding(top = 10.dp), style = MaterialTheme.typography.bodyMedium,
                color = if (showErrorTone) colors.error else colors.onSurfaceVariant, textAlign = TextAlign.Center)
            if (syncStatus.lastAttemptAt != null && syncStatus.lastAttemptAt != lastSuccess) {
                val attemptSummary = buildString {
                    append(tr("最近尝试 · {0}", libraryTimeLabel(syncStatus.lastAttemptAt)))
                    if (lastSuccess != null && (!accessible || showErrorTone)) {
                        append(" · ")
                        append(tr("上次成功 · {0}", libraryTimeLabel(lastSuccess)))
                    }
                }
                Text(
                    attemptSummary,
                    Modifier.padding(top = 6.dp),
                    style = MaterialTheme.typography.bodySmall,
                    color = colors.onSurfaceVariant,
                    textAlign = TextAlign.Center,
                )
            }
            if (local.unsupportedFiles.isNotEmpty()) {
                Text(tr("{0} 已保留，需要电脑端支持的功能，暂无法在本机打开。", local.unsupportedFiles.joinToString("、")),
                    Modifier.padding(top = 8.dp), style = MaterialTheme.typography.bodySmall, textAlign = TextAlign.Center)
            }
        }
        deviceRow()
        Row(
            Modifier.fillMaxWidth().heightIn(min = 54.dp)
                .toggleable(value = local.autoReceive, enabled = ready, role = Role.Switch) {
                    model.setPeerAutoReceive(local.id, it)
                },
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            Icon(LibraryIcons.sync, null, Modifier.size(19.dp), colors.onSurfaceVariant)
            Text(tr("自动接收更新"), Modifier.weight(1f), fontWeight = FontWeight.SemiBold, fontSize = 14.sp)
            Switch(
                checked = local.autoReceive, onCheckedChange = null, enabled = ready,
                modifier = Modifier.scale(0.8f),
                colors = SwitchDefaults.colors(
                    uncheckedTrackColor = colors.onSurfaceVariant.copy(alpha = 0.46f),
                    uncheckedBorderColor = androidx.compose.ui.graphics.Color.Transparent,
                    uncheckedThumbColor = colors.surface,
                ),
            )
        }
        HorizontalDivider(color = colors.outlineVariant)
        SettingsAction(LibraryIcons.history, tr("本地版本"), enabled = ready) { versions(local.id) }
        Spacer(Modifier.height(14.dp))
        when {
            revoked && onRepair != null -> SheetButton(tr("重新配对"), ready, onClick = onRepair)
            accessible -> SheetButton(tr("立即同步"), ready) { model.syncPeerSpace(local.id) }
            else -> SheetButton(tr("重新连接"), ready && !state.peerChecking) { model.refreshPeerAvailability() }
        }
    }
}

@Composable
internal fun PeerDeviceManagementScreen(
    state: AppState,
    model: EidosModel,
    device: PeerDevice,
    availability: PeerAvailability?,
    ready: Boolean,
    onDeviceClick: () -> Unit,
    onScan: () -> Unit,
    onCustomServer: () -> Unit,
) {
    val colors = MaterialTheme.colorScheme
    var switchSpace by rememberSaveable { mutableStateOf(false) }
    val online = availability?.fresh() == true && availability.reachable
    Column(
        Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(bottom = 24.dp),
    ) {
        Text(
            tr("当前设备"),
            Modifier.padding(top = 10.dp, bottom = 4.dp),
            fontSize = 13.sp, color = colors.onSurfaceVariant, fontWeight = FontWeight.Medium,
        )
        Row(
            Modifier.fillMaxWidth().clickable(enabled = ready, onClick = onDeviceClick)
                .heightIn(min = 56.dp).padding(vertical = 8.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(14.dp),
        ) {
            Icon(LibraryIcons.laptop, null, Modifier.size(21.dp), colors.onSurfaceVariant)
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text(device.name, fontSize = 16.sp, lineHeight = 21.sp, fontWeight = FontWeight.SemiBold,
                    maxLines = 1, overflow = androidx.compose.ui.text.style.TextOverflow.Ellipsis)
                Text(tr("当前连接"), fontSize = 13.sp, lineHeight = 17.sp, color = colors.onSurfaceVariant)
            }
            Box(
                Modifier.size(8.dp).background(
                    if (online) Color(0xFF2E9E4F) else colors.onSurfaceVariant,
                    CircleShape,
                ),
            )
            Text(
                when {
                    availability?.fresh() != true -> tr("正在检测连接…")
                    availability.revoked -> tr("授权已撤销")
                    availability.reachable -> tr("在线")
                    else -> tr("离线")
                },
                fontSize = 13.sp, color = if (availability?.revoked == true) colors.error else colors.onSurfaceVariant,
            )
        }
        HorizontalDivider(color = colors.outlineVariant)
        state.graft?.remoteUrl?.let { remote ->
            Text(
                tr("服务器单独已连接 · {0}", customServerHost(remote)),
                Modifier.padding(top = 10.dp),
                fontSize = 13.sp, lineHeight = 18.sp, color = colors.onSurfaceVariant,
            )
        }
        Text(
            tr("添加设备"),
            Modifier.padding(top = 20.dp, bottom = 4.dp),
            fontSize = 13.sp, color = colors.onSurfaceVariant, fontWeight = FontWeight.Medium,
        )
        PeerDeviceManagementRow(
            LibraryIcons.scan,
            tr("扫码连接电脑"),
            tr("扫描电脑上的 Eidos 配对二维码"),
            ready,
            onScan,
        )
        HorizontalDivider(color = colors.outlineVariant)
        PeerDeviceManagementRow(
            Icons.Outlined.Dns,
            tr("自定义服务器"),
            state.graft?.remoteUrl?.let { customServerHost(it) }
                ?: tr("连接自建 Graft 服务器，无需 Eidos 账号"),
            ready,
            onCustomServer,
        )
        HorizontalDivider(color = colors.outlineVariant)
        Text(
            tr("连接其他空间"),
            Modifier.padding(top = 20.dp, bottom = 4.dp),
            fontSize = 13.sp, color = colors.onSurfaceVariant, fontWeight = FontWeight.Medium,
        )
        Row(
            Modifier.fillMaxWidth().clickable(enabled = ready) { switchSpace = true }
                .heightIn(min = 56.dp).padding(vertical = 8.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(14.dp),
        ) {
            Icon(LibraryIcons.space, null, Modifier.size(21.dp), colors.onSurfaceVariant)
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text(tr("切换空间"), fontSize = 16.sp, lineHeight = 21.sp, fontWeight = FontWeight.SemiBold)
                Text(state.spaceName, fontSize = 13.sp, lineHeight = 17.sp,
                    color = colors.onSurfaceVariant, maxLines = 1,
                    overflow = androidx.compose.ui.text.style.TextOverflow.Ellipsis)
            }
            Icon(LibraryIcons.next, null, Modifier.size(17.dp), colors.onSurfaceVariant)
        }
        HorizontalDivider(color = colors.outlineVariant)
        Text(
            tr("选择其他空间后，仍按上方扫码或服务器方式连接。"),
            Modifier.padding(top = 12.dp),
            fontSize = 13.sp, lineHeight = 18.sp, color = colors.onSurfaceVariant,
        )
    }
    if (switchSpace) {
        SpaceSelector(
            state, model,
            externalOpen = switchSpace,
            onExternalOpenChange = { switchSpace = it },
        )
    }
}

@Composable
private fun PeerDeviceManagementRow(
    icon: androidx.compose.ui.graphics.vector.ImageVector,
    title: String,
    subtitle: String,
    enabled: Boolean,
    onClick: () -> Unit,
) {
    val colors = MaterialTheme.colorScheme
    Row(
        Modifier.fillMaxWidth().clickable(enabled = enabled, onClick = onClick)
            .heightIn(min = 56.dp).padding(vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        Icon(icon, null, Modifier.size(21.dp), colors.onSurfaceVariant)
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(title, fontSize = 16.sp, lineHeight = 21.sp, fontWeight = FontWeight.SemiBold,
                color = if (enabled) colors.onSurface else colors.onSurfaceVariant)
            Text(subtitle, fontSize = 13.sp, lineHeight = 17.sp, color = colors.onSurfaceVariant,
                maxLines = 2, overflow = androidx.compose.ui.text.style.TextOverflow.Ellipsis)
        }
        Icon(LibraryIcons.next, null, Modifier.size(17.dp), colors.onSurfaceVariant)
    }
}

@Composable
private fun FirstCopySteps(progress: PeerSyncProgress) {
    val colors = MaterialTheme.colorScheme
    val active = when (PeerSyncStage.fromLabel(progress.stage)) {
        PeerSyncStage.PLANNING_DOWNLOAD, PeerSyncStage.DOWNLOADING -> 1
        PeerSyncStage.APPLYING, PeerSyncStage.FINALIZING, PeerSyncStage.REFRESHING -> 2
        else -> 0
    }
    val steps = listOf(
        LibraryIcons.laptop to tr("连接电脑"),
        LibraryIcons.sync to tr("接收资料"),
        LibraryIcons.folder to tr("保存到手机"),
    )
    Column(Modifier.fillMaxWidth().padding(top = 10.dp)) {
        steps.forEachIndexed { index, (icon, label) ->
            val current = index == active
            val tint = if (current) colors.primary else colors.onSurfaceVariant
            Row(
                Modifier.fillMaxWidth().heightIn(min = 56.dp).padding(vertical = 8.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                Icon(icon, null, Modifier.size(20.dp), tint)
                Text(label, Modifier.weight(1f), fontSize = 15.sp, lineHeight = 21.sp,
                    fontWeight = FontWeight.SemiBold, color = if (index < active) colors.onSurface else tint)
                when {
                    index < active -> Icon(Icons.Outlined.Check, tr("已完成"), Modifier.size(18.dp), colors.primary)
                    current -> CircularProgressIndicator(
                        Modifier.size(18.dp), strokeWidth = 2.dp, trackColor = colors.secondaryContainer,
                    )
                }
            }
            if (index < steps.lastIndex) HorizontalDivider(color = colors.outlineVariant)
        }
    }
}

@Composable
internal fun PeerTransferPage(
    progress: PeerSyncProgress,
    initialCopy: Boolean,
    cancel: () -> Unit,
) {
    val resolvedStage = PeerSyncStage.fromLabel(progress.stage)
    Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(bottom = 20.dp)) {
        Text(progress.spaceName.ifBlank { tr("正在同步") }, fontSize = 28.sp,
            lineHeight = 36.sp, fontWeight = FontWeight.Bold)
        Text(if (resolvedStage == PeerSyncStage.DOWNLOADING) tr("正在接收资料 · 请保持电脑在线") else tr(progress.stage),
            Modifier.padding(top = 16.dp, bottom = 30.dp), style = MaterialTheme.typography.bodyMedium,
            color = MaterialTheme.colorScheme.onSurfaceVariant)
        Column(Modifier.fillMaxWidth().heightIn(min = 78.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
            PeerTransferStatus(progress)
        }
        if (initialCopy && resolvedStage != PeerSyncStage.UPLOADING) FirstCopySteps(progress)
        Spacer(Modifier.height(24.dp))
        LibrarySecondaryButton(tr("停止同步"), true, cancel)
    }
}
