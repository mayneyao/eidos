package space.eidos.android

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

@Composable
internal fun LibrarySettings(
    state: AppState,
    model: EidosModel,
    scan: () -> Unit,
    close: () -> Unit,
    language: () -> Unit,
    plugins: () -> Unit,
    importFiles: () -> Unit,
    export: () -> Unit,
    trashRequest: Boolean = false,
    openRestored: (SpaceFile) -> Unit = {},
) {
    var page by rememberSaveable(state.spaceId) { mutableStateOf("") }
    var versions by rememberSaveable(state.spaceId) { mutableStateOf(false) }
    var trash by rememberSaveable(state.spaceId) { mutableStateOf(trashRequest) }
    var appearance by rememberSaveable { mutableStateOf(false) }
    var switchSpace by rememberSaveable { mutableStateOf(false) }
    var confirmDelete by rememberSaveable { mutableStateOf(false) }
    val context = androidx.compose.ui.platform.LocalContext.current
    val openVersions: () -> Unit = {
        trash = false
        versions = true
        model.refreshLocalVersions()
    }
    val back: () -> Unit = {
        when {
            trash -> trash = false
            versions -> versions = false
            page == "manage" -> page = ""
            else -> close()
        }
    }
    BackHandler(onBack = back)
    Column(Modifier.fillMaxSize().safeDrawingPadding()) {
        val rootPage = page.isEmpty() && !versions && !trash
        Row(Modifier.fillMaxWidth().height(48.dp).padding(horizontal = 12.dp), verticalAlignment = Alignment.CenterVertically) {
            IconButton(onClick = back) {
                Icon(Icons.AutoMirrored.Outlined.ArrowBack, tr("返回"), Modifier.size(20.dp))
            }
            if (rootPage) {
                Box(Modifier.weight(1f).padding(start = 6.dp)) {
                    SpaceSelector(state, model, scan, compact = true)
                }
                Spacer(Modifier.size(48.dp))
            } else {
                Text(
                    if (trash) tr("回收站") else if (versions) tr("本地版本") else tr("当前空间"),
                    Modifier.weight(1f).padding(start = 3.dp),
                    fontSize = 17.sp, fontWeight = FontWeight.Bold,
                    maxLines = 1, overflow = TextOverflow.Ellipsis,
                )
            }
        }
        when {
            trash -> TrashScreen(
                state, model,
                close = { trash = false },
                openVersions = openVersions,
                returnToLibrary = { close(); model.tab(MainTab.Files) },
                openRestored = openRestored,
            )
            versions -> Column(Modifier.padding(horizontal = 18.dp)) {
                LocalVersions(state, model, !state.busy && !state.syncing && !state.peerBusy)
            }
            page == "manage" -> Column(Modifier.verticalScroll(rememberScrollState()).padding(horizontal = 20.dp)) {
                Row(
                    Modifier.fillMaxWidth().padding(top = 10.dp, bottom = 6.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                ) {
                    val colors = MaterialTheme.colorScheme
                    Icon(
                        LibraryIcons.space, null, Modifier.size(42.dp)
                            .background(colors.secondaryContainer, RoundedCornerShape(12.dp)).padding(10.dp),
                        tint = colors.onSurfaceVariant,
                    )
                    Column(Modifier.weight(1f)) {
                        Text(state.spaceName, fontSize = 17.sp, lineHeight = 23.sp,
                            fontWeight = FontWeight.Bold, maxLines = 2, overflow = TextOverflow.Ellipsis)
                        Text(
                            if (state.graft?.remoteUrl != null) tr("本地空间 · 与服务器同步中")
                            else tr("本地空间 · 仅保存在本机"),
                            fontSize = 13.sp, lineHeight = 18.sp, color = colors.onSurfaceVariant,
                            maxLines = 1, overflow = TextOverflow.Ellipsis,
                        )
                    }
                }
                SettingsAction(LibraryIcons.space, tr("切换空间"), enabled = !state.busy && !state.peerBusy, legacyStyle = true) {
                    switchSpace = true
                }
                SettingsAction(LibraryIcons.sync, tr("同步"), enabled = !state.busy, legacyStyle = true) {
                    close()
                    model.tab(MainTab.Sync)
                }
                SettingsAction(LibraryIcons.history, tr("本地版本"), enabled = !state.busy && !state.peerBusy && !state.syncing, legacyStyle = true) {
                    versions = true
                    model.refreshLocalVersions()
                }
                SettingsAction(Icons.Outlined.DeleteOutline, tr("回收站"), enabled = !state.busy && !state.peerBusy, showDivider = false, legacyStyle = true) {
                    trash = true
                }
                SettingsHeading(tr("本机数据"))
                SettingsAction(
                    Icons.Outlined.DeleteOutline,
                    tr("删除本机数据"),
                    tr("仅移除此设备上的「{0}」", state.spaceName),
                    enabled = !state.busy && !state.peerBusy,
                    destructive = true,
                    showDivider = false,
                    legacyStyle = true,
                ) { confirmDelete = true }
                Spacer(Modifier.height(18.dp))
            }
            else -> Column(Modifier.verticalScroll(rememberScrollState()).padding(horizontal = 24.dp)) {
                Text(
                    tr("设置"),
                    Modifier.padding(top = 12.dp, bottom = 26.dp),
                    fontSize = 28.sp, lineHeight = 36.sp, fontWeight = FontWeight.Bold,
                    color = MaterialTheme.colorScheme.onSurface,
                    maxLines = 1, overflow = TextOverflow.Ellipsis,
                )
                SettingsHeading(tr("当前空间"), top = 0.dp)
                SettingsAction(LibraryIcons.space, tr("管理空间"), state.spaceName, enabled = !state.busy, legacyStyle = true) {
                    page = "manage"
                }
                SettingsAction(LibraryIcons.sync, tr("同步"), enabled = !state.busy, legacyStyle = true) {
                    close()
                    model.tab(MainTab.Sync)
                }
                SettingsAction(LibraryIcons.puzzle, tr("插件管理"), enabled = !state.busy, legacyStyle = true, onClick = plugins)
                SettingsAction(LibraryIcons.history, tr("本地版本"), enabled = !state.busy && !state.peerBusy && !state.syncing, legacyStyle = true) {
                    versions = true
                    model.refreshLocalVersions()
                }
                SettingsAction(Icons.Outlined.DeleteOutline, tr("回收站"), enabled = !state.busy && !state.peerBusy, showDivider = false, legacyStyle = true) {
                    trash = true
                }
                SettingsHeading(tr("偏好"))
                SettingsAction(LibraryIcons.moon, tr("外观"), tr(AppAppearance.selected.label), legacyStyle = true) { appearance = true }
                SettingsAction(LibraryIcons.languages, tr("语言"), AppLanguage.label(AppLanguage.selected()), showDivider = false, legacyStyle = true, onClick = language)
                SettingsHeading(tr("数据"))
                SettingsAction(Icons.Outlined.FileDownload, tr("导入文件"), enabled = !state.busy, legacyStyle = true, onClick = importFiles)
                SettingsAction(Icons.Outlined.IosShare, tr("导出当前目录"), enabled = !state.busy, showDivider = false, legacyStyle = true, onClick = export)
                Spacer(Modifier.height(24.dp))
            }
        }
    }
    if (switchSpace) {
        SpaceSelector(
            state, model, scan,
            externalOpen = switchSpace,
            onExternalOpenChange = { switchSpace = it },
        )
    }
    if (confirmDelete) {
        DeleteLocalSpaceConfirm(state, model) { confirmDelete = false }
    }
    if (appearance) LibrarySheet(tr("外观"), { appearance = false }) {
        Column {
            AppAppearance.entries.forEach { mode ->
                val icon = when (mode) {
                    AppAppearance.System -> Icons.Outlined.BrightnessAuto
                    AppAppearance.Light -> Icons.Outlined.LightMode
                    AppAppearance.Dark -> LibraryIcons.moon
                }
                SettingsChoice(tr(mode.label), mode == AppAppearance.selected, icon) {
                    AppAppearance.select(context, mode)
                    appearance = false
                }
            }
        }
    }
}

@Composable
private fun SettingsHeading(title: String, top: androidx.compose.ui.unit.Dp = 14.dp) {
    Text(title, Modifier.padding(top = top, bottom = 6.dp),
        fontSize = 16.sp, lineHeight = 22.sp, fontWeight = FontWeight.Bold,
        color = MaterialTheme.colorScheme.onSurface)
}

@Composable
internal fun SettingsAction(
    icon: ImageVector,
    title: String,
    detail: String? = null,
    enabled: Boolean = true,
    destructive: Boolean = false,
    showDivider: Boolean = true,
    legacyStyle: Boolean = false,
    onClick: () -> Unit,
) {
    val colors = MaterialTheme.colorScheme
    Row(
        Modifier.fillMaxWidth().clickable(enabled = enabled, onClick = onClick)
            .heightIn(min = 54.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(if (legacyStyle) 10.dp else 11.dp),
    ) {
        Icon(
            icon, null,
            Modifier.size(20.dp),
            if (destructive) colors.error else if (legacyStyle) colors.onSurfaceVariant else colors.primary,
        )
        Column(Modifier.weight(1f).padding(vertical = 8.dp)) {
            Text(title, fontSize = 15.sp,
                lineHeight = 20.sp, fontWeight = FontWeight.SemiBold,
                color = if (destructive) colors.error else if (enabled) colors.onSurface else colors.onSurfaceVariant,
                maxLines = 2, overflow = TextOverflow.Ellipsis)
            if (destructive && detail != null) Text(detail, fontSize = 12.sp, lineHeight = 16.sp,
                color = colors.onSurfaceVariant,
                maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        if (!destructive && detail != null) Text(detail,
            Modifier.widthIn(max = if (legacyStyle) 150.dp else 132.dp), maxLines = 1,
            overflow = TextOverflow.Ellipsis, fontSize = if (legacyStyle) 14.sp else 13.sp,
            color = colors.onSurfaceVariant)
        Icon(LibraryIcons.next, null, Modifier.size(17.dp), colors.onSurfaceVariant)
    }
    if (showDivider) HorizontalDivider(color = colors.outlineVariant)
}

@Composable
internal fun SettingsChoice(
    label: String,
    selected: Boolean,
    icon: ImageVector? = null,
    select: () -> Unit,
) {
    val colors = MaterialTheme.colorScheme
    Row(
        Modifier.fillMaxWidth().heightIn(min = 52.dp)
            .clickable(onClick = select)
            .padding(horizontal = 4.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        val tint = if (selected) colors.primary else colors.onSurfaceVariant
        if (icon != null) Icon(icon, null, Modifier.size(20.dp), tint)
        Text(label, Modifier.weight(1f), color = if (selected) colors.primary else colors.onSurface,
            fontSize = 15.sp, lineHeight = 21.sp,
            fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Medium)
        if (selected) Icon(Icons.Outlined.Check, tr("已选择"), Modifier.size(19.dp), colors.primary)
    }
    HorizontalDivider(color = colors.outlineVariant)
}
