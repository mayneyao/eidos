@file:OptIn(androidx.compose.material3.ExperimentalMaterial3Api::class)

package space.eidos.android

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.ui.Alignment
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.sp
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp

@Composable
fun PublishScreen(state: AppState, model: EidosModel) {
    val page = checkNotNull(state.publish)
    val context = LocalContext.current
    var slug by
        rememberSaveable(page.file.path) { mutableStateOf(page.file.path.substringBeforeLast('.')) }
    var access by
        rememberSaveable(page.file.path, page.binding?.id) {
            mutableStateOf(page.binding?.access ?: "public")
        }
    // Secrets never enter saved instance state or the publication registry.
    var password by remember(page.file.path) { mutableStateOf("") }
    var confirmRemoval by remember { mutableStateOf(false) }
    var copied by remember { mutableStateOf(false) }
    val binding = page.binding
    var reviewing by remember(state.spaceId, page.file.path, page.subject, binding) { mutableStateOf(false) }
    val submit: (TextDocument?) -> Unit = { preview ->
        val mode = if (access == "password" && password.isEmpty() && binding?.access == "password")
            "unchanged" else access
        model.publishFile(binding?.slug ?: slug, mode, password, preview = preview)
        password = ""
        reviewing = false
    }
    val settingsScroll = rememberScrollState()
    if (reviewing) {
        MarkdownPublishPreview(state, model, access, { reviewing = false }, submit)
        return
    }
    BackHandler { if (!state.busy) model.closePublish() }
    Scaffold(
        topBar = {
            TopAppBar(
                title = { Text(if (binding == null) tr("发布") else tr("管理发布")) },
                navigationIcon = {
                    IconButton(onClick = model::closePublish, enabled = !state.busy) {
                        Icon(Icons.AutoMirrored.Outlined.ArrowBack, tr("返回文件"))
                    }
                },
            )
        }
    ) { padding ->
        Column(
            Modifier.padding(padding)
                .fillMaxSize()
                .verticalScroll(settingsScroll)
                .padding(horizontal = 24.dp)
        ) {
            Text(
                page.file.name,
                style = MaterialTheme.typography.titleLarge,
                modifier = Modifier.padding(top = 16.dp),
            )
            Text(
                tr("将当前文件和引用的本地附件发布到网页。修改本地文件后，需要再次发布才会更新网页。"),
                style = MaterialTheme.typography.bodyMedium,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.padding(top = 8.dp, bottom = 24.dp),
            )
            if (state.account == null) {
                Text(tr("登录 Eidos 账号后即可发布。"))
                Button(
                    onClick = {
                        model.signIn { context.startActivity(Intent(Intent.ACTION_VIEW, it)) }
                    },
                    enabled = !state.busy,
                    modifier = Modifier.fillMaxWidth().padding(top = 16.dp),
                ) {
                    Text(tr("登录 Eidos"))
                }
            } else {
                Text(
                    if (page.plan == "free") "Publish Free · ${state.account.name}"
                    else "${state.account.name} · Publish",
                    style = MaterialTheme.typography.labelMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                if (BuildConfig.DEBUG)
                    Text(tr("Staging · 开发环境"), style = MaterialTheme.typography.labelSmall)
                HorizontalDivider(Modifier.padding(vertical = 20.dp))
                if (binding != null) {
                    Text(
                        if (binding.active) tr("网页已发布") else tr("网页未发布"),
                        style = MaterialTheme.typography.titleMedium,
                    )
                    Text(
                        binding.url,
                        style = MaterialTheme.typography.bodyMedium,
                        modifier = Modifier.padding(top = 8.dp),
                    )
                    if (binding.active)
                        Row(Modifier.padding(top = 8.dp)) {
                            TextButton(
                                onClick = {
                                    (context.getSystemService(Context.CLIPBOARD_SERVICE)
                                            as ClipboardManager)
                                        .setPrimaryClip(ClipData.newPlainText(tr("发布链接"), binding.url))
                                    copied = true
                                }
                            ) {
                                Text(if (copied) tr("已复制") else tr("复制链接"))
                            }
                            TextButton(
                                onClick = {
                                    context.startActivity(
                                        Intent.createChooser(
                                            Intent(Intent.ACTION_SEND).apply {
                                                type = "text/plain"
                                                putExtra(Intent.EXTRA_TEXT, binding.url)
                                            },
                                            tr("分享发布链接"),
                                        )
                                    )
                                }
                            ) {
                                Text(tr("分享"))
                            }
                        }
                    HorizontalDivider(Modifier.padding(vertical = 16.dp))
                } else {
                    OutlinedTextField(
                        value = slug,
                        onValueChange = { slug = it },
                        label = { Text(tr("发布路径")) },
                        supportingText = { Text(page.host?.let { "https://$it/" } ?: tr("正在获取发布地址")) },
                        enabled = page.ready && !state.busy,
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth(),
                    )
                }
                Text(
                    tr("谁可以访问"),
                    style = MaterialTheme.typography.titleSmall,
                    modifier = Modifier.padding(top = 20.dp, bottom = 8.dp),
                )
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    listOf("public" to tr("所有人"), "password" to tr("持有密码"), "private" to tr("仅自己")).forEach {
                        (value, label) ->
                        FilterChip(
                            selected = access == value,
                            onClick = { access = value },
                            label = { Text(label) },
                            enabled =
                                page.ready &&
                                    !state.busy &&
                                    (value == "public" || page.privateAccess),
                        )
                    }
                }
                Text(
                    when (access) {
                        "private" -> tr("需要登录当前 Eidos 账号才能打开网页。")
                        "password" -> tr("访问者需要输入密码才能打开网页。")
                        else -> tr("任何拿到链接的人都可以访问。")
                    },
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                if (access == "password")
                    OutlinedTextField(
                        value = password,
                        onValueChange = { password = it },
                        label = {
                            Text(if (binding?.access == "password") tr("新密码（留空保留原密码）") else tr("访问密码"))
                        },
                        supportingText = { Text(tr("8–128 个字符")) },
                        visualTransformation = PasswordVisualTransformation(),
                        enabled = !state.busy,
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth().padding(top = 12.dp),
                    )
                if (page.plan == "free")
                    Text(
                        if (page.file.eidos) tr("发布 .eidos 文件需要 Publish Pro。")
                        else tr("密码访问和私有网页需要 Publish Pro。"),
                        style = MaterialTheme.typography.bodySmall,
                        modifier = Modifier.padding(top = 16.dp),
                    )
                // One stable progress area owns every phase; controls do not move when it appears.
                Column(Modifier.fillMaxWidth().heightIn(min = 88.dp).padding(top = 20.dp)) {
                    if (state.busy) {
                        val event = page.progress
                        val bytes = event?.optString("kind") == "bytes"
                        if (bytes)
                            LinearProgressIndicator(
                                progress = {
                                    (event!!.optDouble("percent") / 100).toFloat().coerceIn(0f, 1f)
                                },
                                modifier = Modifier.fillMaxWidth(),
                            )
                        else LinearProgressIndicator(Modifier.fillMaxWidth())
                        Text(
                            if (bytes)
                                "${event!!.optString("currentBytes")} / ${event.optString("totalBytes")} bytes"
                            else tr("正在准备或发布，请保持应用打开…"),
                            style = MaterialTheme.typography.bodySmall,
                            modifier = Modifier.padding(top = 8.dp),
                        )
                    } else if (page.complete)
                        Text(
                            if (binding?.active == true) tr("发布完成，链接已更新。") else tr("已取消发布，本地文件仍保留。"),
                            style = MaterialTheme.typography.bodyMedium,
                        )
                }
                page.error?.let {
                    Text(
                        it,
                        color = MaterialTheme.colorScheme.error,
                        modifier = Modifier.padding(bottom = 12.dp),
                    )
                }
                if (!page.ready && !state.busy)
                    OutlinedButton(
                        onClick = model::refreshPublish,
                        modifier = Modifier.fillMaxWidth(),
                    ) {
                        Text(tr("重新加载"))
                    }
                Button(
                    onClick = { if (page.file.markdown) reviewing = true else submit(null) },
                    enabled =
                        !state.busy &&
                            page.ready &&
                            (binding != null || slug.isNotBlank()) &&
                            !(page.file.eidos && page.plan == "free") &&
                            (access != "password" ||
                                password.length in 8..128 ||
                                (password.isEmpty() && binding?.access == "password")),
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    Text(if (page.file.markdown) tr("发布预览") else if (binding?.active == true) tr("更新网页") else tr("发布网页"))
                }
                if (binding?.active == true)
                    TextButton(
                        onClick = { confirmRemoval = true },
                        enabled = !state.busy,
                        modifier = Modifier.fillMaxWidth(),
                    ) {
                        Text(tr("取消发布"))
                    }
            }
            Spacer(Modifier.height(24.dp))
        }
    }
    if (confirmRemoval)
        AlertDialog(
            onDismissRequest = { confirmRemoval = false },
            title = { Text(tr("取消发布？")) },
            text = { Text(tr("链接将无法访问。本地文件不会被删除。")) },
            confirmButton = {
                TextButton(
                    onClick = {
                        confirmRemoval = false
                        model.publishFile(
                            checkNotNull(binding).slug,
                            "unchanged",
                            "",
                            remove = true,
                        )
                    }
                ) {
                    Text(tr("取消发布"))
                }
            },
            dismissButton = { TextButton(onClick = { confirmRemoval = false }) { Text(tr("保留网页")) } },
        )
}

@Composable
private fun MarkdownPublishPreview(
    state: AppState,
    model: EidosModel,
    access: String,
    back: () -> Unit,
    confirm: (TextDocument) -> Unit,
) {
    val file = checkNotNull(state.publish).file
    val colors = MaterialTheme.colorScheme
    var snapshot by remember(file.path) { mutableStateOf<TextDocument?>(null) }
    var failure by remember(file.path) { mutableStateOf<String?>(null) }
    LaunchedEffect(file.path) {
        try {
            snapshot = model.repository.publishSnapshot(file.path)
        } catch (error: Exception) {
            if (error is kotlinx.coroutines.CancellationException) throw error
            failure = error.localizedMessage ?: tr("无法读取文件")
        }
    }
    BackHandler(onBack = back)
    Scaffold(topBar = {
        Row(
            Modifier.fillMaxWidth().statusBarsPadding().height(44.dp).padding(horizontal = 6.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            IconButton(onClick = back) {
                Icon(Icons.AutoMirrored.Outlined.ArrowBack, tr("关闭预览"), Modifier.size(20.dp))
            }
            Text(state.spaceName, Modifier.weight(1f).padding(start = 2.dp), maxLines = 1,
                overflow = TextOverflow.Ellipsis, fontSize = 14.sp, fontWeight = FontWeight.SemiBold)
            IconButton(onClick = back) {
                Icon(Icons.Outlined.Settings, tr("发布设置"), Modifier.size(20.dp))
            }
        }
    }) { padding ->
        Column(Modifier.padding(padding).fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = 18.dp)) {
            Text(tr("发布预览"), Modifier.padding(top = 8.dp, bottom = 16.dp),
                fontSize = 28.sp, lineHeight = 36.sp, fontWeight = FontWeight.Bold)
            Text(when (access) {
                "private" -> tr("需要登录当前 Eidos 账号才能打开网页。")
                "password" -> tr("访问者需要输入密码才能打开网页。")
                else -> tr("公开链接可供任何人阅读，请先检查内容。")
            }, color = colors.onSurfaceVariant, fontSize = 14.sp, lineHeight = 20.sp)
            Spacer(Modifier.height(19.dp))
            failure?.let { Text(it, color = colors.error) }
            val document = snapshot
            if (document != null) {
                Surface(Modifier.fillMaxWidth(), shape = RoundedCornerShape(16.dp),
                    border = BorderStroke(1.dp, colors.outlineVariant), color = colors.surface) {
                    Column(Modifier.padding(start = 17.dp, end = 17.dp, top = 21.dp, bottom = 22.dp)) {
                        Text(file.name.substringBeforeLast('.'), fontSize = 20.sp,
                            lineHeight = 28.sp, fontWeight = FontWeight.Bold)
                        Spacer(Modifier.height(16.dp))
                        Text(document.text, fontSize = 15.sp, lineHeight = 27.7.sp)
                    }
                }
                Spacer(Modifier.height(30.dp))
                SheetButton(tr("确认发布"), !state.busy) { confirm(document) }
                Spacer(Modifier.height(24.dp))
            } else if (failure == null) LinearProgressIndicator(Modifier.fillMaxWidth())
        }
    }
}
