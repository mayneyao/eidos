@file:OptIn(androidx.compose.material3.ExperimentalMaterial3Api::class)

package space.eidos.android

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.material.icons.automirrored.outlined.KeyboardArrowRight
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

@Composable
internal fun LibrarySheet(
    title: String,
    close: () -> Unit,
    modifier: Modifier = Modifier,
    back: (() -> Unit)? = null,
    busy: Boolean = false,
    scrollable: Boolean = true,
    headerAction: (@Composable () -> Unit)? = null,
    showClose: Boolean = true,
    closeLabel: String = tr("关闭"),
    content: @Composable ColumnScope.() -> Unit,
) {
    val colors = MaterialTheme.colorScheme
    ModalBottomSheet(
        modifier = modifier,
        onDismissRequest = { if (!busy) close() },
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        containerColor = colors.surface,
        shape = RoundedCornerShape(topStart = 25.dp, topEnd = 25.dp),
        scrimColor = mobileSheetScrim(),
        dragHandle = null,
    ) {
        BackHandler(enabled = back != null || busy) { if (!busy) back?.invoke() }
        Box(Modifier.fillMaxWidth().height(18.dp), contentAlignment = Alignment.Center) {
            Box(Modifier.size(34.dp, 4.dp).background(colors.onSurfaceVariant.copy(alpha = .3f), RoundedCornerShape(4.dp)))
        }
        if (title.isNotEmpty() || showClose || back != null || headerAction != null) Row(Modifier.fillMaxWidth().padding(start = if (back == null) 21.dp else 5.dp, end = 9.dp)
            .heightIn(min = 50.dp), verticalAlignment = Alignment.CenterVertically) {
            if (back != null) IconButton(onClick = back, enabled = !busy) {
                Icon(Icons.AutoMirrored.Outlined.ArrowBack, tr("返回"), Modifier.size(19.dp))
            }
            if (title.isNotEmpty()) Text(title, Modifier.weight(1f), fontSize = 17.sp, fontWeight = FontWeight.Bold,
                maxLines = 2, overflow = TextOverflow.Ellipsis)
            else if (showClose) Spacer(Modifier.weight(1f))
            headerAction?.invoke()
            if (showClose) IconButton(onClick = close, enabled = !busy) {
                Icon(Icons.Outlined.Close, closeLabel, Modifier.size(19.dp), tint = colors.onSurfaceVariant)
            }
        }
        Column(Modifier.fillMaxWidth().weight(1f, fill = false)
            .then(if (scrollable) Modifier.verticalScroll(rememberScrollState()) else Modifier)
            .padding(start = 21.dp, end = 21.dp, bottom = 8.dp), content = content)
    }
}

@Composable
internal fun SheetAction(
    text: String,
    icon: ImageVector,
    enabled: Boolean = true,
    destructive: Boolean = false,
    selected: Boolean? = null,
    supportingText: String? = null,
    onClick: () -> Unit,
) {
    val colors = MaterialTheme.colorScheme
    val tint = when {
        !enabled -> colors.onSurfaceVariant.copy(alpha = .5f)
        destructive -> colors.error
        else -> colors.primary
    }
    Row(Modifier.fillMaxWidth().heightIn(min = 50.dp).clickable(enabled = enabled, onClick = onClick),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        Icon(icon, null, Modifier.size(19.dp), tint)
        Column(Modifier.weight(1f).padding(vertical = if (supportingText == null) 0.dp else 9.dp)) {
            Text(text, fontSize = 14.sp, lineHeight = 20.sp, fontWeight = FontWeight.SemiBold,
                color = if (destructive || !enabled) tint else colors.onSurface, maxLines = 2, overflow = TextOverflow.Ellipsis)
            if (supportingText != null) Text(supportingText, fontSize = 12.sp, lineHeight = 16.sp,
                color = if (selected == true || !enabled) tint else colors.onSurfaceVariant)
        }
        if (selected == true) Icon(Icons.Outlined.Check, tr("已选择"), Modifier.size(18.dp), tint)
        if (selected == null && !destructive) Icon(Icons.AutoMirrored.Outlined.KeyboardArrowRight,
            null, Modifier.size(17.dp), colors.onSurfaceVariant)
    }
    HorizontalDivider(color = colors.outlineVariant)
}

@Composable
internal fun SheetButton(label: String, enabled: Boolean, destructive: Boolean = false, onClick: () -> Unit) {
    val colors = MaterialTheme.colorScheme
    Button(onClick = onClick, enabled = enabled, shape = RoundedCornerShape(14.dp),
        colors = ButtonDefaults.buttonColors(containerColor = if (destructive) colors.error else colors.primary,
            contentColor = if (destructive) colors.onError else colors.onPrimary),
        modifier = Modifier.fillMaxWidth().heightIn(min = 46.dp)) {
        Text(label, fontWeight = FontWeight.SemiBold)
    }
}

@Composable
internal fun SheetNameInput(
    name: String, update: (String) -> Unit, placeholder: String, description: String,
    label: String, busy: Boolean, allowUntitled: Boolean = false, error: String? = null, submit: () -> Unit,
) {
    val colors = MaterialTheme.colorScheme
    val enabled = !busy && error == null && (allowUntitled || name.isNotBlank())
    Spacer(Modifier.height(4.dp))
    BasicTextField(name, update, singleLine = true, enabled = !busy,
        modifier = Modifier.fillMaxWidth().heightIn(min = 46.dp)
            .background(colors.surfaceContainer, RoundedCornerShape(14.dp)),
        textStyle = MaterialTheme.typography.bodyMedium.copy(fontSize = 14.sp, color = colors.onSurface),
        cursorBrush = SolidColor(colors.primary),
        keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done),
        keyboardActions = KeyboardActions(onDone = { if (enabled) submit() }),
        decorationBox = { input ->
            Box(Modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 10.dp),
                contentAlignment = Alignment.CenterStart) {
                if (name.isEmpty()) Text(placeholder, style = MaterialTheme.typography.bodyMedium, color = colors.onSurfaceVariant)
                input()
            }
        })
    Text(error ?: description, Modifier.padding(vertical = 15.dp),
        color = if (error != null) colors.error else colors.onSurfaceVariant,
        fontSize = 14.sp, lineHeight = 24.sp)
    SheetButton(label, enabled, onClick = submit)
}

/**
 * Whole-file deletion confirmation shared by the library list, favorites, search
 * results and the open-file menu (all go through `FileRow`). The file is moved to
 * the on-device trash — never deleted outright — and the copy distinguishes a
 * whole file from a single record inside it.
 */
@Composable
internal fun TrashFileConfirmSheet(
    file: SpaceFile,
    enabled: Boolean,
    close: () -> Unit,
    confirm: () -> Unit,
) {
    val colors = MaterialTheme.colorScheme
    val origin = file.path.substringBeforeLast('/', "").ifEmpty { tr("当前空间") }.replace("/", " / ")
    LibrarySheet(
        if (file.directory) tr("将整个文件夹移入回收站？") else tr("将整个文件移入回收站？"),
        close,
        busy = !enabled,
    ) {
        Row(
            Modifier.fillMaxWidth().padding(top = 6.dp, bottom = 4.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(11.dp),
        ) {
            Icon(
                Icons.Outlined.DeleteOutline, null, Modifier.size(40.dp)
                    .background(colors.secondaryContainer, RoundedCornerShape(12.dp)).padding(10.dp),
                tint = colors.primary,
            )
            Column(Modifier.weight(1f)) {
                Text(file.name, fontSize = 15.sp, lineHeight = 20.sp, fontWeight = FontWeight.SemiBold,
                    maxLines = 1, overflow = TextOverflow.Ellipsis)
                Text(tr("原位置：{0}", origin), fontSize = 12.sp, lineHeight = 16.sp,
                    color = colors.onSurfaceVariant, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
        }
        if (file.directory) {
            Text(
                tr("「{0}」及其内容会一起移入本机回收站，可以恢复到原位置。", file.name),
                Modifier.padding(top = 10.dp, bottom = 18.dp),
                color = colors.onSurfaceVariant, fontSize = 14.sp, lineHeight = 24.sp,
            )
        } else if (file.eidos) {
            Text(
                tr("「{0}」中的记录和未同步的修改会一起移入本机回收站。", file.name),
                Modifier.padding(top = 10.dp, bottom = 14.dp),
                color = colors.onSurfaceVariant, fontSize = 14.sp, lineHeight = 24.sp,
            )
            Text(
                tr("只想删除一条记录？请取消，打开「{0}」后选择那条记录。", file.name),
                Modifier.padding(bottom = 18.dp),
                color = colors.onSurfaceVariant, fontSize = 14.sp, lineHeight = 24.sp,
            )
        } else {
            Text(
                tr("「{0}」会移入本机回收站，可以恢复到原位置。", file.name),
                Modifier.padding(top = 10.dp, bottom = 18.dp),
                color = colors.onSurfaceVariant, fontSize = 14.sp, lineHeight = 24.sp,
            )
        }
        SheetButton(tr("移入回收站"), enabled, destructive = false, onClick = confirm)
        Spacer(Modifier.height(12.dp))
        TextButton(
            onClick = close,
            enabled = enabled,
            modifier = Modifier.fillMaxWidth().heightIn(min = 46.dp),
            colors = ButtonDefaults.textButtonColors(containerColor = colors.surfaceContainer),
            shape = RoundedCornerShape(14.dp),
        ) { Text(tr("取消")) }
    }
}

@Composable
internal fun LibraryCreateSheet(
    state: AppState, model: EidosModel, importFiles: () -> Unit,
    importFolder: () -> Unit, close: () -> Unit,
) {
    var page by rememberSaveable { mutableStateOf("") }
    var name by rememberSaveable { mutableStateOf("") }
    val destination = state.folder.ifEmpty { state.spaceName }
    val title = when (page) {
        "markdown" -> tr("新建笔记")
        "eidos" -> tr("新建 .eidos 文件")
        "folder" -> tr("新建文件夹")
        "import" -> tr("导入或接收分享")
        else -> tr("新建到「{0}」", destination.substringAfterLast('/'))
    }
    val busy = state.busy || state.peerBusy
    LibrarySheet(title, close, busy = busy, back = if (page.isEmpty()) null else ({ page = ""; name = "" })) {
        when (page) {
            "" -> {
                SheetAction(tr("新建笔记"), LibraryIcons.note, !busy) { page = "markdown" }
                SheetAction(tr("新建 .eidos 文件"), LibraryIcons.table, !busy) { page = "eidos" }
                SheetAction(tr("新建文件夹"), Icons.Outlined.CreateNewFolder, !busy) { page = "folder" }
                SheetAction(tr("导入或接收分享"), Icons.Outlined.FileDownload, !busy) { page = "import" }
            }
            "import" -> {
                SheetAction(tr("导入文件"), Icons.Outlined.FileDownload, !busy) { close(); importFiles() }
                SheetAction(tr("导入文件夹"), Icons.Outlined.FolderOpen, !busy) { close(); importFolder() }
                if (state.pendingShares.isNotEmpty()) {
                    SheetAction(tr("待处理分享（{0}）", state.pendingShares.size), Icons.Outlined.Inbox, !busy) {
                        close()
                        model.showShareInbox(true)
                    }
                }
            }
            else -> SheetNameInput(name, { name = it }, if (page == "folder") tr("文件夹名称") else tr("文件名称"),
                tr("保存到 {0}", destination), tr("创建"), busy, allowUntitled = true) {
                model.create(name.trim(), page, close)
            }
        }
        if (page.isEmpty()) Spacer(Modifier.height(4.dp))
    }
}
