@file:OptIn(androidx.compose.material3.ExperimentalMaterial3Api::class)

package space.eidos.android

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.material.icons.outlined.Refresh
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.RectangleShape
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale
import kotlinx.coroutines.CancellationException

internal data class FileVersion(val id: String, val message: String, val timestamp: Long, val change: String) {
    val dateTime get() = Instant.ofEpochMilli(timestamp).atZone(ZoneId.systemDefault())
    fun title() = if (message.isBlank() || message == "Save Eidos Android changes") {
        when (change) {
            "added" -> tr("创建文件")
            "deleted" -> tr("删除文件")
            else -> tr("更新文件")
        }
    } else message
}

internal data class FileVersions(val items: List<FileVersion> = emptyList(), val cursor: String? = null)

@Composable
internal fun FileHistory(file: SpaceFile, spaceName: String, repository: SpaceRepository, close: () -> Unit) {
    var versions by remember { mutableStateOf(FileVersions()) }
    var selected by remember { mutableStateOf<FileVersion?>(null) }
    var request by remember { mutableIntStateOf(0) }
    var refresh by remember { mutableStateOf(true) }
    var loading by remember { mutableStateOf(true) }
    var failed by remember { mutableStateOf(false) }
    val colors = MaterialTheme.colorScheme
    val locale = Locale.forLanguageTag(AppLanguage.localeTag())
    val clock = remember(locale) { DateTimeFormatter.ofPattern("HH:mm", locale) }
    val today = LocalDate.now()
    val monthDay = remember(locale) {
        DateTimeFormatter.ofPattern(android.text.format.DateFormat.getBestDateTimePattern(locale, "MMMd"), locale)
    }
    LaunchedEffect(request) {
        loading = true
        failed = false
        try {
            val previous = if (refresh) FileVersions() else versions
            val next = repository.fileVersions(file.path, previous.cursor)
            versions = FileVersions(previous.items + next.items, next.cursor)
        } catch (error: Exception) {
            if (error is CancellationException) throw error
            failed = true
        } finally {
            loading = false
        }
    }
    ModalBottomSheet(
        onDismissRequest = close,
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        containerColor = colors.surface,
        shape = RectangleShape,
        dragHandle = null,
    ) {
        Column(Modifier.fillMaxSize()) {
            Row(Modifier.fillMaxWidth().height(44.dp).padding(horizontal = 6.dp), verticalAlignment = Alignment.CenterVertically) {
                IconButton(onClick = close) {
                    Icon(Icons.AutoMirrored.Outlined.ArrowBack, tr("关闭历史版本"), Modifier.size(20.dp))
                }
                Text(spaceName, Modifier.weight(1f).padding(start = 2.dp), maxLines = 1,
                    overflow = TextOverflow.Ellipsis, fontSize = 14.sp, fontWeight = FontWeight.SemiBold)
                IconButton(onClick = { refresh = true; request++ }, enabled = !loading) {
                    Icon(Icons.Outlined.Refresh, tr("重新加载"), Modifier.size(20.dp))
                }
            }
            LazyColumn(Modifier.fillMaxSize().padding(horizontal = 18.dp)) {
                item {
                    Text(tr("版本历史"), Modifier.padding(top = 8.dp, bottom = 16.dp),
                        fontSize = 28.sp, lineHeight = 36.sp, fontWeight = FontWeight.Bold)
                    Text(file.name, color = colors.onSurfaceVariant, fontSize = 14.sp, lineHeight = 20.sp)
                    Spacer(Modifier.height(16.dp))
                }
                itemsIndexed(versions.items, key = { _, version -> version.id }) { index, version ->
                    val date = version.dateTime.toLocalDate()
                    if (date != versions.items.getOrNull(index - 1)?.dateTime?.toLocalDate()) {
                        val label = when {
                            date == today -> tr("今天")
                            date == today.minusDays(1) -> tr("昨天")
                            date.year == today.year -> monthDay.format(date)
                            else -> DateTimeFormatter.ofLocalizedDate(java.time.format.FormatStyle.MEDIUM).withLocale(locale).format(date)
                        }
                        Text(label, Modifier.padding(top = 14.dp, bottom = 15.dp), fontSize = 16.sp, lineHeight = 24.sp, fontWeight = FontWeight.Bold)
                    }
                    Row(Modifier.fillMaxWidth().heightIn(min = 54.dp).clickable { selected = version },
                        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(11.dp)) {
                        Icon(LibraryIcons.history, null, Modifier.size(18.dp), colors.onSurfaceVariant)
                        Text(clock.format(version.dateTime), fontSize = 14.sp, fontWeight = FontWeight.Medium, modifier = Modifier.widthIn(min = 41.dp))
                        Text(version.title(), Modifier.weight(1f), fontSize = 14.sp, fontWeight = FontWeight.SemiBold,
                            maxLines = 1, overflow = TextOverflow.Ellipsis)
                        if (index == 0) Text(tr("最新版本"), fontSize = 13.sp, color = colors.onSurfaceVariant)
                        Icon(LibraryIcons.next, null, Modifier.size(16.dp), colors.onSurfaceVariant)
                    }
                    HorizontalDivider(color = colors.outlineVariant)
                }
                item {
                    when {
                        loading -> LinearProgressIndicator(Modifier.fillMaxWidth())
                        failed -> {
                            Text(tr("未能读取本机版本"), color = colors.error)
                            TextButton(onClick = { request++ }) { Text(tr("重新加载")) }
                        }
                        versions.cursor != null -> TextButton(onClick = { refresh = false; request++ }) { Text(tr("加载更多")) }
                        versions.items.isEmpty() -> Text(tr("尚无本地版本"), color = colors.onSurfaceVariant)
                    }
                }
            }
        }
    }
    selected?.let { version ->
        LibrarySheet(version.title(), close = { selected = null }) {
            SelectionContainer {
                Column {
                    Text(version.dateTime.format(DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm:ss", locale)))
                    Text(version.id, Modifier.padding(vertical = 12.dp), fontSize = 12.sp, color = colors.onSurfaceVariant)
                    if (file.markdown && version.change != "deleted") {
                        var text by remember(version.id) { mutableStateOf<String?>(null) }
                        LaunchedEffect(version.id) {
                            text = try {
                                repository.versionText(file.path, version.id) ?: tr("此文件不支持文本预览")
                            } catch (error: Exception) {
                                if (error is CancellationException) throw error
                                tr("未能读取本机版本")
                            }
                        }
                        val body = text
                        if (body == null) LinearProgressIndicator()
                        else Text(body, fontSize = 15.sp, lineHeight = 25.sp)
                    }
                }
            }
        }
    }
}
