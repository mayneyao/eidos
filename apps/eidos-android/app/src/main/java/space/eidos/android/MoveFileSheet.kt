@file:OptIn(androidx.compose.material3.ExperimentalMaterial3Api::class)

package space.eidos.android

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.CancellationException

@Composable
internal fun MoveFileSheet(file: SpaceFile, model: EidosModel, busy: Boolean, close: () -> Unit) {
    val owner = remember { model.repository }
    val keyboard = androidx.compose.ui.platform.LocalSoftwareKeyboardController.current
    LaunchedEffect(Unit) { keyboard?.hide() }
    val source = file.path.substringBeforeLast('/', "")
    val sort = remember { model.state.value.fileSort }
    // Null browses top-level destinations. The empty path explicitly selects the root.
    var destination by remember(file.path) { mutableStateOf<String?>(null) }
    val folder = destination.orEmpty()
    var loadedFolder by remember { mutableStateOf<String?>(null) }
    var directories by remember { mutableStateOf(emptyList<SpaceFile>()) }
    var error by remember { mutableStateOf<String?>(null) }
    var attempt by remember { mutableIntStateOf(0) }
    LaunchedEffect(folder, attempt) {
        error = null
        try {
            val entries = owner.files(folder).filter { it.directory }.sortedWith(sort.comparator())
            directories = entries
            loadedFolder = folder
        } catch (cancelled: CancellationException) { throw cancelled }
        catch (failure: Exception) { error = failure.localizedMessage ?: tr("目录不存在") }
    }
    val ready = loadedFolder == folder && error == null
    val browsing = destination == null
    val canMove = !browsing && folder != source
    LibrarySheet(
        title = if (browsing) tr("移动到…").removeSuffix("…") else tr("移动 {0}", file.name),
        close = close,
        busy = busy,
        back = if (browsing) null else ({
            destination = folder.substringBeforeLast('/', "").ifEmpty { null }
        }),
        scrollable = false,
        closeLabel = tr("取消"),
        headerAction = {
            if (browsing && source.isNotEmpty()) {
                TextButton(enabled = !busy, onClick = { destination = "" }) { Text(tr("Space 根目录")) }
            }
        },
    ) {
        val colors = MaterialTheme.colorScheme
        Column(Modifier.fillMaxWidth().testTag("move-file-sheet")) {
            if (!browsing) {
                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                    TextButton(enabled = !busy && folder.isNotEmpty(), onClick = { destination = null }) {
                        Text(tr("Space 根目录"))
                    }
                    if (folder.isNotEmpty()) Text(
                        "/ $folder", Modifier.weight(1f), maxLines = 2,
                        overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.bodyMedium,
                    )
                }
                HorizontalDivider(color = colors.outlineVariant)
            }
            LoadingIndicator(!ready && error == null)
            if (ready && directories.isEmpty() && !canMove) {
                Text(tr("没有子文件夹"), Modifier.padding(vertical = 16.dp), color = colors.onSurfaceVariant)
            }
            LazyColumn(Modifier.weight(1f, fill = false).fillMaxWidth()) {
                if (ready) items(directories, key = { it.path }) { directory ->
                    val allowed = !file.directory || (directory.path != file.path && !directory.path.startsWith(file.path + "/"))
                    SheetAction(directory.name, LibraryIcons.folder, allowed && !busy) {
                        destination = directory.path
                    }
                }
            }
            error?.let { message ->
                Text(message, Modifier.padding(horizontal = 16.dp), color = colors.error)
                TextButton(onClick = { attempt++ }) { Text(tr("重试")) }
            }
            if (canMove) {
                if (!file.directory && file.eidos) {
                    Text(
                        tr("单独移动文件可能使相对链接和附件失效。移动整个文件夹可保留内部相对关系。"),
                        Modifier.padding(top = 12.dp), style = MaterialTheme.typography.bodySmall,
                        color = colors.onSurfaceVariant,
                    )
                }
                Spacer(Modifier.height(14.dp))
                SheetButton(tr("移动到此处"), ready && !busy) {
                    model.move(file, folder, owner, close)
                }
            }
        }
    }
}
