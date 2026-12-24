@file:OptIn(androidx.compose.material3.ExperimentalMaterial3Api::class)

package space.eidos.android

import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.background
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.outlined.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.sp

import androidx.compose.material.icons.Icons
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp

@Composable
internal fun SpaceSelector(
    state: AppState,
    model: EidosModel,
    scan: () -> Unit = rememberSpaceScanner(model),
    compact: Boolean = false,
    externalOpen: Boolean? = null,
    onExternalOpenChange: ((Boolean) -> Unit)? = null,
) {
    var internalMenu by rememberSaveable { mutableStateOf(false) }
    val menu = externalOpen ?: internalMenu
    val setMenu: (Boolean) -> Unit = { value ->
        internalMenu = value
        onExternalOpenChange?.invoke(value)
    }
    var creating by rememberSaveable { mutableStateOf(false) }
    var recovering by remember { mutableStateOf(false) }
    var name by rememberSaveable { mutableStateOf("") }
    Box {
        if (externalOpen == null) TextButton(contentPadding = PaddingValues(horizontal = 2.dp), onClick = { setMenu(true) }, enabled = !state.busy && !state.peerBusy) {
            if (!compact && state.folder.isEmpty()) Icon(LibraryIcons.space, null, Modifier.size(32.dp).background(MaterialTheme.colorScheme.secondaryContainer, RoundedCornerShape(11.dp)).padding(6.dp))
            if (!compact && state.folder.isEmpty()) Spacer(Modifier.width(9.dp))
            Text(
                state.spaceName,
                style = MaterialTheme.typography.titleSmall.copy(fontWeight = FontWeight.SemiBold),
                color = MaterialTheme.colorScheme.onSurface,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.weight(1f, fill = false),
            )
            Spacer(Modifier.width(6.dp))
            Icon(LibraryIcons.expand, tr("切换 Space"), Modifier.size(16.dp), tint = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        if (menu) {
            val colors = MaterialTheme.colorScheme
            val busy = state.busy || state.peerBusy
            val close = { setMenu(false); creating = false; name = "" }
            val back = { creating = false }
            var query by rememberSaveable { mutableStateOf("") }
            val listState = rememberLazyListState()
            val searchable = state.spaces.size >= 6
            val spaces = remember(state.spaces, state.spaceId, query, searchable) {
                state.spaces.withIndex()
                    .filter { !searchable || it.value.name.contains(query.trim(), ignoreCase = true) }
                    .sortedByDescending { it.value.id == state.spaceId }
            }
            val peers = remember(state.peerLocalSpaces) { state.peerLocalSpaces.associateBy { it.id } }
            LaunchedEffect(query) { listState.scrollToItem(0) }
            LibrarySheet(
                title = if (creating) tr("新建本地空间") else tr("切换空间"),
                close = close,
                busy = creating && busy,
                back = if (creating) back else null,
                scrollable = creating,
                modifier = Modifier.testTag("space-picker"),
            ) {
                if (creating) {
                    SheetNameInput(
                        name, { name = it }, tr("空间名称"), tr("资料仅保存在这台设备上。"),
                        tr("创建并打开"), busy, error = if (name.isBlank()) null else spaceNameError(name, state.spaces),
                    ) { model.createSpace(name.trim(), close) }
                    return@LibrarySheet
                }
                if (searchable) {
                    EidosSearchField(query, { query = it }, tr("搜索空间"),
                        Modifier.fillMaxWidth().testTag("space-search"), compact = true)
                }
                Spacer(Modifier.height(7.dp))
                LazyColumn(
                    state = listState,
                    modifier = Modifier.fillMaxWidth().weight(1f, fill = false)
                        .heightIn(min = if (searchable) 396.dp else 0.dp, max = 396.dp).selectableGroup().testTag("space-list"),
                ) {
                    if (spaces.isEmpty()) item {
                        Text(tr("没有找到匹配内容"), Modifier.padding(vertical = 18.dp),
                            fontSize = 14.sp, color = colors.onSurfaceVariant)
                    }
                    items(spaces, key = { it.value.id }) { (index, space) ->
                        val active = space.id == state.spaceId
                        val peer = peers[space.id]
                        val lastSync = peer?.lastSynced
                        val subtitle = when {
                            lastSync != null -> tr("上次同步 · {0}", libraryTimeLabel(lastSync))
                            peer != null -> tr("已下载 · 等待同步")
                            active && state.graft != null -> syncOverviewTitle(state)
                            else -> tr("仅保存在本机")
                        }
                        val tint = if (active) colors.primary else when (index % 3) {
                            1 -> Color(0xFFEF7843)
                            2 -> Color(0xFF189576)
                            else -> Color(0xFF9065D5)
                        }
                        val icon = if (active) LibraryIcons.space else when (index % 3) {
                            1 -> Icons.Outlined.WbSunny
                            2 -> Icons.Outlined.Landscape
                            else -> Icons.Outlined.Folder
                        }
                        Row(Modifier.fillMaxWidth().heightIn(min = 66.dp)
                            .background(if (active) colors.secondaryContainer else Color.Transparent, RoundedCornerShape(14.dp))
                            .selectable(selected = active, enabled = !busy, role = Role.RadioButton) {
                                close()
                                if (!active) model.switchSpace(space.id)
                            }.padding(horizontal = 12.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                            Icon(icon, null, Modifier.size(39.dp)
                                .background(if (active) Color.Transparent else tint.copy(alpha = .11f), RoundedCornerShape(12.dp))
                                .padding(9.dp), tint)
                            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                                Text(space.name, fontSize = 15.sp, lineHeight = 20.sp, fontWeight = FontWeight.Bold,
                                    color = if (active) colors.primary else colors.onSurface,
                                    maxLines = 1, overflow = TextOverflow.Ellipsis)
                                Text(subtitle, fontSize = 12.sp, lineHeight = 16.sp, color = colors.onSurfaceVariant,
                                    maxLines = 1, overflow = TextOverflow.Ellipsis)
                            }
                            if (active) Icon(Icons.Outlined.Check, tr("已选择"), Modifier.size(18.dp), colors.primary)
                        }
                    }
                    if (state.pendingShares.isNotEmpty()) item {
                        SheetAction(tr("待处理分享（{0}）", state.pendingShares.size), Icons.Outlined.Inbox) {
                            close()
                            model.showShareInbox(true)
                        }
                    }
                    if (state.pendingClone != null) item {
                        SheetAction(tr("继续未完成的下载"), Icons.Outlined.FileDownload) {
                            close()
                            recovering = true
                        }
                    }
                }
                Spacer(Modifier.height(14.dp))
                SheetAction(tr("扫码连接电脑上的空间"), LibraryIcons.scan, !busy) { close(); scan() }
                SheetAction(tr("新建本地空间"), Icons.Outlined.CreateNewFolder, !busy) {
                    creating = true
                }
            }
        }
    }
    val pending = state.pendingClone
    if (recovering && pending != null)
        AlertDialog(
            onDismissRequest = { if (!state.busy) recovering = false },
            title = { Text(pending.space.name) },
            text = {
                Column {
                    Text(
                        if (pending.ready) tr("文件已完整下载，可以离线完成导入。")
                        else tr("上次下载未完成。重新下载会替换这次未完成的副本，其他 Space 的文件会保留。")
                    )
                    DownloadProgressView(state.downloadProgress)
                }
            },
            confirmButton = {
                TextButton(
                    enabled = !state.busy,
                    onClick = { model.recoverClone(pending.space.id, discard = false) },
                ) {
                    Text(if (pending.ready) tr("完成导入") else tr("重新下载"))
                }
            },
            dismissButton = {
                TextButton(
                    enabled = !state.busy,
                    onClick = {
                        recovering = false
                        model.recoverClone(pending.space.id, discard = true)
                    },
                ) {
                    Text(tr("删除未导入副本"))
                }
            },
        )
}

/** Unified confirmation before deleting the current Space's local data. Identity is
 * verified by the system unlock prompt; cancel leaves every check and file untouched. */
@Composable
internal fun DeleteLocalSpaceConfirm(state: AppState, model: EidosModel, close: () -> Unit) {
    val context = androidx.compose.ui.platform.LocalContext.current
    var deletionId by rememberSaveable { mutableStateOf<String?>(null) }
    var waiting by rememberSaveable { mutableStateOf(false) }
    val unlock = androidx.activity.compose.rememberLauncherForActivityResult(androidx.activity.result.contract.ActivityResultContracts.StartActivityForResult()) { result ->
        val id = deletionId
        deletionId = null
        waiting = false
        if (result.resultCode == android.app.Activity.RESULT_OK && id != null) {
            close()
            model.deleteLocalSpaceAfterUnlock(id)
        }
    }
    val colors = MaterialTheme.colorScheme
    // The sheet stays composed while the system prompt is pending so its result
    // launcher remains registered; a cancelled prompt returns here untouched.
    LibrarySheet("", { if (!waiting) close() }, scrollable = false, showClose = false, busy = waiting) {
        Box(
            Modifier.size(46.dp).background(colors.errorContainer, RoundedCornerShape(23.dp)),
            contentAlignment = Alignment.Center,
        ) {
            Icon(Icons.Outlined.WarningAmber, null, Modifier.size(24.dp), tint = colors.error)
        }
        Spacer(Modifier.height(12.dp))
        Text(
            tr("删除「{0}」的本机数据？", state.spaceName),
            fontSize = 19.sp, lineHeight = 26.sp, fontWeight = FontWeight.ExtraBold,
            color = colors.onSurface,
        )
        Spacer(Modifier.height(8.dp))
        Text(
            tr("此手机上的文件、版本历史和草稿将永久删除，无法撤销。"),
            fontSize = 14.sp, lineHeight = 22.sp, color = colors.onSurfaceVariant,
        )
        Spacer(Modifier.height(8.dp))
        Text(
            tr("电脑上的副本和设备配对会保留。"),
            fontSize = 14.sp, lineHeight = 22.sp, color = colors.onSurfaceVariant,
        )
        Spacer(Modifier.height(18.dp))
        SheetButton(tr("验证身份并删除"), enabled = !state.busy && !waiting, destructive = true) {
            val keyguard = context.getSystemService(android.app.KeyguardManager::class.java)
            @Suppress("DEPRECATION")
            val intent = if (keyguard.isDeviceSecure) keyguard.createConfirmDeviceCredentialIntent(tr("删除本地 Space"), tr("验证身份以删除「{0}」", state.spaceName)) else null
            if (intent == null) model.linkError(tr("请先在手机系统设置中设置锁屏密码，再删除 Space"))
            else { deletionId = state.spaceId; waiting = true; unlock.launch(intent) }
        }
        TextButton(onClick = { if (!waiting) close() }, enabled = !waiting, modifier = Modifier.fillMaxWidth()) {
            Text(tr("取消"), color = colors.primary, fontWeight = FontWeight.SemiBold)
        }
        Spacer(Modifier.height(10.dp))
    }
}

@Composable
internal fun rememberSpaceScanner(model: EidosModel): () -> Unit {
    val scanner = rememberLauncherForActivityResult(com.journeyapps.barcodescanner.ScanContract()) { result ->
        result.contents?.let {
            model.beginPeerPairing()
            model.peerPairingCode = it
            model.tab(MainTab.Sync)
            model.pairPeer(it)
        }
    }
    return { scanner.launch(peerScanOptions()) }
}
