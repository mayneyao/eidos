@file:OptIn(androidx.compose.material3.ExperimentalMaterial3Api::class)

package space.eidos.android

import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.KeyboardArrowRight
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

internal fun trashEntryName(entry: TrashEntry): String = entry.path.substringAfterLast('/')

internal fun trashEntryTypeLabel(entry: TrashEntry): String {
    val name = trashEntryName(entry)
    return when {
        entry.directory -> tr("文件夹")
        name.endsWith(".eidos", true) -> tr("数据表")
        name.endsWith(".md", true) || name.endsWith(".markdown", true) -> "Markdown"
        else -> name.substringAfterLast('.', "").uppercase().ifEmpty { tr("文件") }
    }
}

internal fun trashEntryIcon(entry: TrashEntry): ImageVector {
    val name = trashEntryName(entry)
    val ext = name.substringAfterLast('.', "").lowercase()
    return when {
        entry.directory -> LibraryIcons.folder
        name.endsWith(".eidos", true) -> LibraryIcons.table
        ext in listOf("jpg", "jpeg", "webp", "png", "gif", "heic") -> LibraryIcons.image
        else -> LibraryIcons.note
    }
}

@Composable
internal fun UnsyncedBadge() {
    val colors = MaterialTheme.colorScheme
    Box(
        Modifier.background(colors.tertiaryContainer, RoundedCornerShape(999.dp))
            .padding(horizontal = 8.dp, vertical = 2.dp)
            .testTag("trash-unsynced-badge"),
    ) {
        Text(tr("未同步"), fontSize = 11.sp, lineHeight = 14.sp,
            fontWeight = FontWeight.Bold, color = colors.onTertiaryContainer, maxLines = 1)
    }
}

/**
 * On-device trash for the current Space. Entries come from `AppState.trashEntries`
 * (loaded via `loadTrash`); this screen never invents counts beyond that list,
 * record totals, or sync state — the unsynced badge only appears when the entry
 * reliably reports `unsynced == true`.
 */
@Composable
internal fun TrashScreen(
    state: AppState,
    model: EidosModel,
    close: () -> Unit,
    openVersions: () -> Unit = {},
    returnToLibrary: () -> Unit,
    openRestored: (SpaceFile) -> Unit = {},
) {
    val colors = MaterialTheme.colorScheme
    var selectedId by rememberSaveable(state.spaceId) { mutableStateOf<String?>(null) }
    var confirmPermanent by rememberSaveable(state.spaceId) { mutableStateOf(false) }
    var confirmEmpty by remember(state.spaceId) { mutableStateOf(false) }
    // Bumped on every entry click so a reopened sheet rebinds a fresh request
    // instead of restoring the previous request's saved binding.
    var emptyRequest by remember(state.spaceId) { mutableStateOf(0) }
    LaunchedEffect(state.spaceId) {
        selectedId = null
        confirmPermanent = false
        model.loadTrash()
    }
    val selected = state.trashEntries.firstOrNull { it.id == selectedId }
    LaunchedEffect(state.trashEntries) {
        if (selectedId != null && state.trashEntries.none { it.id == selectedId }) {
            selectedId = null
            confirmPermanent = false
        }
        if (confirmEmpty && state.trashEntries.isEmpty()) {
            confirmEmpty = false
        }
    }
    BackHandler {
        when {
            confirmEmpty -> confirmEmpty = false
            confirmPermanent -> confirmPermanent = false
            selected != null -> selectedId = null
            else -> close()
        }
    }
    val locale = java.util.Locale.forLanguageTag(AppLanguage.localeTag())
    val clock = remember(locale) {
        java.text.DateFormat.getDateTimeInstance(java.text.DateFormat.MEDIUM, java.text.DateFormat.SHORT, locale)
    }
    Column(Modifier.fillMaxSize().padding(horizontal = 18.dp).testTag("trash-screen")) {
        Row(
            Modifier.fillMaxWidth().padding(top = 10.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Text(
                tr("{0} · 此设备上删除的文件", state.spaceName),
                Modifier.weight(1f), fontSize = 14.sp, lineHeight = 20.sp,
                color = colors.onSurfaceVariant, maxLines = 2, overflow = TextOverflow.Ellipsis,
            )
            if (state.busy) CircularProgressIndicator(Modifier.size(18.dp), strokeWidth = 2.dp)
            IconButton(onClick = { model.loadTrash() }, enabled = !state.busy) {
                Icon(LibraryIcons.sync, tr("刷新回收站"), Modifier.size(19.dp))
            }
        }
        state.restoredFile?.let { file ->
            TrashRestoredBanner(
                file, busy = state.busy,
                open = { openRestored(file) },
                dismiss = { model.clearTrashNotice() },
            )
        }
        if (state.trashEntries.isEmpty()) {
            if (!state.busy) {
                Column(
                    Modifier.fillMaxWidth().verticalScroll(androidx.compose.foundation.rememberScrollState()).padding(top = 56.dp),
                    horizontalAlignment = Alignment.CenterHorizontally,
                ) {
                    Icon(
                        Icons.Outlined.DeleteOutline, null, Modifier.size(72.dp)
                            .background(colors.secondaryContainer, RoundedCornerShape(999.dp)).padding(20.dp),
                        tint = colors.primary,
                    )
                    Text(tr("回收站是空的"), Modifier.padding(top = 16.dp),
                        fontSize = 19.sp, lineHeight = 26.sp, fontWeight = FontWeight.Bold,
                        textAlign = androidx.compose.ui.text.style.TextAlign.Center)
                    Text(
                        tr("在这台手机上删除的文件会显示在这里。"),
                        Modifier.padding(top = 8.dp, bottom = 20.dp),
                        fontSize = 14.sp, lineHeight = 22.sp, color = colors.onSurfaceVariant,
                        textAlign = androidx.compose.ui.text.style.TextAlign.Center,
                    )
                    SheetButton(tr("返回资料"), true, onClick = returnToLibrary)
                    Spacer(Modifier.height(12.dp))
                    LibrarySecondaryButton(tr("查看本地版本"), !state.busy, openVersions)
                }
            }
        } else {
            Row(
                Modifier.fillMaxWidth().padding(top = 16.dp, bottom = 6.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Text(
                    tr("已删除 · {0} 项", state.trashEntries.size),
                    Modifier.weight(1f),
                    fontSize = 13.sp, fontWeight = FontWeight.Bold, color = colors.onSurfaceVariant,
                    maxLines = 1, overflow = TextOverflow.Ellipsis,
                )
                TextButton(
                    onClick = { emptyRequest++; confirmEmpty = true },
                    enabled = !state.busy,
                    modifier = Modifier.heightIn(min = 40.dp).testTag("trash-empty-entry"),
                    contentPadding = PaddingValues(horizontal = 8.dp, vertical = 4.dp),
                    colors = ButtonDefaults.textButtonColors(contentColor = colors.error),
                ) {
                    Text(tr("清空回收站"), fontSize = 13.sp, fontWeight = FontWeight.SemiBold)
                }
            }
            LazyColumn(Modifier.weight(1f).fillMaxWidth().testTag("trash-list")) {
                items(state.trashEntries, key = { it.id }) { entry ->
                    val name = trashEntryName(entry)
                    val parent = entry.path.substringBeforeLast('/', "")
                    val parentLabel = parent.ifEmpty { state.spaceName }.replace("/", " / ")
                    Row(
                        Modifier.fillMaxWidth().heightIn(min = 56.dp)
                            .background(
                                if (entry.id == selectedId) colors.secondaryContainer
                                else colors.surface,
                                RoundedCornerShape(12.dp),
                            )
                            .clickable(enabled = !state.busy) { selectedId = entry.id }
                            .padding(vertical = 8.dp)
                            .testTag("trash-entry-${entry.id}"),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(11.dp),
                    ) {
                        Icon(
                            trashEntryIcon(entry), null, Modifier.size(40.dp)
                                .background(colors.surfaceContainer, RoundedCornerShape(12.dp)).padding(10.dp),
                            tint = colors.primary,
                        )
                        Column(Modifier.weight(1f)) {
                            Row(
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(6.dp),
                            ) {
                                Text(name, Modifier.weight(1f, fill = false),
                                    fontSize = 15.sp, lineHeight = 20.sp, fontWeight = FontWeight.SemiBold,
                                    maxLines = 1, overflow = TextOverflow.Ellipsis)
                                if (entry.unsynced == true) UnsyncedBadge()
                            }
                            Text(
                                tr("{0} · {1} 删除", parentLabel, libraryTimeLabel(entry.deletedAt)),
                                fontSize = 12.sp, lineHeight = 16.sp, fontWeight = FontWeight.Medium,
                                color = colors.onSurfaceVariant, maxLines = 1, overflow = TextOverflow.Ellipsis,
                            )
                        }
                        Icon(Icons.AutoMirrored.Outlined.KeyboardArrowRight, null,
                            Modifier.size(18.dp), tint = colors.onSurfaceVariant)
                    }
                    HorizontalDivider(color = colors.outlineVariant)
                }
                item {
                    Column(Modifier.padding(top = 14.dp, bottom = 24.dp)) {
                        Text(
                            tr("点按文件可恢复到原位置。要找回之前的修改，请查看本地版本。"),
                            fontSize = 13.sp, lineHeight = 20.sp, color = colors.onSurfaceVariant,
                        )
                        TextButton(onClick = openVersions, enabled = !state.busy) {
                            Text(tr("查看本地版本"))
                        }
                    }
                }
            }
        }
    }
    if (state.trashConflict == null && !confirmPermanent && !confirmEmpty) selected?.let { entry ->
        TrashEntryDetailSheet(state, entry, clock.format(java.util.Date(entry.deletedAt)),
            close = { selectedId = null },
            restore = {
                model.restoreTrash(entry)
            },
            permanent = { confirmPermanent = true },
        )
    }
    if (state.trashConflict == null && confirmEmpty && state.trashEntries.isNotEmpty()) {
        TrashEmptyConfirmSheet(
            state = state,
            model = model,
            requestKey = emptyRequest,
            close = { confirmEmpty = false },
        )
    }
    if (state.trashConflict == null && !confirmEmpty && confirmPermanent && selected != null) {
        val entry = selected
        TrashPermanentConfirmSheet(entry, !state.busy,
            close = { confirmPermanent = false },
            confirm = {
                confirmPermanent = false
                selectedId = null
                model.deleteTrash(entry)
            })
    }
}

@Composable
private fun TrashDefRow(label: String, value: @Composable () -> Unit) {
    Row(
        Modifier.fillMaxWidth().padding(vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        Text(label, Modifier.width(64.dp), fontSize = 14.sp, lineHeight = 20.sp,
            fontWeight = FontWeight.SemiBold, color = MaterialTheme.colorScheme.onSurfaceVariant)
        Box(Modifier.weight(1f)) { value() }
    }
    HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
}

@Composable
internal fun TrashEntryDetailSheet(
    state: AppState,
    entry: TrashEntry,
    deletedAtLabel: String,
    close: () -> Unit,
    restore: () -> Unit,
    permanent: () -> Unit,
) {
    val colors = MaterialTheme.colorScheme
    val name = trashEntryName(entry)
    val parent = entry.path.substringBeforeLast('/', "")
    val origin = if (parent.isEmpty()) "${state.spaceName} / $name"
        else "${parent.replace("/", " / ")} / $name"
    LibrarySheet(name, close, busy = state.busy) {
        Text(tr("数据恢复至删除前的原位置。"), Modifier.padding(bottom = 6.dp),
            fontSize = 13.sp, lineHeight = 19.sp, color = colors.onSurfaceVariant)
        TrashDefRow(tr("原位置")) {
            Text(origin, fontSize = 14.sp, lineHeight = 20.sp, fontWeight = FontWeight.SemiBold,
                maxLines = 2, overflow = TextOverflow.Ellipsis)
        }
        TrashDefRow(tr("删除时间")) {
            Text(deletedAtLabel, fontSize = 14.sp, lineHeight = 20.sp, fontWeight = FontWeight.SemiBold,
                maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        if (entry.unsynced == true) {
            TrashDefRow(tr("状态")) { UnsyncedBadge() }
        }
        TrashDefRow(tr("内容")) {
            Text(trashEntryTypeLabel(entry), fontSize = 14.sp, lineHeight = 20.sp,
                fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        Text(
            tr("如果原位置已有同名文件，恢复时会保留两份，不覆盖现有文件。"),
            Modifier.padding(top = 12.dp, bottom = 16.dp),
            fontSize = 14.sp, lineHeight = 22.sp, color = colors.onSurfaceVariant,
        )
        SheetButton(tr("恢复至原位置"), !state.busy, onClick = restore)
        Spacer(Modifier.height(8.dp))
        TextButton(
            onClick = permanent, enabled = !state.busy,
            modifier = Modifier.fillMaxWidth().heightIn(min = 46.dp),
            colors = ButtonDefaults.textButtonColors(contentColor = colors.error),
        ) { Text(tr("永久删除…"), fontWeight = FontWeight.SemiBold) }
        TextButton(
            onClick = close, enabled = !state.busy,
            modifier = Modifier.fillMaxWidth().heightIn(min = 46.dp),
            colors = ButtonDefaults.textButtonColors(containerColor = colors.surfaceContainer),
            shape = RoundedCornerShape(14.dp),
        ) { Text(tr("取消")) }
    }
}

@Composable
internal fun TrashPermanentConfirmSheet(
    entry: TrashEntry,
    enabled: Boolean,
    close: () -> Unit,
    confirm: () -> Unit,
) {
    val colors = MaterialTheme.colorScheme
    val name = trashEntryName(entry)
    LibrarySheet(tr("永久删除「{0}」？", name), close, busy = !enabled) {
        Icon(
            Icons.Outlined.WarningAmber, null, Modifier.size(46.dp)
                .background(colors.errorContainer, RoundedCornerShape(999.dp)).padding(11.dp),
            tint = colors.error,
        )
        Text(
            tr("此文件会从本机回收站永久删除，无法恢复。"),
            Modifier.padding(top = 14.dp, bottom = 18.dp),
            fontSize = 14.sp, lineHeight = 24.sp, color = colors.onSurfaceVariant,
        )
        SheetButton(tr("永久删除"), enabled, destructive = true, onClick = confirm)
        Spacer(Modifier.height(12.dp))
        TextButton(
            onClick = close, enabled = enabled,
            modifier = Modifier.fillMaxWidth().heightIn(min = 46.dp),
            colors = ButtonDefaults.textButtonColors(containerColor = colors.surfaceContainer),
            shape = RoundedCornerShape(14.dp),
        ) { Text(tr("取消")) }
    }
}

/**
 * Bottom-sheet confirmation for emptying this Space's trash. The red action
 * first verifies identity through the system device-credential prompt, exactly
 * like deleting local Space data: with no screen lock set, a missing prompt,
 * a failed or cancelled prompt, or a stale result, nothing is deleted and
 * there is no fallback. The one-time authorization is bound to the Space and
 * the exact entry IDs captured when the sheet opened, held in [rememberSaveable]
 * state so a recomposition or configuration change can never rebind it to a
 * different request; the repository and model re-validate that binding under
 * lock at execution time.
 */
@Composable
internal fun TrashEmptyConfirmSheet(
    state: AppState,
    model: EidosModel,
    requestKey: Int = 0,
    close: () -> Unit,
) {
    val context = LocalContext.current
    val colors = MaterialTheme.colorScheme
    // Discard authorization on recreation. Never persist a potentially large set of IDs.
    val requestSpaceId = remember(requestKey) { state.spaceId }
    val requestIds = remember(requestKey) { state.trashEntries.map { it.id }.toSet() }
    val requestCount = requestIds.size
    var waiting by remember(requestKey) { mutableStateOf(false) }
    val keyguard = context.getSystemService(android.app.KeyguardManager::class.java)
    val unlock = rememberLauncherForActivityResult(
        ActivityResultContracts.StartActivityForResult(),
    ) { result ->
        val pending = waiting
        waiting = false
        if (pending && result.resultCode == android.app.Activity.RESULT_OK &&
            keyguard.isDeviceSecure && state.spaceId == requestSpaceId
        ) {
            close()
            model.emptyTrashAfterUnlock(requestSpaceId, requestIds)
        }
    }
    // The sheet stays composed while the system prompt is pending so its result
    // launcher remains registered; a cancelled prompt returns here untouched.
    LibrarySheet("", { if (!waiting) close() }, scrollable = true, showClose = false, busy = waiting) {
        Box(
            Modifier.size(46.dp).background(colors.errorContainer, RoundedCornerShape(23.dp)),
            contentAlignment = Alignment.Center,
        ) {
            Icon(Icons.Outlined.WarningAmber, null, Modifier.size(24.dp), tint = colors.error)
        }
        Spacer(Modifier.height(12.dp))
        Text(
            tr("清空「{0}」的回收站？", state.spaceName),
            Modifier.testTag("trash-empty-title"),
            fontSize = 19.sp, lineHeight = 26.sp, fontWeight = FontWeight.ExtraBold,
            color = colors.onSurface,
        )
        Spacer(Modifier.height(8.dp))
        Text(
            tr("回收站中的全部 {0} 项将被永久删除，包括未同步内容。此操作只删除本机上的副本，无法恢复。", requestCount),
            fontSize = 14.sp, lineHeight = 22.sp, color = colors.onSurfaceVariant,
        )
        Spacer(Modifier.height(18.dp))
        SheetButton(
            tr("验证身份并清空"),
            enabled = !state.busy && !waiting && requestIds.isNotEmpty() &&
                state.spaceId == requestSpaceId &&
                state.trashEntries.map { it.id }.toSet() == requestIds,
            destructive = true,
        ) {
            @Suppress("DEPRECATION")
            val intent = if (keyguard.isDeviceSecure) {
                keyguard.createConfirmDeviceCredentialIntent(
                    tr("清空回收站"),
                    tr("验证身份以清空「{0}」的回收站", state.spaceName),
                )
            } else {
                null
            }
            if (intent == null) {
                model.linkError(tr("请先在手机系统设置中设置锁屏密码，再清空回收站"))
            } else {
                waiting = true
                try {
                    unlock.launch(intent)
                } catch (_: android.content.ActivityNotFoundException) {
                    waiting = false
                    model.linkError(tr("操作失败，请重试"))
                }
            }
        }
        TextButton(
            onClick = { if (!waiting) close() },
            enabled = !waiting,
            modifier = Modifier.fillMaxWidth().testTag("trash-empty-cancel"),
        ) {
            Text(tr("取消"), color = colors.primary, fontWeight = FontWeight.SemiBold)
        }
        Spacer(Modifier.height(10.dp))
    }
}

/** Shown whenever restoring would collide with an existing file; never overwrites it. */
@Composable
internal fun TrashConflictSheet(
    state: AppState,
    model: EidosModel,
) {
    val entry = state.trashConflict ?: return
    val colors = MaterialTheme.colorScheme
    val name = trashEntryName(entry)
    val busy = state.busy
    LibrarySheet(tr("原位置已有同名文件"), { model.dismissTrashConflict() }, busy = busy) {
        Text(
            tr("为避免覆盖现有文件，恢复后将保留两份：“{0}”原样保留，恢复的副本使用新文件名。", name),
            Modifier.padding(top = 8.dp, bottom = 14.dp),
            fontSize = 14.sp, lineHeight = 24.sp, color = colors.onSurfaceVariant,
        )
        Row(
            Modifier.fillMaxWidth().padding(vertical = 8.dp),
            verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(11.dp),
        ) {
            Icon(trashEntryIcon(entry), null, Modifier.size(40.dp)
                .background(colors.surfaceContainer, RoundedCornerShape(12.dp)).padding(10.dp),
                tint = colors.primary)
            Column(Modifier.weight(1f)) {
                Text(name, fontSize = 15.sp, lineHeight = 20.sp, fontWeight = FontWeight.SemiBold,
                    maxLines = 1, overflow = TextOverflow.Ellipsis)
                Text(tr("现有文件 · 原样保留"), fontSize = 12.sp, lineHeight = 16.sp,
                    color = colors.onSurfaceVariant, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
        }
        HorizontalDivider(color = colors.outlineVariant)
        Row(
            Modifier.fillMaxWidth().padding(vertical = 8.dp),
            verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(11.dp),
        ) {
            Icon(Icons.Outlined.Restore, null, Modifier.size(40.dp)
                .background(colors.surfaceContainer, RoundedCornerShape(12.dp)).padding(10.dp),
                tint = colors.primary)
            Column(Modifier.weight(1f)) {
                Text(state.trashRestoreName ?: tr("恢复的副本"), fontSize = 15.sp, lineHeight = 20.sp, fontWeight = FontWeight.SemiBold,
                    maxLines = 1, overflow = TextOverflow.Ellipsis)
                Text(tr("恢复的副本 · 使用新文件名"), fontSize = 12.sp, lineHeight = 16.sp,
                    color = colors.onSurfaceVariant, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
        }
        HorizontalDivider(color = colors.outlineVariant)
        Spacer(Modifier.height(16.dp))
        SheetButton(tr("保留两份并恢复"), !busy, onClick = { model.restoreTrash(entry, keepBoth = true) })
        Spacer(Modifier.height(12.dp))
        TextButton(
            onClick = { model.dismissTrashConflict() }, enabled = !busy,
            modifier = Modifier.fillMaxWidth().heightIn(min = 46.dp),
            colors = ButtonDefaults.textButtonColors(containerColor = colors.surfaceContainer),
            shape = RoundedCornerShape(14.dp),
        ) { Text(tr("返回")) }
    }
}

/** Undo bar shown after a whole file is moved to trash; auto-dismisses after a timeout. */
@Composable
internal fun TrashUndoBar(
    entry: TrashEntry,
    busy: Boolean,
    undo: () -> Unit,
    openTrash: () -> Unit,
    dismiss: () -> Unit,
) {
    val colors = MaterialTheme.colorScheme
    Row(
        Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp)
            .background(colors.inverseSurface, RoundedCornerShape(14.dp))
            .padding(horizontal = 14.dp, vertical = 10.dp)
            .testTag("trash-undo-bar"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Icon(Icons.Outlined.DeleteOutline, null, Modifier.size(20.dp), tint = colors.inverseOnSurface)
        Text(
            tr("已移入回收站"),
            Modifier.weight(1f), fontSize = 14.sp, lineHeight = 20.sp,
            fontWeight = FontWeight.SemiBold, color = colors.inverseOnSurface,
            maxLines = 1, overflow = TextOverflow.Ellipsis,
        )
        TextButton(onClick = undo, enabled = !busy) {
            Text(tr("撤销"), fontWeight = FontWeight.Bold, color = colors.inversePrimary)
        }
        TextButton(onClick = openTrash, enabled = !busy) {
            Text(tr("回收站"), fontWeight = FontWeight.Bold, color = colors.inversePrimary)
        }
        IconButton(onClick = dismiss, enabled = !busy, modifier = Modifier.size(36.dp)) {
            Icon(Icons.Outlined.Close, tr("关闭"), Modifier.size(17.dp), tint = colors.inverseOnSurface)
        }
    }
}

@Composable
internal fun TrashRestoredBanner(
    file: SpaceFile,
    busy: Boolean,
    open: () -> Unit,
    dismiss: () -> Unit,
) {
    val colors = MaterialTheme.colorScheme
    Row(
        Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp)
            .background(colors.surfaceContainer, RoundedCornerShape(14.dp))
            .padding(horizontal = 14.dp, vertical = 10.dp)
            .testTag("trash-restored-banner"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Icon(Icons.Outlined.Restore, null, Modifier.size(22.dp), tint = colors.primary)
        Column(Modifier.weight(1f)) {
            Text(tr("已恢复至原位置"), fontSize = 14.sp, lineHeight = 20.sp,
                fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Text(
                file.name,
                fontSize = 12.sp, lineHeight = 16.sp, color = colors.onSurfaceVariant,
                maxLines = 2, overflow = TextOverflow.Ellipsis,
            )
        }
        TextButton(onClick = open, enabled = !busy) {
            Text(tr("打开"), fontWeight = FontWeight.Bold)
        }
        IconButton(onClick = dismiss, enabled = !busy, modifier = Modifier.size(36.dp)) {
            Icon(Icons.Outlined.Close, tr("关闭"), Modifier.size(17.dp))
        }
    }
}
