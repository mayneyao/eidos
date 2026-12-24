@file:OptIn(androidx.compose.material3.ExperimentalMaterial3Api::class)

package space.eidos.android

import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.selection.selectable
import androidx.compose.ui.semantics.Role
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.rotate
import androidx.compose.foundation.clickable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.sp
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Modifier
import androidx.compose.ui.Alignment
import androidx.compose.ui.unit.dp
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import com.journeyapps.barcodescanner.ScanContract
import com.journeyapps.barcodescanner.ScanOptions

internal fun peerErrorMessage(error: String): String = when {
    error.contains("413") || error.contains("Request too large", ignoreCase = true) ||
        error.contains("exceeds 256", ignoreCase = true) ->
        tr("发送包超过电脑单次接收上限（256 MiB）。本机文件已保留，请减小本次同步内容后重试；分片续传将在后续版本提供。")
    error.contains("Pairing code expired", ignoreCase = true) ->
        tr("配对码已过期。请在电脑上生成新的配对码后，再用手机扫描重试。")
    error.contains("Space is closed", ignoreCase = true) ->
        tr("电脑已关闭此 Space。请在电脑重新打开此 Space 并开启设备同步，再从手机重试。本机文件已保留。")
    error.contains("Device is not authorized", ignoreCase = true) ||
        error.contains("not authorized", ignoreCase = true) ->
        tr("电脑尚未授权此手机同步此 Space。请在电脑确认设备仍在已配对列表且此 Space 已开放同步；必要时用电脑上的新配对码重新配对。")
    else -> error
}

@Composable
internal fun PeerInlineStatus(state: AppState, model: EidosModel, fingerprint: String, remoteId: String) {
    val progress = state.peerProgress?.takeIf { it.fingerprint == fingerprint && it.remoteId == remoteId } ?: return
    Column(Modifier.fillMaxWidth().padding(start = 36.dp, bottom = 12.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Text(progress.error?.let(::peerErrorMessage) ?: tr(progress.stage), style = MaterialTheme.typography.bodySmall,
            color = if (progress.error != null) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurfaceVariant)
        if (progress.finishedAt == null) {
            PeerTransferStatus(progress)
            TextButton(onClick = model::cancelPeerPairing) { Text(tr("停止同步")) }
        }
    }
}

@Composable
private fun PeerPairingStep(number: String, title: String, detail: String) {
    Row(horizontalArrangement = Arrangement.spacedBy(16.dp)) {
        Text(number, style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant,
            modifier = Modifier.padding(top = 3.dp))
        Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Text(title, style = MaterialTheme.typography.titleSmall)
            Text(detail, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
    }
}

// Reserve room for the actions before sizing the scanner. Large text can still scroll.
@Composable
private fun PairingLayout(
    modifier: Modifier,
    instructions: @Composable () -> Unit,
    scanner: @Composable () -> Unit,
    actions: @Composable () -> Unit,
) {
    BoxWithConstraints(modifier) {
        val viewport = constraints.maxHeight
        androidx.compose.ui.layout.Layout(
            modifier = Modifier.fillMaxWidth().verticalScroll(rememberScrollState()),
            content = {
                Column(Modifier.padding(top = 8.dp)) { instructions() }
                Box { scanner() }
                Column { actions() }
            },
        ) { children, bounds ->
            val loose = bounds.copy(minHeight = 0)
            val heading = children[0].measure(loose)
            val buttons = children[2].measure(loose)
            val height = (viewport - heading.height - buttons.height)
                .coerceIn(144.dp.roundToPx(), 302.dp.roundToPx())
            val frame = children[1].measure(loose.copy(minHeight = height, maxHeight = height))
            layout(bounds.maxWidth, heading.height + frame.height + buttons.height) {
                heading.placeRelative(0, 0)
                frame.placeRelative(0, heading.height)
                buttons.placeRelative(0, heading.height + frame.height)
            }
        }
    }
}

internal fun peerScanOptions() = ScanOptions()
    .setDesiredBarcodeFormats(ScanOptions.QR_CODE)
    .setPrompt(tr("扫描电脑上的 Eidos 配对二维码"))
    .setBeepEnabled(false)
    .setOrientationLocked(false)

@Composable
internal fun PeerSyncScreen(state: AppState, model: EidosModel, scanRequest: Boolean = false, onScanHandled: () -> Unit = {}, onVersions: (String) -> Unit = {}, onDeviceManagement: (() -> Unit)? = null, onCustomServer: (() -> Unit)? = null, manualCodeRequest: Boolean = false, onManualCodeHandled: () -> Unit = {}, addDeviceRequest: Boolean = false, onAddDeviceHandled: () -> Unit = {}, chooseDeviceRequest: Boolean = false, onChooseDeviceHandled: () -> Unit = {}, showAllSpacesRequest: Boolean = false, onShowAllSpacesHandled: () -> Unit = {}) {
    var code by rememberSaveable { mutableStateOf(model.peerPairingCode) }
    var addDevice by rememberSaveable { mutableStateOf(false) }
    var manualCode by rememberSaveable { mutableStateOf(model.peerPairingCode.isNotEmpty()) }
    val current = state.peerLocalSpaces.firstOrNull { it.id == state.spaceId }
    var selectedDevice by rememberSaveable(state.spaceId) { mutableStateOf(current?.fingerprint ?: model.peerSelectedDevice) }
    var showAll by rememberSaveable(state.spaceId, selectedDevice) { mutableStateOf(false) }
    var choosingDevice by rememberSaveable { mutableStateOf(false) }
    var deviceMenu by remember(state.spaceId, selectedDevice) { mutableStateOf(false) }
    var removing by remember { mutableStateOf<PeerDevice?>(null) }
    val ready = !state.busy && !state.peerBusy && !state.syncing
    val device = state.peerDevices.firstOrNull { it.fingerprint == selectedDevice } ?: state.peerDevices.firstOrNull()
    LaunchedEffect(state.peerDevices.map { it.fingerprint }) {
        if (device != null) selectedDevice = device.fingerprint
    }
    LaunchedEffect(state.peerMessage, state.peerProgress?.fingerprint) {
        if (state.peerMessage == "设备已连接，请选择要同步的 Space" || (addDevice && state.peerProgress != null)) {
            code = ""
            if (state.peerMessage == "设备已连接，请选择要同步的 Space") showAll = true
            selectedDevice = state.peerProgress?.fingerprint ?: model.peerSelectedDevice ?: selectedDevice
            addDevice = false
        }
    }
    LaunchedEffect(selectedDevice) { model.peerSelectedDevice = selectedDevice }
    val scanner =
        rememberLauncherForActivityResult(ScanContract()) { result ->
            result.contents?.let {
                addDevice = true
                code = it
                model.peerPairingCode = it
                model.pairPeer(it)
            }
        }
    LaunchedEffect(scanRequest) {
        if (scanRequest) {
            onScanHandled()
            if (ready) {
                model.beginPeerPairing()
                scanner.launch(peerScanOptions())
            }
        }
    }
    LaunchedEffect(manualCodeRequest) {
        if (manualCodeRequest) {
            onManualCodeHandled()
            if (ready) {
                model.beginPeerPairing()
                addDevice = true
                manualCode = true
            }
        }
    }
    LaunchedEffect(addDeviceRequest) {
        if (addDeviceRequest) {
            onAddDeviceHandled()
            if (ready) {
                model.beginPeerPairing()
                addDevice = true
                manualCode = false
            }
        }
    }
    LaunchedEffect(chooseDeviceRequest) {
        if (chooseDeviceRequest) {
            onChooseDeviceHandled()
            if (state.peerDevices.isNotEmpty()) choosingDevice = true
        }
    }
    LaunchedEffect(showAllSpacesRequest) {
        if (showAllSpacesRequest) {
            onShowAllSpacesHandled()
            showAll = true
        }
    }
    state.pendingPeerSpace?.let { remote ->
        androidx.activity.compose.BackHandler { model.dismissPeerSpace() }
        LaunchedEffect(remote) {
            addDevice = false
            code = ""
            manualCode = false
        }
        PeerSpacePreview(
            remote.name,
            state.peerDevices.firstOrNull { it.fingerprint == remote.fingerprint }?.name,
            ready,
            confirm = { model.openPendingPeerSpace(remote) },
            scan = { scanner.launch(peerScanOptions()) },
        )
        return
    }
    if (choosingDevice) {
        LibrarySheet(tr("选择设备"), { choosingDevice = false }, scrollable = false) {
            val colors = MaterialTheme.colorScheme
            Column(Modifier.weight(1f, fill = false).verticalScroll(rememberScrollState())) {
                state.peerDevices.forEach { peer ->
                    val selected = peer.fingerprint == device?.fingerprint
                    Row(
                        Modifier.fillMaxWidth().heightIn(min = 66.dp)
                            .background(if (selected) colors.secondaryContainer else Color.Transparent, RoundedCornerShape(14.dp))
                            .selectable(selected = selected, enabled = ready, role = Role.RadioButton) {
                                selectedDevice = peer.fingerprint
                                deviceMenu = false
                                choosingDevice = false
                            }.padding(horizontal = 12.dp, vertical = 10.dp),
                        horizontalArrangement = Arrangement.spacedBy(12.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Icon(LibraryIcons.laptop, null, Modifier.size(21.dp), if (selected) colors.primary else colors.onSurfaceVariant)
                        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                            Text(peer.name, color = if (selected) colors.primary else colors.onSurface,
                                fontSize = 15.sp, lineHeight = 20.sp, fontWeight = FontWeight.Bold)
                            Text(peerAvailabilityLabel(state.peerAvailability[peer.fingerprint]),
                                fontSize = 12.sp, lineHeight = 17.sp, color = colors.onSurfaceVariant)
                        }
                        if (selected) Icon(Icons.Outlined.Check, null, Modifier.size(18.dp), colors.primary)
                    }
                }
            }
            Spacer(Modifier.height(12.dp))
            SheetAction(tr("连接新设备"), LibraryIcons.scan, ready) {
                choosingDevice = false
                model.beginPeerPairing()
                addDevice = true
                manualCode = false
            }
        }
    }
    removing?.let { target ->
        AlertDialog(onDismissRequest = { removing = null },
            title = { Text(tr("解除与「{0}」的配对？", target.name)) },
            text = { Text(tr("此手机已下载的文件和版本历史会保留。再次同步需要重新配对。")) },
            confirmButton = { TextButton(onClick = { removing = null; model.forgetPeerDevice(target.fingerprint) }, enabled = ready) { Text(tr("解除配对"), color = MaterialTheme.colorScheme.error) } },
            dismissButton = { TextButton(onClick = { removing = null }) { Text(tr("取消")) } })
    }
    Column(Modifier.fillMaxSize(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        val transfer = state.peerProgress?.takeIf { it.finishedAt == null && state.peerBusy }
        if (transfer != null) {
            PeerTransferPage(
                transfer,
                initialCopy = transfer.remoteId != null && transfer.fingerprint != null &&
                    state.peerLocalSpaces.none { it.fingerprint == transfer.fingerprint && it.remoteId == transfer.remoteId },
                cancel = model::cancelPeerPairing,
            )
        } else if (device != null) {
            val availability = state.peerAvailability[device.fingerprint]
            val saved = state.peerLocalSpaces.filter { it.fingerprint == device.fingerprint }
            val offered = state.peerSpaces.filter { it.fingerprint == device.fingerprint }
            val active = current?.takeIf { it.fingerprint == device.fingerprint }
            val more = active != null && (saved.size > 1 || offered.any { it.id != active.remoteId })
            val focused = active != null && !showAll && state.peerProgress?.let {
                it.fingerprint == device.fingerprint && it.remoteId != active.remoteId
            } != true
            val scanSpace = {
                model.beginPeerPairing()
                scanner.launch(peerScanOptions())
            }
            if (deviceMenu) {
                LibrarySheet(device.name, { deviceMenu = false }) {
                    Text(peerAvailabilityLabel(availability, active?.remoteId),
                        Modifier.padding(top = 4.dp, bottom = 12.dp), fontSize = 14.sp,
                        lineHeight = 21.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    if (focused && active != null) {
                        SheetAction(tr("打开文件"), LibraryIcons.folder, ready) {
                            deviceMenu = false
                            model.openPeerFiles(active.id)
                        }
                        if (more) SheetAction(tr("这台电脑的 Spaces"), LibraryIcons.space, ready) {
                            deviceMenu = false
                            showAll = true
                        }
                        if (state.peerDevices.size > 1) SheetAction(tr("选择设备"), LibraryIcons.laptop, ready) {
                            deviceMenu = false
                            choosingDevice = true
                        }
                        SheetAction(tr("连接新设备"), LibraryIcons.scan, ready) {
                            deviceMenu = false
                            model.beginPeerPairing()
                            addDevice = true
                            manualCode = false
                        }
                    }
                    if (!focused && onCustomServer != null) {
                        SheetAction(tr("自定义服务器"), Icons.Outlined.Dns, ready) {
                            deviceMenu = false
                            onCustomServer()
                        }
                    }
                    SheetAction(tr("使用配对码"), Icons.Outlined.Keyboard, ready) {
                        deviceMenu = false
                        model.beginPeerPairing()
                        addDevice = true
                        manualCode = true
                    }
                    SheetAction(tr("刷新设备状态"), LibraryIcons.sync, ready && !state.peerChecking) {
                        deviceMenu = false
                        model.refreshPeerAvailability()
                    }
                    SheetAction(tr("解除配对"), Icons.Outlined.LinkOff, ready, destructive = true) {
                        deviceMenu = false
                        removing = device
                    }
                }
            }
            if (focused && active != null) {
                PeerSpaceSummary(state, model, active, availability, ready, onVersions,
                    deviceRow = {
                        SettingsAction(LibraryIcons.laptop, device.name, when {
                            availability?.fresh() != true -> tr("正在检测连接…")
                            availability.revoked -> tr("授权已撤销")
                            availability.reachable -> tr("在线")
                            else -> tr("离线")
                        }, ready) { if (onDeviceManagement != null) onDeviceManagement() else deviceMenu = true }
                    },
                    onRepair = {
                        model.beginPeerPairing()
                        addDevice = true
                        manualCode = false
                    },
                )
            } else {
                val locals = saved.sortedByDescending { it.id == state.spaceId }
                val remotes = offered
                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                    TextButton(onClick = { choosingDevice = true }, modifier = Modifier.weight(1f)
                        .heightIn(min = 56.dp).semantics { contentDescription = tr("选择设备") },
                        contentPadding = PaddingValues(vertical = 8.dp), enabled = ready) {
                        Icon(LibraryIcons.laptop, null, Modifier.size(19.dp), tint = MaterialTheme.colorScheme.onSurfaceVariant)
                        Column(Modifier.weight(1f).padding(horizontal = 12.dp),
                            verticalArrangement = Arrangement.spacedBy(4.dp)) {
                            Text(device.name, style = MaterialTheme.typography.titleSmall, color = MaterialTheme.colorScheme.onSurface,
                                maxLines = 2, overflow = androidx.compose.ui.text.style.TextOverflow.Ellipsis)
                            Text(peerAvailabilityLabel(availability), style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant)
                        }
                        Icon(LibraryIcons.expand, null, Modifier.size(16.dp), tint = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                    IconButton(onClick = scanSpace, enabled = ready) {
                        Icon(LibraryIcons.scan, tr("扫码打开 Space"), Modifier.size(20.dp))
                    }
                    IconButton(onClick = { deviceMenu = true }, enabled = ready) {
                        Icon(Icons.Outlined.MoreHoriz, tr("设备操作"), Modifier.size(19.dp))
                    }
                }
                HorizontalDivider()
                Column(Modifier.weight(1f).verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Text(tr("这台电脑的 Spaces"), style = MaterialTheme.typography.titleSmall, modifier = Modifier.padding(vertical = 12.dp))
                locals.forEach { local ->
                    val status = local.syncStatus
                    val isRevoked =
                        availability?.revoked == true ||
                            (status.state == PeerSpaceSyncState.NEEDS_ATTENTION &&
                                status.attentionReason == PeerAttentionReason.REVOKED)
                    val lastSuccess = local.lastSynced ?: status.lastSuccessAt
                    Row(Modifier.fillMaxWidth().padding(vertical = 12.dp), verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                        Icon(Icons.Outlined.Folder, null, tint = MaterialTheme.colorScheme.onSurfaceVariant)
                        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                            Text(local.name, style = MaterialTheme.typography.titleSmall)
                            Text(lastSuccess?.let { tr("已下载 · ") + java.text.DateFormat.getDateTimeInstance(java.text.DateFormat.SHORT, java.text.DateFormat.SHORT, java.util.Locale.forLanguageTag(AppLanguage.localeTag())).format(java.util.Date(it)) }
                                ?: tr("已下载 · 等待同步"), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                            when {
                                isRevoked ->
                                    Text(tr("设备授权已撤销 · 请重新配对"), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.error)
                                status.state == PeerSpaceSyncState.NEEDS_ATTENTION ->
                                    Text(peerAttentionTitle(status.attentionReason), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.error)
                                status.pendingUpload || status.state == PeerSpaceSyncState.PENDING_UPLOAD ->
                                    Text(tr("有本地修改，等待同步"), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                                status.state == PeerSpaceSyncState.OFFLINE_BACKOFF && status.lastAttemptAt != null ->
                                    Text(tr("离线退避中 · 最近尝试 {0}", libraryTimeLabel(status.lastAttemptAt)), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                                availability?.reachable == true && local.remoteId !in availability.spaces ->
                                    Text(tr("电脑尚未开放此 Space"), style = MaterialTheme.typography.bodySmall)
                            }
                            if (local.unsupportedFiles.isNotEmpty())
                                Text(tr("{0} 已保留，需要电脑端支持的功能，暂无法在本机打开。", local.unsupportedFiles.joinToString("、")),
                                    style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                        }
                        if (isRevoked) {
                            OutlinedButton(onClick = { model.beginPeerPairing(); addDevice = true; manualCode = false }, enabled = ready) { Text(tr("重新配对")) }
                        } else {
                            OutlinedButton(onClick = { model.syncPeerSpace(local.id) }, enabled = ready && availability?.canSync(local.remoteId) == true) { Text(tr("同步")) }
                        }
                        var menu by remember(local.id) { mutableStateOf(false) }
                        Box {
                            IconButton(onClick = { menu = true }, enabled = ready) { Icon(Icons.Outlined.MoreHoriz, tr("{0} 操作", local.name)) }
                            DropdownMenu(expanded = menu, onDismissRequest = { menu = false }) {
                                DropdownMenuItem(text = { Text(tr("打开文件")) }, onClick = { menu = false; model.openPeerFiles(local.id) })
                                DropdownMenuItem(text = { Text(tr("本地版本")) }, onClick = { menu = false; onVersions(local.id) })
                            }
                        }
                    }
                    PeerInlineStatus(state, model, device.fingerprint, local.remoteId)
                    HorizontalDivider()
                }
                remotes.filter { remote -> locals.none { it.remoteId == remote.id } }.forEach { remote ->
                    Row(Modifier.fillMaxWidth().padding(vertical = 12.dp), verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                        Icon(Icons.Outlined.Folder, null, tint = MaterialTheme.colorScheme.onSurfaceVariant)
                        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                            Text(remote.name, style = MaterialTheme.typography.titleSmall)
                            Text(tr("尚未下载到手机"), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                        }
                        TextButton(onClick = { model.connectPeerSpace(remote) }, enabled = ready && availability?.canSync(remote.id) == true) { Text(tr("下载")) }
                    }
                    PeerInlineStatus(state, model, device.fingerprint, remote.id)
                    HorizontalDivider()
                }
                if (locals.isEmpty() && remotes.isEmpty()) Text(
                    if (state.peerChecking) tr("正在读取 Spaces…") else if (availability?.reachable == true) tr("电脑尚未开放 Space") else tr("电脑离线，连接后可查看它的 Spaces。"),
                    style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                if (more) TextButton(onClick = { showAll = !showAll }, enabled = ready) {
                    Text(if (showAll) tr("当前 Space") else tr("这台电脑的 Spaces"))
                    Icon(if (showAll) Icons.Outlined.ExpandLess else Icons.Outlined.ExpandMore, null)
                }
                Text(tr("已下载的 Space 可在「资料」中离线使用。"), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)

            }
            }
        }
        if (transfer == null && device == null) {
            val scan = {
                model.beginPeerPairing()
                scanner.launch(peerScanOptions())
            }
            PairingLayout(
                modifier = Modifier.weight(1f),
                instructions = {
                    Text(tr("扫码连接空间"), fontSize = 28.sp, lineHeight = 36.sp, fontWeight = FontWeight.Bold)
                    Text(tr("在电脑上打开目标空间，选择「在手机上打开」。"),
                        modifier = Modifier.padding(top = 16.dp, bottom = 29.dp),
                        style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                },
                scanner = {
                    Box(
                        modifier = Modifier.fillMaxSize()
                            .background(Color(0xFF192237), RoundedCornerShape(24.dp))
                            .clickable(enabled = ready, onClickLabel = tr("扫描配对二维码"), onClick = scan),
                        contentAlignment = Alignment.Center,
                    ) {
                        Canvas(Modifier.size(144.dp)) {
                            val inset = 3.dp.toPx()
                            val end = 33.dp.toPx()
                            val bend = 18.dp.toPx()
                            val corner = Path().apply {
                                moveTo(inset, end)
                                lineTo(inset, bend)
                                quadraticTo(inset, inset, bend, inset)
                                lineTo(end, inset)
                            }
                            val stroke = Stroke(5.dp.toPx(), cap = StrokeCap.Round)
                            repeat(4) { turn ->
                                rotate(90f * turn) { drawPath(corner, Color.White, style = stroke) }
                            }
                            val span = Offset(40.dp.toPx(), 0f)
                            drawLine(Color.White, center - span, center + span, stroke.width, StrokeCap.Round)
                        }
                    }
                },
                actions = {
                    Spacer(Modifier.height(39.dp))
                    SheetButton(tr("扫描配对二维码"), ready, onClick = scan)
                    Spacer(Modifier.height(12.dp))
                    LibrarySecondaryButton(tr("使用配对码"), ready) {
                        model.beginPeerPairing()
                        addDevice = true
                        manualCode = true
                    }
                    if (state.graft?.remoteUrl != null) {
                        Text(
                            tr("服务器单独已连接 · {0}", customServerHost(checkNotNull(state.graft?.remoteUrl))),
                            Modifier.padding(top = 12.dp),
                            fontSize = 13.sp, lineHeight = 18.sp,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                    if (onCustomServer != null) {
                        Row(
                            Modifier.padding(top = 8.dp).fillMaxWidth()
                                .clickable(enabled = ready, onClick = onCustomServer)
                                .heightIn(min = 52.dp).padding(vertical = 6.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(12.dp),
                        ) {
                            Icon(Icons.Outlined.Dns, null, Modifier.size(20.dp),
                                MaterialTheme.colorScheme.onSurfaceVariant)
                            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                                Text(tr("自定义服务器"), fontSize = 15.sp, lineHeight = 20.sp,
                                    fontWeight = FontWeight.SemiBold)
                                Text(state.graft?.remoteUrl?.let { customServerHost(it) }
                                    ?: tr("连接自建 Graft 服务器，无需 Eidos 账号"),
                                    fontSize = 13.sp, lineHeight = 17.sp,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant)
                            }
                            Icon(LibraryIcons.next, null, Modifier.size(17.dp),
                                MaterialTheme.colorScheme.onSurfaceVariant)
                        }
                    }
                    if (!addDevice && state.peerProgress == null) {
                        state.peerMessage?.let { Text(tr(it), style = MaterialTheme.typography.bodySmall) }
                        state.error?.let { Text(peerErrorMessage(it), color = MaterialTheme.colorScheme.error) }
                    }
                },
            )
        }
        if (addDevice && transfer == null) {
            val colors = MaterialTheme.colorScheme
            val keyboard = androidx.compose.ui.platform.LocalSoftwareKeyboardController.current
            val waiting = state.peerWaitingComputer
            val submit = {
                keyboard?.hide()
                model.pairPeer(code)
            }
            LibrarySheet(
                title = when {
                    waiting != null -> tr("等待电脑授权")
                    state.peerBusy -> tr("正在连接电脑")
                    manualCode -> tr("输入配对码")
                    else -> tr("连接新设备")
                },
                busy = state.peerBusy,
                close = { addDevice = false },
                closeLabel = tr("返回同步"),
            ) {
                if (state.peerBusy) {
                    if (waiting != null) {
                        Row(Modifier.fillMaxWidth().padding(vertical = 12.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                            Icon(LibraryIcons.laptop, null, Modifier.size(20.dp), colors.primary)
                            Text(waiting, fontSize = 16.sp, fontWeight = FontWeight.SemiBold)
                        }
                        state.peerMessage?.let { Text(tr(it), style = MaterialTheme.typography.bodyMedium,
                            color = colors.onSurfaceVariant) }
                    }
                    LinearProgressIndicator(Modifier.fillMaxWidth().padding(vertical = 20.dp))
                    LibrarySecondaryButton(tr("取消配对"), true, model::cancelPeerPairing)
                } else {
                    Text(
                        if (manualCode) tr("粘贴电脑显示的配对码，连接后在电脑上允许此设备。")
                        else tr("在电脑上打开 Space，选择「在手机上打开」，然后扫码或粘贴配对码。"),
                        Modifier.padding(top = 4.dp, bottom = 16.dp),
                        fontSize = 14.sp, lineHeight = 22.sp, color = colors.onSurfaceVariant,
                    )
                    if (manualCode) {
                        TextField(
                            value = code,
                            onValueChange = { code = it; model.peerPairingCode = it },
                            label = { Text(tr("配对码")) },
                            modifier = Modifier.fillMaxWidth(),
                            enabled = ready,
                            maxLines = 3,
                            shape = RoundedCornerShape(14.dp),
                            colors = TextFieldDefaults.colors(
                                focusedContainerColor = colors.surfaceContainer,
                                unfocusedContainerColor = colors.surfaceContainer,
                                focusedIndicatorColor = Color.Transparent,
                                unfocusedIndicatorColor = Color.Transparent,
                            ),
                            keyboardOptions = androidx.compose.foundation.text.KeyboardOptions(
                                autoCorrectEnabled = false,
                                keyboardType = androidx.compose.ui.text.input.KeyboardType.Password,
                                imeAction = androidx.compose.ui.text.input.ImeAction.Done,
                            ),
                            keyboardActions = androidx.compose.foundation.text.KeyboardActions(
                                onDone = { if (code.isNotBlank() && ready) submit() },
                            ),
                        )
                    }
                    val problem = state.error
                    if (problem != null || state.peerMessage != null) {
                        Text(if (problem != null) peerErrorMessage(problem) else tr(state.peerMessage.orEmpty()),
                            Modifier.padding(top = 10.dp), fontSize = 14.sp, lineHeight = 21.sp,
                            color = if (problem != null) colors.error else colors.onSurfaceVariant)
                    }
                    if (manualCode) {
                        Spacer(Modifier.height(18.dp))
                        SheetButton(tr("连接电脑"), code.isNotBlank() && ready, onClick = submit)
                    } else {
                        SheetButton(tr("扫描配对二维码"), ready) { scanner.launch(peerScanOptions()) }
                        Spacer(Modifier.height(12.dp))
                        LibrarySecondaryButton(tr("使用配对码"), ready) { manualCode = true }
                    }
                }
            }
        }
    }
}
