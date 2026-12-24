@file:OptIn(androidx.compose.material3.ExperimentalMaterial3Api::class)

package space.eidos.android

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.material.icons.outlined.DeleteOutline
import androidx.compose.material.icons.outlined.Folder
import androidx.compose.material.icons.outlined.TableChart
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.setValue
import androidx.compose.runtime.produceState
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.sp
import androidx.compose.ui.graphics.vector.ImageVector
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp

@Composable
internal fun ShareDestinationSheet(state: AppState, model: EidosModel) {
    val share = state.pendingShares.firstOrNull() ?: return
    val singleFile = share.files.singleOrNull()?.takeIf { share.text.isNullOrBlank() && share.form == null }
    var choosing by rememberSaveable(share.inboxId) { mutableStateOf(false) }
    if (singleFile != null && !choosing && state.shareDatabase == null) {
        SharedFileReview(singleFile, state, model, onChoose = { choosing = true })
        return
    }
    state.shareDatabase?.let { database ->
        ModalBottomSheet(
            onDismissRequest = model::closeShareTable,
            sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        ) {
            Column(Modifier.fillMaxWidth().padding(24.dp)) {
                Text(tr("选择目标表"), style = MaterialTheme.typography.titleLarge)
                Text(database.path, style = MaterialTheme.typography.bodySmall)
                LazyColumn(Modifier.heightIn(max = 360.dp)) {
                    items(database.tables, key = { it.id }) { table ->
                        ListItem(
                            headlineContent = { Text(table.name) },
                            leadingContent = { Icon(Icons.Outlined.TableChart, null) },
                            modifier =
                                Modifier.clickable(enabled = !state.busy) {
                                    model.openShareTable(database.path, table.id)
                                },
                        )
                    }
                    if (database.tables.isEmpty()) item { Text(tr("此文件没有数据表")) }
                }
                TextButton(onClick = model::closeShareTable, enabled = !state.busy) {
                    Text(tr("返回选择位置"))
                }
            }
        }
        return
    }
    ModalBottomSheet(
        onDismissRequest = { if (!state.busy) {
            if (singleFile != null) choosing = false else model.cancelShare()
        } },
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
    ) {
        Column(Modifier.fillMaxWidth().padding(horizontal = 24.dp)) {
            if (singleFile != null) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    IconButton(enabled = !state.busy, onClick = { choosing = false }) {
                        Icon(Icons.AutoMirrored.Outlined.ArrowBack, tr("返回"))
                    }
                    Text(tr("保存位置"), fontSize = 17.sp, fontWeight = FontWeight.Bold)
                }
            } else Text(tr("保存分享内容"), style = MaterialTheme.typography.titleLarge)
            Text(
                if (share.files.isEmpty()) tr("保存为 Markdown，或选择 Eidos 表格新增记录")
                else tr("{0} 个文件 · 可存入文件夹或表格附件字段", share.files.size),
                style = MaterialTheme.typography.bodySmall,
                modifier = Modifier.padding(top = 8.dp),
            )
            share.text?.let {
                Text(
                    it,
                    maxLines = 3,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.padding(vertical = 12.dp),
                )
            }
            share.form?.let { form ->
                TextButton(
                    enabled = !state.busy,
                    onClick = { model.openShareTable(form.path, form.table) },
                ) {
                    Text(tr("继续填写分享记录"))
                }
            }
            Text(
                state.spaceName,
                style = MaterialTheme.typography.labelMedium,
                modifier = Modifier.padding(top = 16.dp),
            )
            Row(Modifier.fillMaxWidth()) {
                if (state.shareFolder.isNotEmpty())
                    IconButton(
                        onClick = {
                            model.browseShareFolder(state.shareFolder.substringBeforeLast('/', ""))
                        },
                        enabled = !state.busy,
                    ) {
                        Icon(Icons.AutoMirrored.Outlined.ArrowBack, tr("选择上级文件夹"))
                    }
                Text(
                    state.shareFolder.ifEmpty { tr("Space 根目录") },
                    modifier = Modifier.weight(1f).padding(vertical = 14.dp),
                    style = MaterialTheme.typography.titleSmall,
                )
            }
            HorizontalDivider()
            LazyColumn(Modifier.fillMaxWidth().heightIn(max = 280.dp).testTag("share-folders")) {
                run {
                    val tables =
                        (listOfNotNull(state.lastShareTable) +
                                state.favorites.filter { it.tableId != null })
                            .distinctBy { it.key }
                    items(tables, key = { "table:${it.key}" }) { table ->
                        ListItem(
                            headlineContent = { Text(table.name) },
                            supportingContent = {
                                Text(
                                    if (table == state.lastShareTable) tr("上次保存的表格 · {0}", table.path)
                                    else table.path
                                )
                            },
                            leadingContent = { Icon(Icons.Outlined.TableChart, null) },
                            modifier =
                                Modifier.clickable(enabled = !state.busy) {
                                    model.openShareTable(table.path, table.tableId)
                                },
                        )
                    }
                }
                items(state.shareFolders, key = { it.path }) { folder ->
                    ListItem(
                        headlineContent = { Text(folder.name) },
                        leadingContent = {
                            Icon(
                                if (folder.directory) Icons.Outlined.Folder
                                else Icons.Outlined.TableChart,
                                null,
                            )
                        },
                        modifier =
                            Modifier.clickable(enabled = !state.busy) {
                                if (folder.directory) model.browseShareFolder(folder.path)
                                else model.openShareTable(folder.path)
                            },
                    )
                }
                if (state.shareFolders.isEmpty())
                    item {
                        Text(
                            tr("没有子文件夹"),
                            style = MaterialTheme.typography.bodySmall,
                            modifier = Modifier.padding(vertical = 16.dp),
                        )
                    }
            }
            LoadingIndicator(state.busy)
            Button(
                onClick = model::saveShare,
                enabled = !state.busy,
                modifier = Modifier.fillMaxWidth().padding(vertical = 16.dp),
            ) {
                Text(tr("保存到此文件夹"))
            }
        }
    }
}


@Composable
private fun SharedFileReview(uri: android.net.Uri, state: AppState, model: EidosModel, onChoose: () -> Unit) {
    val context = LocalContext.current
    val name = uri.lastPathSegment ?: tr("分享文件")
    val mime = uri.getQueryParameter("inboxMime").orEmpty()
    val size by produceState("", uri) {
        value = withContext(Dispatchers.IO) {
            val bytes = try {
                context.contentResolver.openFileDescriptor(uri, "r")?.use { it.statSize }
            } catch (_: java.io.IOException) { null }
            bytes?.takeIf { it >= 0 }?.let { android.text.format.Formatter.formatShortFileSize(context, it) }.orEmpty()
        }
    }
    val busy = state.busy || state.peerBusy
    var details by rememberSaveable(uri) { mutableStateOf(false) }
    LibrarySheet(
        title = if (details) tr("分享文件") else tr("导入到此空间"),
        close = { model.showShareInbox(false) },
        back = if (details) ({ details = false }) else null,
        busy = busy,
    ) {
        if (details) {
            Text(name, fontSize = 15.sp, fontWeight = FontWeight.SemiBold)
            Text(listOf(mime, size).filter { it.isNotBlank() }.joinToString(" · "),
                Modifier.padding(vertical = 12.dp), color = MaterialTheme.colorScheme.onSurfaceVariant)
            SheetAction(tr("移除待办"), Icons.Outlined.DeleteOutline, !busy, destructive = true, onClick = model::cancelShare)
        } else {
            ImportRow(if (mime.startsWith("image/")) LibraryIcons.image else LibraryIcons.note, name, size, !busy) { details = true }
            ImportRow(LibraryIcons.folder, tr("保存位置"), state.shareFolder.ifEmpty { state.spaceName }, !busy, onChoose)
            Spacer(Modifier.height(14.dp))
            SheetButton(tr("保存到资料库"), !busy, onClick = model::saveShare)
        }
    }
}

@Composable
private fun ImportRow(icon: ImageVector, title: String, value: String, enabled: Boolean, click: () -> Unit) {
    val colors = MaterialTheme.colorScheme
    Row(Modifier.fillMaxWidth().heightIn(min = 50.dp).clickable(enabled = enabled, onClick = click),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        Icon(icon, null, Modifier.size(19.dp), tint = colors.primary)
        Text(title, Modifier.weight(1f), fontSize = 14.sp, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
        Text(value, Modifier.widthIn(max = 128.dp), fontSize = 13.sp, color = colors.onSurfaceVariant, maxLines = 1, overflow = TextOverflow.Ellipsis)
        Icon(LibraryIcons.next, null, Modifier.size(16.dp), tint = colors.onSurfaceVariant)
    }
    HorizontalDivider(color = colors.outlineVariant)
}
