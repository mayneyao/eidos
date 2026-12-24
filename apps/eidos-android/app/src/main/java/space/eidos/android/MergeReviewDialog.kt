package space.eidos.android

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.ui.Alignment
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.flow.first
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties

@Composable
fun MergeReviewDialog(state: AppState, model: EidosModel) {
    val review = state.mergeReview ?: return
    var choice by remember(review.token) { mutableStateOf<Pair<MergeFile, String>?>(null) }
    var abort by remember { mutableStateOf(false) }
    val file = review.files.firstOrNull { !it.resolved }
    val textFile = file?.path?.substringAfterLast('.')?.lowercase() in setOf("md", "markdown", "txt")
    val preview = state.mergeComparison?.takeIf { it.path == file?.path }
    var selected by remember(review.token, file?.path) { mutableStateOf<String?>(null) }
    val enabled = !state.busy && !state.peerBusy
    LaunchedEffect(model, review.token, file?.path, preview == null) {
        if (file != null && textFile && preview == null) {
            val ready = model.state.first { !it.busy && !it.peerBusy }
            if (ready.error == null && ready.mergeReview?.token == review.token) model.compareMerge(file.path)
        }
    }
    Dialog(
        onDismissRequest = { if (enabled) abort = true },
        properties = DialogProperties(
            dismissOnClickOutside = false,
            usePlatformDefaultWidth = false,
            decorFitsSystemWindows = false,
        ),
    ) {
        val colors = MaterialTheme.colorScheme
        Surface(Modifier.fillMaxSize(), color = colors.background) {
            Column(Modifier.safeDrawingPadding()) {
                Row(
                    Modifier.fillMaxWidth().padding(start = 6.dp, end = 18.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    IconButton(onClick = { abort = true }, enabled = enabled) {
                        Icon(Icons.AutoMirrored.Outlined.ArrowBack, tr("中止合并"), Modifier.size(20.dp))
                    }
                    Text(state.spaceName, Modifier.weight(1f).padding(start = 5.dp),
                        fontSize = 14.sp, fontWeight = FontWeight.SemiBold,
                        maxLines = 1, overflow = TextOverflow.Ellipsis)
                    if (review.files.size > 1 && file != null)
                        Text(tr("{0} 个文件需要选择版本", review.unresolved), fontSize = 12.sp)
                }
                key(file?.path) {
                    Column(Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(horizontal = 18.dp)) {
                        Text(if (file == null) tr("合并版本") else tr("处理冲突"),
                            Modifier.padding(top = 4.dp), fontSize = 28.sp, lineHeight = 36.sp,
                            fontWeight = FontWeight.Bold)
                        Text(
                            when {
                                file == null -> tr("所有文件已处理，可以保存合并")
                                file.path.endsWith(".eidos", true) -> tr("选择整个数据文件会采用该版本的所有表和记录。")
                                textFile && file.hasOurs && file.hasTheirs -> tr("同一份笔记在两端都被修改了。请选择要保留的内容。")
                                else -> tr("选择整个文件版本")
                            },
                            Modifier.padding(top = 16.dp, bottom = 27.dp),
                            fontSize = 14.sp, lineHeight = 24.sp, color = colors.onSurfaceVariant,
                        )
                        if (file == null) {
                            review.files.forEach {
                                Text(it.path, Modifier.padding(bottom = 16.dp), fontWeight = FontWeight.SemiBold)
                            }
                            SheetButton(tr("保存合并"), enabled && review.unresolved == 0) { model.finishMerge(false) }
                        } else {
                            Text(file.path, Modifier.padding(bottom = 20.dp),
                                fontSize = 16.sp, lineHeight = 24.sp, fontWeight = FontWeight.Bold)
                            if (textFile && preview == null && enabled)
                                TextButton(onClick = { model.compareMerge(file.path) }) { Text(tr("查看两个版本")) }
                            MergeOption(if (file.hasOurs) tr("本机") else tr("采用本机删除"),
                                preview?.ours, selected == "ours", enabled) { selected = "ours" }
                            MergeOption(if (file.hasTheirs) tr("远端") else tr("采用远端删除"),
                                preview?.theirs, selected == "theirs", enabled) { selected = "theirs" }
                            if (preview?.canKeepBoth == true)
                                MergeOption(tr("保留两份"), tr("远端版本将另存为同目录下的副本。"),
                                    selected == "both", enabled) { selected = "both" }
                            Spacer(Modifier.height(14.dp))
                            SheetButton(tr("确认选择"), enabled && selected != null) {
                                selected?.let { choice = file to it }
                            }
                        }
                        LoadingIndicator(state.busy, Modifier.padding(top = 8.dp))
                        Spacer(Modifier.height(20.dp))
                    }
                }
            }
        }
        choice?.let { (file, side) ->
            AlertDialog(
                onDismissRequest = { choice = null },
                title = { Text(if (side == "both") tr("保留两份") else tr("选择整个文件版本")) },
                text = {
                    Text(
                        if (side == "both") tr("将保留本机文件并单独保存远端副本。中止合并后，副本仍会保留。")
                        else tr("{0}\n将采用{1}的整个文件状态，另一端对此文件的改动不会进入合并结果。历史版本仍保留。", file.path, if (side == "ours") tr("本机") else tr("远端"))
                    )
                },
                confirmButton = {
                    TextButton(
                        onClick = {
                            choice = null
                            model.chooseMerge(file.path, side)
                        }
                    ) {
                        Text(tr("确认选择"))
                    }
                },
                dismissButton = { TextButton(onClick = { choice = null }) { Text(tr("返回")) } },
            )
        }
        if (abort)
            AlertDialog(
                onDismissRequest = { abort = false },
                title = { Text(tr("中止这次合并？")) },
                text = { Text(tr("恢复开始合并前的本机版本，放弃本次合并选择。远端版本仍保留。")) },
                confirmButton = {
                    TextButton(
                        onClick = {
                            abort = false
                            model.finishMerge(true)
                        }
                    ) {
                        Text(tr("确认中止"))
                    }
                },
                dismissButton = { TextButton(onClick = { abort = false }) { Text(tr("继续处理")) } },
            )
    }
}

@Composable
private fun MergeOption(title: String, detail: String?, selected: Boolean, enabled: Boolean, choose: () -> Unit) {
    val colors = MaterialTheme.colorScheme
    Surface(
        Modifier.fillMaxWidth().padding(bottom = 9.dp),
        shape = RoundedCornerShape(17.dp),
        color = if (selected) colors.secondaryContainer else colors.surfaceContainer,
    ) {
        Column(
            Modifier.selectable(selected, enabled, Role.RadioButton, onClick = choose)
                .heightIn(min = 80.dp).padding(14.dp),
            verticalArrangement = Arrangement.Center,
        ) {
            Text(title, fontWeight = FontWeight.Bold, fontSize = 14.sp, lineHeight = 20.sp,
                color = if (selected) colors.primary else colors.onSurface)
            if (detail != null)
                Text(detail, Modifier.padding(top = 5.dp).heightIn(max = 180.dp).verticalScroll(rememberScrollState()),
                    color = colors.onSurfaceVariant, fontSize = 13.sp, lineHeight = 19.sp)
        }
    }
}
