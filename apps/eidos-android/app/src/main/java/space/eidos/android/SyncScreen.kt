@file:OptIn(androidx.compose.material3.ExperimentalMaterial3Api::class)

package space.eidos.android

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.text.font.FontWeight
import androidx.lifecycle.repeatOnLifecycle

internal enum class SyncDestination {
    Overview,
    Versions,
    CustomServer,
    DeviceManagement,
}

@Composable
internal fun LibraryTabTopBar(
    title: @Composable () -> Unit,
    navigationIcon: @Composable () -> Unit,
    actions: @Composable RowScope.() -> Unit,
) {
    TopAppBar(
        modifier = Modifier.offset(y = (-4).dp),
        expandedHeight = 46.dp,
        title = title,
        navigationIcon = navigationIcon,
        actions = actions,
    )
}

@Composable
internal fun SyncScreen(
    state: AppState,
    model: EidosModel,
    onOpenSettings: () -> Unit = {},
    destinationState: MutableState<SyncDestination> = rememberSaveable(state.spaceId) { mutableStateOf(SyncDestination.Overview) },
) {
    val lifecycle = androidx.lifecycle.compose.LocalLifecycleOwner.current.lifecycle
    val context = androidx.compose.ui.platform.LocalContext.current.applicationContext
    LaunchedEffect(lifecycle, state.peerDevices.map { it.fingerprint }, state.busy, state.peerBusy) {
        lifecycle.repeatOnLifecycle(androidx.lifecycle.Lifecycle.State.STARTED) {
            peerPresenceChanges(context).collect {
                model.checkPeerAvailability()
            }
        }
    }
    var destination by destinationState
    var scanRequest by remember { mutableStateOf(false) }
    var manualCodeRequest by remember { mutableStateOf(false) }
    var addDeviceRequest by remember { mutableStateOf(false) }
    var chooseDeviceRequest by remember { mutableStateOf(false) }
    var showAllSpacesRequest by remember { mutableStateOf(false) }
    val ready = !state.busy && !state.syncing && !state.peerBusy
    val browsing = destination == SyncDestination.CustomServer && state.customSpaces != null
    val back: () -> Unit = {
        if (browsing) model.clearCustomSpaces() else destination = SyncDestination.Overview
    }
    var deviceMenu by remember(state.spaceId) { mutableStateOf(false) }
    var removingDevice by remember(state.spaceId) { mutableStateOf<PeerDevice?>(null) }
    BackHandler(destination != SyncDestination.Overview, onBack = back)
    Column(Modifier.fillMaxSize()) {
        val landing = destination == SyncDestination.Overview
        val transferring = state.peerBusy && state.peerProgress?.let { it.finishedAt == null } == true
        if (landing) {
            val preview = state.pendingPeerSpace != null
            LibraryTabTopBar(
                navigationIcon = {
                    IconButton(onClick = {
                        if (preview) model.dismissPeerSpace() else model.tab(MainTab.Files)
                    }, enabled = !state.busy) {
                        Icon(Icons.AutoMirrored.Outlined.ArrowBack, if (preview) tr("返回同步") else tr("返回"), Modifier.size(20.dp))
                    }
                },
                title = {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        if (transferring) {
                            val peer = state.peerDevices.firstOrNull { it.fingerprint == state.peerProgress?.fingerprint }
                            Icon(LibraryIcons.laptop, null, Modifier.size(18.dp), MaterialTheme.colorScheme.onSurfaceVariant)
                            Text(peer?.name ?: tr("空间同步"), Modifier.weight(1f).padding(horizontal = 8.dp),
                                fontWeight = FontWeight.SemiBold, fontSize = 14.sp,
                                maxLines = 1, overflow = androidx.compose.ui.text.style.TextOverflow.Ellipsis)
                        } else if (!preview) {
                            Text(tr("同步"), fontSize = 17.sp, fontWeight = FontWeight.Bold)
                            Spacer(Modifier.width(6.dp))
                            Box(Modifier.weight(1f)) { SpaceSelector(state, model, compact = true) }
                        }
                    }
                },
                actions = {
                    if (!preview && !transferring) GlobalSettingsButton(!state.busy, onOpenSettings)
                },
            )
            Spacer(Modifier.height(6.dp))
        } else if (destination == SyncDestination.DeviceManagement) {
            Row(Modifier.fillMaxWidth().height(48.dp).padding(horizontal = 6.dp),
                verticalAlignment = Alignment.CenterVertically) {
                IconButton(onClick = back) {
                    Icon(Icons.AutoMirrored.Outlined.ArrowBack, tr("返回同步"), Modifier.size(20.dp))
                }
                Text(tr("设备管理"), fontSize = 17.sp, fontWeight = FontWeight.Bold)
            }
        } else TopAppBar(
            expandedHeight = 64.dp,
            windowInsets = WindowInsets(0, 0, 0, 0),
            title = {
                Text(
                    when (destination) {
                        SyncDestination.Versions -> tr("本地版本")
                        SyncDestination.CustomServer -> if (browsing) tr("选择空间") else tr("自定义服务器")
                        SyncDestination.DeviceManagement -> tr("设备管理")
                        else -> tr("同步")
                    },
                    style = MaterialTheme.typography.titleLarge,
                )
            },
            navigationIcon = {
                IconButton(onClick = back) {
                    Icon(Icons.AutoMirrored.Outlined.ArrowBack, tr("返回同步"))
                }
            },
            actions = {
                if (destination == SyncDestination.CustomServer && state.graft?.remoteUrl != null) {
                    Surface(
                        shape = RoundedCornerShape(999.dp),
                        color = if (isSystemInDarkTheme()) MaterialTheme.colorScheme.secondaryContainer
                            else Color(0xFFDCF5D8),
                        modifier = Modifier.padding(end = 14.dp),
                    ) {
                        Text(tr("已连接"), Modifier.padding(horizontal = 10.dp, vertical = 4.dp),
                            fontSize = 12.sp, fontWeight = FontWeight.Bold,
                            color = if (isSystemInDarkTheme()) MaterialTheme.colorScheme.onSecondaryContainer
                                else Color(0xFF23703A))
                    }
                }
            },
        )
        Column(
            Modifier.weight(1f).padding(horizontal = 18.dp),
            verticalArrangement = Arrangement.spacedBy(if (landing) 6.dp else 16.dp),
        ) {
            if (destination == SyncDestination.Overview) {
                Box(Modifier.weight(1f)) {
                    PeerSyncScreen(state, model, scanRequest = scanRequest, onScanHandled = { scanRequest = false },
                        manualCodeRequest = manualCodeRequest, onManualCodeHandled = { manualCodeRequest = false },
                        addDeviceRequest = addDeviceRequest, onAddDeviceHandled = { addDeviceRequest = false },
                        chooseDeviceRequest = chooseDeviceRequest, onChooseDeviceHandled = { chooseDeviceRequest = false },
                        showAllSpacesRequest = showAllSpacesRequest, onShowAllSpacesHandled = { showAllSpacesRequest = false },
                        onVersions = { id ->
                            destination = SyncDestination.Versions
                            model.showPeerVersions(id)
                        },
                        onDeviceManagement = { destination = SyncDestination.DeviceManagement },
                        onCustomServer = { destination = SyncDestination.CustomServer },
                    )
                }
            } else if (destination == SyncDestination.DeviceManagement) {
                val current = state.peerLocalSpaces.firstOrNull { it.id == state.spaceId }
                val device = state.peerDevices.firstOrNull { it.fingerprint == current?.fingerprint }
                    ?: state.peerDevices.firstOrNull()
                if (device != null) {
                    PeerDeviceManagementScreen(
                        state, model, device,
                        availability = state.peerAvailability[device.fingerprint],
                        ready = ready,
                        onDeviceClick = { deviceMenu = true },
                        onScan = { destination = SyncDestination.Overview; scanRequest = true },
                        onCustomServer = { destination = SyncDestination.CustomServer },
                    )
                } else {
                    LaunchedEffect(Unit) { destination = SyncDestination.Overview }
                }
            } else if (destination == SyncDestination.CustomServer) {
                CustomSyncScreen(state, model)
            } else {
                LocalVersions(state, model, ready)
            }
        }
    }
    val mgmtDevice = state.peerDevices.firstOrNull {
        it.fingerprint == (state.peerLocalSpaces.firstOrNull { local -> local.id == state.spaceId }?.fingerprint ?: model.peerSelectedDevice)
    } ?: state.peerDevices.firstOrNull()
    if (deviceMenu && mgmtDevice != null) {
        val availability = state.peerAvailability[mgmtDevice.fingerprint]
        val active = state.peerLocalSpaces.firstOrNull { it.id == state.spaceId && it.fingerprint == mgmtDevice.fingerprint }
        LibrarySheet(mgmtDevice.name, { deviceMenu = false }) {
            Text(peerAvailabilityLabel(availability, active?.remoteId),
                Modifier.padding(top = 4.dp, bottom = 12.dp), fontSize = 14.sp,
                lineHeight = 21.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
            val savedCount = state.peerLocalSpaces.count { it.fingerprint == mgmtDevice.fingerprint }
            val offeredOther = active != null && state.peerSpaces.any { it.fingerprint == mgmtDevice.fingerprint && it.id != active.remoteId }
            val more = active != null && (savedCount > 1 || offeredOther)
            if (active != null) {
                SheetAction(tr("打开文件"), LibraryIcons.folder, ready) {
                    deviceMenu = false
                    model.openPeerFiles(active.id)
                }
                if (more) SheetAction(tr("这台电脑的 Spaces"), LibraryIcons.space, ready) {
                    deviceMenu = false
                    destination = SyncDestination.Overview
                    showAllSpacesRequest = true
                }
                if (state.peerDevices.size > 1) SheetAction(tr("选择设备"), LibraryIcons.laptop, ready) {
                    deviceMenu = false
                    destination = SyncDestination.Overview
                    chooseDeviceRequest = true
                }
                SheetAction(tr("连接新设备"), LibraryIcons.scan, ready) {
                    deviceMenu = false
                    destination = SyncDestination.Overview
                    addDeviceRequest = true
                }
            }
            SheetAction(tr("使用配对码"), Icons.Outlined.Keyboard, ready) {
                deviceMenu = false
                destination = SyncDestination.Overview
                manualCodeRequest = true
            }
            SheetAction(tr("刷新设备状态"), LibraryIcons.sync, ready && !state.peerChecking) {
                deviceMenu = false
                model.refreshPeerAvailability()
            }
            SheetAction(tr("解除配对"), Icons.Outlined.LinkOff, ready, destructive = true) {
                deviceMenu = false
                removingDevice = mgmtDevice
            }
        }
    }
    removingDevice?.let { target ->
        AlertDialog(onDismissRequest = { removingDevice = null },
            title = { Text(tr("解除与「{0}」的配对？", target.name)) },
            text = { Text(tr("此手机已下载的文件和版本历史会保留。再次同步需要重新配对。")) },
            confirmButton = { TextButton(onClick = { removingDevice = null; model.forgetPeerDevice(target.fingerprint) }, enabled = ready) { Text(tr("解除配对"), color = MaterialTheme.colorScheme.error) } },
            dismissButton = { TextButton(onClick = { removingDevice = null }) { Text(tr("取消")) } })
    }
}

@Composable
internal fun GlobalSettingsButton(enabled: Boolean, open: () -> Unit) {
    IconButton(onClick = open, enabled = enabled, modifier = Modifier.testTag("global-settings-button")) {
        Box(Modifier.size(36.dp).background(MaterialTheme.colorScheme.secondaryContainer, CircleShape),
            contentAlignment = Alignment.Center) {
            Icon(Icons.Outlined.Settings, tr("设置"), Modifier.size(20.dp), tint = MaterialTheme.colorScheme.primary)
        }
    }
}

@Composable
internal fun SyncSpaceRow(state: AppState, model: EidosModel) {
    var switchSpace by rememberSaveable { mutableStateOf(false) }
    SettingsAction(
        LibraryIcons.space,
        tr("当前空间"),
        state.spaceName,
        enabled = !state.busy && !state.peerBusy,
        showDivider = false,
    ) { switchSpace = true }
    if (switchSpace) {
        SpaceSelector(
            state, model,
            externalOpen = switchSpace,
            onExternalOpenChange = { switchSpace = it },
        )
    }
}

internal fun customServerHost(remoteUrl: String): String =
    runCatching { java.net.URI(remoteUrl).host }.getOrNull()?.takeIf { it.isNotBlank() } ?: remoteUrl

@Composable
internal fun LocalVersions(state: AppState, model: EidosModel, ready: Boolean) {
    val colors = MaterialTheme.colorScheme
    val graft = state.graft
    val canSave = ready && graft != null && (graft.dirty || !graft.initialized)
    val locale = java.util.Locale.forLanguageTag(AppLanguage.localeTag())
    val clock = remember(locale) {
        java.text.DateFormat.getDateTimeInstance(java.text.DateFormat.MEDIUM, java.text.DateFormat.MEDIUM, locale)
    }
    LazyColumn(Modifier.fillMaxWidth(), contentPadding = PaddingValues(bottom = 24.dp)) {
        item {
            Row(Modifier.fillMaxWidth().heightIn(min = 52.dp), verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                Icon(LibraryIcons.history, null, Modifier.size(20.dp), colors.primary)
                Text(localVersionSummary(graft), Modifier.weight(1f), fontSize = 16.sp,
                    lineHeight = 22.sp, fontWeight = FontWeight.Bold)
                IconButton(onClick = model::refreshLocalVersions, enabled = ready) {
                    Icon(LibraryIcons.sync, tr("刷新状态"), Modifier.size(19.dp))
                }
            }
            Text(tr("保存数据文件、笔记和附件的本地版本，不会发送到电脑。"),
                Modifier.padding(bottom = 18.dp), fontSize = 14.sp, lineHeight = 22.sp,
                color = colors.onSurfaceVariant)
            SheetButton(tr("保存本地版本"), canSave, onClick = model::checkpoint)
            state.syncMessage?.let {
                Text(it, Modifier.padding(top = 10.dp), style = MaterialTheme.typography.bodySmall)
            }
            Text(tr("最近 50 个版本"), fontSize = 16.sp, fontWeight = FontWeight.Bold,
                modifier = Modifier.padding(top = 28.dp, bottom = 10.dp))
        }
        if (state.localVersions.isEmpty()) {
            item {
                Text(if (ready) tr("尚无本地版本") else tr("正在读取版本状态"),
                    Modifier.padding(vertical = 10.dp), color = colors.onSurfaceVariant, fontSize = 14.sp)
            }
        }
        items(state.localVersions, key = { it.id }) { version ->
            Row(Modifier.fillMaxWidth().padding(vertical = 12.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                Icon(LibraryIcons.history, null, Modifier.size(18.dp), colors.onSurfaceVariant)
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    val date = version.timestampMs?.let { clock.format(java.util.Date(it)) }
                    val note = version.message.takeUnless {
                        it.isBlank() || it == "Save Eidos Android changes" || it == "Save iOS changes"
                    }
                    Text(date ?: note ?: tr("本机版本"), fontSize = 15.sp, lineHeight = 21.sp, fontWeight = FontWeight.SemiBold)
                    if (date != null && note != null) {
                        Text(note, fontSize = 14.sp, lineHeight = 20.sp)
                    }
                    Text(version.id.take(12), fontSize = 12.sp, lineHeight = 16.sp,
                        color = colors.onSurfaceVariant, fontFamily = androidx.compose.ui.text.font.FontFamily.Monospace)
                }
            }
            HorizontalDivider(color = colors.outlineVariant)
        }
    }
}

internal fun syncOverviewTitle(state: AppState): String =
    when {
        state.syncing -> tr("正在同步")
        state.graft == null -> tr("正在读取状态")
        state.graft.remoteUrl == null -> tr("仅保存在本机")
        state.mergeReview != null || state.graft.syncStatus == "needs_merge" -> tr("需要合并版本")
        state.backgroundSync?.state == "RUNNING" -> tr("正在后台同步")
        state.backgroundSync?.pending == true -> tr("等待后台同步")
        state.graft.syncStatus == "failed" -> tr("同步未完成")
        state.graft.syncStatus == "interrupted" -> tr("上次同步中断")
        state.graft.syncStatus == "completed" -> tr("上次同步已完成")
        else -> tr("有待同步的版本")
    }

internal fun localVersionSummary(graft: GraftState?): String =
    when {
        graft == null -> tr("正在读取版本状态")
        !graft.initialized -> tr("尚未创建版本")
        graft.dirty -> tr("有待保存的文件改动")
        else -> tr("本地版本已保存")
    }

@Composable
internal fun SyncNavigationRow(
    title: String,
    subtitle: String,
    icon: ImageVector,
    enabled: Boolean,
    onClick: () -> Unit,
    compact: Boolean = false,
) {
    Row(
        Modifier.fillMaxWidth()
            .clickable(enabled = enabled, onClick = onClick)
            .heightIn(min = if (compact) 52.dp else 64.dp)
            .padding(horizontal = 14.dp, vertical = if (compact) 4.dp else 8.dp),
        horizontalArrangement = Arrangement.spacedBy(16.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(icon, null, Modifier.size(21.dp), tint = MaterialTheme.colorScheme.primary)
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Text(title, style = MaterialTheme.typography.titleSmall.copy(fontWeight = FontWeight.SemiBold))
            Text(
                subtitle,
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
        Icon(Icons.Outlined.ChevronRight, null, tint = MaterialTheme.colorScheme.onSurfaceVariant)
    }
}
