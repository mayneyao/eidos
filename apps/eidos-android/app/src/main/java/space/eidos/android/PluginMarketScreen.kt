@file:OptIn(androidx.compose.material3.ExperimentalMaterial3Api::class)

package space.eidos.android

import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.luminance
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.graphics.asComposePath
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.progressBarRangeInfo
import androidx.compose.ui.semantics.ProgressBarRangeInfo
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject

@Composable
internal fun NativePluginManager(model: EidosModel, spaceName: String, close: () -> Unit) {
    var opened by remember { mutableStateOf<String?>(null) }
    var readme by remember { mutableStateOf<Triple<String, String, MarketPlugin?>?>(null) }
    var installRequest by remember { mutableStateOf<MarketPlugin?>(null) }
    Box(Modifier.fillMaxSize()) {
        if (opened != null)
            MobilePluginScreen(
                model,
                pluginId = opened,
                onOpenFile = close,
                close = { opened = null },
            )
        else
            PluginMarketScreen(
                model.pluginMarket,
                model.repository.spaceId,
                spaceName,
                close,
                openPlugin = { opened = it },
                openReadme = { id, name, entry -> readme = Triple(id, name, entry) },
                installRequest = installRequest,
                installHandled = { installRequest = null },
                uninstall = { id ->
                    MobilePluginService(
                            model.getApplication(),
                            model.repository,
                            model.pluginMarket,
                            {},
                            { error("No picker") },
                        )
                        .handle("uninstall", JSONObject().put("id", id))
                },
            )
        readme?.let { (id, name, entry) ->
            MobilePluginScreen(
                model,
                pluginId = id,
                readme = true,
                title = name,
                headerActions = {
                    val installed = model.pluginMarket.installed(model.repository.spaceId).firstOrNull { it.id == id }
                    val upToDate = installed?.manifest?.optString("version") == entry?.version && installed != null
                    TextButton(enabled = entry != null && !upToDate, onClick = {
                        readme = null
                        installRequest = entry
                    }) { Text(if (entry == null || upToDate) tr("已安装") else if (installed != null) tr("更新") else tr("安装")) }
                },
                close = { readme = null },
            )
        }
    }
}

private fun pluginCategory(category: String) =
    when (category) {
        "knowledge-and-writing" -> "知识记录"
        "data-visualization" -> "数据视图"
        "automation" -> "自动化"
        else -> "其他"
    }

@Composable
private fun PluginGlyph(icon: JSONObject?, id: String, large: Boolean = false) {
    val paths =
        remember(icon?.toString()) {
            val values = icon?.optJSONArray("paths")
            (0 until minOf(values?.length() ?: 0, 32)).mapNotNull { index ->
                runCatching {
                        androidx.core.graphics.PathParser.createPathFromPathData(
                                values!!.getString(index)
                            )
                            ?.asComposePath()
                    }
                    .getOrNull()
            }
        }
    val colors = MaterialTheme.colorScheme
    val ink = when (id) {
        "eidos.chart", "eidos.gpx-viewer" -> Color(0xFF148F78)
        "eidos.journals", "eidos.markdown-title-sync" -> Color(0xFFD5682F)
        "eidos.smart-actions" -> Color(0xFF9260D7)
        else -> colors.primary
    }
    val glyphSize = if (large) 32.dp else 23.dp
    Box(Modifier.size(if (large) 60.dp else 44.dp)
        .background(ink.copy(alpha = .11f), RoundedCornerShape(if (large) 18.dp else 13.dp)),
        contentAlignment = Alignment.Center) {
        val fallback = when (id) {
            "eidos.canvas" -> LibraryIcons.space
            "eidos.markdown-title-sync" -> LibraryIcons.note
            "eidos.journals" -> Icons.Outlined.CalendarMonth
            else -> LibraryIcons.puzzle
        }
        if (paths.isEmpty()) Icon(fallback, null, Modifier.size(glyphSize), tint = ink)
        else
            Canvas(Modifier.size(glyphSize)) {
                scale(
                    size.width / 24f,
                    size.height / 24f,
                    pivot = androidx.compose.ui.geometry.Offset.Zero,
                ) {
                    paths.forEach { drawPath(it, ink, style = Stroke(width = 1.7f)) }
                }
            }
    }
}

private data class PermissionLine(
    val icon: androidx.compose.ui.graphics.vector.ImageVector,
    val title: String,
    val explanation: String,
)

private fun permissionLines(manifest: JSONObject): List<PermissionLine> = buildList {
    val writes = listOf("actions", "views", "hooks").any { key ->
        val items = manifest.optJSONArray(key)
        items != null && (0 until items.length()).any {
            items.optJSONObject(it)?.optString("access") == "write"
        }
    }
    add(if (writes) PermissionLine(LibraryIcons.note, tr("读写所选资料"), tr("可读取和修改所选文件或数据表。"))
        else PermissionLine(LibraryIcons.note, tr("读取所选资料"), tr("可读取所选文件或数据表。")))
    val files = manifest.optJSONObject("workspace")?.opt("files")
    if (files == true || files is JSONObject) {
        add(if (files == true || (files as? JSONObject)?.optBoolean("write") == true)
            PermissionLine(LibraryIcons.folder, tr("读写空间文件"), tr("可读取和修改当前 Space 的普通文件。"))
        else PermissionLine(LibraryIcons.folder, tr("读取空间文件"), tr("可读取当前 Space 的普通文件。")))
    }
    if ((manifest.optJSONArray("hooks")?.length() ?: 0) > 0)
        add(PermissionLine(Icons.Outlined.Refresh, tr("自动处理"), tr("会在本地保存或重命名后自动处理当前文档。")))
    if (manifest.has("connections"))
        add(PermissionLine(Icons.Outlined.Link, tr("外部连接"), tr("可通过已配置的连接发送资料；密钥由本机保管。")))
    val browser = manifest.optJSONObject("browser")
    val origins = browser?.optJSONArray("networkOrigins")
    val network = if (origins == null || origins.length() == 0) tr("不允许联网")
        else (0 until origins.length()).joinToString("\n") { tr("允许联网：{0}", origins.getString(it)) }
    add(PermissionLine(Icons.Outlined.Language, tr("网络访问"), network))
    if (browser?.optBoolean("workers") == true)
        add(PermissionLine(Icons.Outlined.Memory, tr("本地计算"), tr("允许本地 Worker")))
}

@Composable
private fun PluginTabs(discover: Boolean, count: Int, select: (Boolean) -> Unit) {
    val colors = MaterialTheme.colorScheme
    Row(Modifier.padding(horizontal = 18.dp, vertical = 4.dp)
        .background(colors.surfaceContainer, RoundedCornerShape(13.dp)).padding(3.dp).selectableGroup()) {
        for (market in listOf(true, false)) {
            val active = discover == market
            Row(
                Modifier.weight(1f).clip(RoundedCornerShape(10.dp))
                    .background(if (active) colors.surface else Color.Transparent)
                    .selectable(active, role = Role.Tab) { select(market) }
                    .heightIn(min = 40.dp).padding(horizontal = 6.dp),
                horizontalArrangement = Arrangement.spacedBy(5.dp, Alignment.CenterHorizontally),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                val ink = if (active) colors.primary else colors.onSurfaceVariant
                Text(if (market) tr("发现") else tr("已安装"), fontSize = 14.sp, fontWeight = FontWeight.SemiBold, color = ink)
                if (!market && count > 0) Text(count.toString(), fontSize = 12.sp, color = ink)
            }
        }
    }
}

@Composable
private fun PluginSwitch(plugin: InstalledPlugin, busy: Boolean, change: (Boolean) -> Unit) {
    val enabled = !busy && plugin.manifest.optString("kind") != "theme"
    Box(
        Modifier.size(48.dp).semantics { contentDescription = tr("启用 ") + plugin.manifest.getString("name") }
            .toggleable(plugin.enabled, enabled, role = Role.Switch, onValueChange = change),
        contentAlignment = Alignment.CenterEnd,
    ) {
        val colors = MaterialTheme.colorScheme
        val track = if (plugin.enabled) colors.primary else androidx.compose.ui.graphics.lerp(colors.outlineVariant, colors.onSurfaceVariant, .24f)
        Box(Modifier.size(40.dp, 24.dp)
            .background(if (enabled) track else track.copy(alpha = .5f), androidx.compose.foundation.shape.CircleShape)
            .padding(3.dp),
            contentAlignment = if (plugin.enabled) Alignment.CenterEnd else Alignment.CenterStart) {
            Box(Modifier.size(18.dp).background(colors.onPrimary, androidx.compose.foundation.shape.CircleShape))
        }
    }
}

@Composable
private fun MarketHeading(label: String, count: Int) {
    Row(Modifier.fillMaxWidth().padding(vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
        Text(label, Modifier.weight(1f), fontSize = 16.sp, fontWeight = FontWeight.Bold)
        Text(tr("{0} 个插件", count), fontSize = 12.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
}

@Composable
private fun PluginProgressButton(
    label: String,
    enabled: Boolean,
    progress: PluginInstallProgress?,
    modifier: Modifier = Modifier,
    filled: Boolean = false,
    onClick: () -> Unit,
) {
    val colors = MaterialTheme.colorScheme
    val active = progress != null
    val fraction = (progress as? PluginInstallProgress.Download)?.fraction
    val status = when (progress) {
        is PluginInstallProgress.Download -> if (fraction != null) tr("正在下载 {0}%", (fraction * 100).toInt()) else tr("正在下载")
        PluginInstallProgress.Downloading -> tr("正在下载")
        PluginInstallProgress.Verifying -> tr("正在校验")
        PluginInstallProgress.Installing -> tr("正在安装")
        null -> label
    }
    val progressModifier = Modifier.size(if (filled) 18.dp else 16.dp)
        .semantics {
            if (fraction != null) progressBarRangeInfo = ProgressBarRangeInfo(fraction, 0f..1f)
            contentDescription = status
        }
    val content: @Composable RowScope.() -> Unit = {
        if (active) {
            if (fraction != null) {
                CircularProgressIndicator(
                    progress = { fraction },
                    modifier = progressModifier,
                    color = if (filled) colors.onPrimary else colors.primary,
                    trackColor = if (filled) colors.onPrimary.copy(alpha = .25f) else colors.primary.copy(alpha = .18f),
                    strokeWidth = 2.dp,
                )
            } else {
                CircularProgressIndicator(
                    modifier = progressModifier,
                    color = if (filled) colors.onPrimary else colors.primary,
                    trackColor = if (filled) colors.onPrimary.copy(alpha = .25f) else colors.primary.copy(alpha = .18f),
                    strokeWidth = 2.dp,
                )
            }
            if (filled) Spacer(Modifier.width(7.dp))
        }
        if (filled || !active) {
            Text(status, fontWeight = FontWeight.SemiBold, fontSize = if (filled) 14.sp else 13.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
    }
    if (filled) {
        Button(
            onClick = onClick,
            enabled = enabled && !active,
            shape = RoundedCornerShape(14.dp),
            colors = ButtonDefaults.buttonColors(containerColor = colors.primary, contentColor = colors.onPrimary,
                disabledContainerColor = if (active) colors.primary else colors.surfaceVariant,
                disabledContentColor = if (active) colors.onPrimary else colors.onSurfaceVariant),
            modifier = modifier.fillMaxWidth().heightIn(min = 46.dp),
        ) { content() }
    } else {
        TextButton(
            onClick = onClick,
            enabled = enabled && !active,
            modifier = modifier.heightIn(min = 34.dp),
            colors = ButtonDefaults.textButtonColors(containerColor = colors.secondaryContainer,
                disabledContainerColor = colors.secondaryContainer),
            contentPadding = PaddingValues(horizontal = 13.dp, vertical = 6.dp),
        ) { content() }
    }
}

@Composable
private fun PluginNotice(text: String, warning: Boolean = true) {
    val colors = MaterialTheme.colorScheme
    val dark = colors.surface.luminance() < .5f
    val ink = if (!warning) colors.primary else if (dark) Color(0xFFFFCB83) else Color(0xFF9C570D)
    val background = if (!warning) colors.secondaryContainer else if (dark) Color(0xFF422E19) else Color(0xFFFFF5E7)
    Row(Modifier.fillMaxWidth().background(background, RoundedCornerShape(13.dp)).padding(13.dp),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        Icon(if (warning) Icons.Outlined.Info else Icons.Outlined.CheckCircle, null, Modifier.size(17.dp), tint = ink)
        Text(text, color = ink, fontSize = 13.sp, lineHeight = 20.sp)
    }
}

@Composable
private fun PluginMetadata(icon: androidx.compose.ui.graphics.vector.ImageVector, label: String, value: String) {
    val colors = MaterialTheme.colorScheme
    Row(Modifier.fillMaxWidth().heightIn(min = 48.dp), verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        Icon(icon, null, Modifier.size(18.dp), tint = colors.onSurfaceVariant)
        Text(label, Modifier.weight(1f), fontSize = 14.sp, fontWeight = FontWeight.SemiBold)
        Text(value, Modifier.widthIn(max = 180.dp), fontSize = 12.sp, color = colors.onSurfaceVariant)
    }
    HorizontalDivider(color = colors.outlineVariant)
}

@Composable
private fun CanvasExample() {
    val colors = MaterialTheme.colorScheme
    Box(Modifier.fillMaxWidth().height(142.dp).clip(RoundedCornerShape(15.dp))
        .background(colors.surfaceContainer.copy(alpha = .65f))) {
        Canvas(Modifier.matchParentSize()) {
            val grid = 11.dp.toPx()
            for (i in 0..(size.width / grid).toInt()) for (j in 0..(size.height / grid).toInt())
                drawCircle(colors.onSurfaceVariant.copy(alpha = .15f), .9.dp.toPx(),
                    androidx.compose.ui.geometry.Offset(i * grid, j * grid))
            for (fraction in listOf(.27f, .73f)) {
                val path = androidx.compose.ui.graphics.Path().apply {
                    moveTo(size.width * .23f, center.y)
                    cubicTo(center.x, center.y, center.x, size.height * fraction, size.width * .76f, size.height * fraction)
                }
                drawPath(path, colors.primary.copy(alpha = .65f), style = Stroke(1.4.dp.toPx()))
            }
        }
        @Composable fun CardLabel(text: String, ink: Color) {
            Surface(shape = RoundedCornerShape(9.dp), color = colors.surface,
                border = androidx.compose.foundation.BorderStroke(1.dp, ink.copy(alpha = .25f))) {
                Text(text, Modifier.background(ink.copy(alpha = .08f)).padding(horizontal = 12.dp, vertical = 10.dp),
                    fontSize = 12.sp, lineHeight = 16.sp, fontWeight = FontWeight.SemiBold, color = ink)
            }
        }
        Row(Modifier.matchParentSize().padding(horizontal = 22.dp), verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween) {
            CardLabel(tr("城市漫游"), colors.primary)
            Column(verticalArrangement = Arrangement.spacedBy(24.dp), horizontalAlignment = Alignment.End) {
                CardLabel(tr("独立书店"), colors.onSurface)
                CardLabel(tr("周末路线"), if (colors.surface.luminance() > .5f) Color(0xFFA36309) else Color(0xFFFFCA77))
            }
        }
    }
    Text(tr("如何使用"), Modifier.padding(top = 12.dp), fontSize = 16.sp, fontWeight = FontWeight.Bold)
    Text(tr("打开 .canvas 文件，在画布上整理想法、移动卡片和连接相关笔记。"), fontSize = 14.sp, lineHeight = 22.sp)
}

@Composable
private fun PluginIdentity(name: String, id: String, version: String, icon: JSONObject?, category: String? = null) {
    Row(Modifier.fillMaxWidth().padding(vertical = 12.dp),
        horizontalArrangement = Arrangement.spacedBy(14.dp), verticalAlignment = Alignment.CenterVertically) {
        PluginGlyph(icon, id, large = true)
        Column(Modifier.weight(1f)) {
            Text(name, fontSize = 21.sp, lineHeight = 27.sp, fontWeight = FontWeight.Bold)
            Text("${category ?: id} · v$version", fontSize = 12.sp, lineHeight = 18.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
    }
}

@Composable
private fun PluginPermissionsList(manifest: JSONObject) {
    val colors = MaterialTheme.colorScheme
    Text(tr("需要的权限"), Modifier.padding(top = 12.dp), fontWeight = FontWeight.Bold, fontSize = 16.sp)
    Column {
        permissionLines(manifest).forEach { line ->
            Row(Modifier.fillMaxWidth().heightIn(min = 58.dp).padding(vertical = 9.dp),
                horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
                Icon(line.icon, null, Modifier.size(18.dp), tint = colors.onSurfaceVariant)
                if (line.explanation == tr("不允许联网")) {
                    Text(line.title, Modifier.weight(1f), fontSize = 14.sp, fontWeight = FontWeight.SemiBold)
                    Text(line.explanation, color = colors.onSurfaceVariant, fontSize = 12.sp)
                } else Column {
                    Text(line.title, fontSize = 14.sp, lineHeight = 21.sp, fontWeight = FontWeight.SemiBold)
                    Text(line.explanation, color = colors.onSurfaceVariant, fontSize = 12.sp, lineHeight = 18.sp)
                }
            }
            HorizontalDivider(color = colors.outlineVariant)
        }
    }
}

@Composable
private fun PluginPage(
    title: String,
    space: String,
    busy: Boolean,
    back: () -> Unit,
    showLoading: Boolean = busy,
    footer: @Composable ColumnScope.() -> Unit,
    content: @Composable ColumnScope.() -> Unit,
) {
    BackHandler { if (!busy) back() }
    Column(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.surface).safeDrawingPadding()) {
        Row(Modifier.fillMaxWidth().padding(end = 18.dp), verticalAlignment = Alignment.CenterVertically) {
            IconButton(onClick = back, enabled = !busy) {
                Icon(Icons.AutoMirrored.Outlined.ArrowBack, tr("返回"), Modifier.size(20.dp))
            }
            Text(title, Modifier.weight(1f), fontSize = 16.sp, fontWeight = FontWeight.SemiBold)
            Text(space, Modifier.widthIn(max = 128.dp), color = MaterialTheme.colorScheme.onSurfaceVariant,
                fontSize = 12.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        Column(Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(horizontal = 18.dp, vertical = 10.dp),
            verticalArrangement = Arrangement.spacedBy(6.dp), content = content)
        if (showLoading) LinearProgressIndicator(Modifier.fillMaxWidth().testTag("plugin-shared-progress"))
        else HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
        Column(Modifier.fillMaxWidth().padding(horizontal = 18.dp, vertical = 12.dp), content = footer)
    }
}

@Composable
fun PluginMarketScreen(
    store: PluginMarketStore,
    spaceId: String,
    spaceName: String,
    close: () -> Unit,
    openPlugin: (String) -> Unit = {},
    openReadme: (String, String, MarketPlugin?) -> Unit = { _, _, _ -> },
    uninstall: (suspend (String) -> Unit)? = null,
    installRequest: MarketPlugin? = null,
    installHandled: () -> Unit = {},
    choosePackage: (((android.net.Uri?) -> Unit) -> Unit)? = null,
) {
    val scope = rememberCoroutineScope()
    var catalog by remember { mutableStateOf<List<MarketPlugin>>(emptyList()) }
    var installed by remember(spaceId) { mutableStateOf(store.installed(spaceId)) }
    var preview by remember { mutableStateOf<MarketPlugin?>(null) }
    var success by remember { mutableStateOf<String?>(null) }
    var disabling by remember { mutableStateOf<InstalledPlugin?>(null) }
    var busy by remember { mutableStateOf(false) }
    var loadingCatalog by remember { mutableStateOf(false) }
    var marketError by remember { mutableStateOf<String?>(null) }
    var catalogSource by remember { mutableStateOf(MarketCatalogSource.NETWORK) }
    var message by remember { mutableStateOf<String?>(null) }
    var review by remember { mutableStateOf<Pair<PreparedPlugin, String>?>(null) }
    var importSpace by remember { mutableStateOf(spaceId) }
    var removing by remember { mutableStateOf<InstalledPlugin?>(null) }
    var enabling by remember { mutableStateOf<InstalledPlugin?>(null) }
    var detailsId by remember(spaceId) { mutableStateOf<String?>(null) }
    var discover by rememberSaveable { mutableStateOf(false) }
    var query by rememberSaveable { mutableStateOf("") }
    var category by rememberSaveable { mutableStateOf("全部") }
    var more by remember { mutableStateOf(false) }
    var catalogLoaded by remember { mutableStateOf(false) }
    val installedScroll = rememberLazyListState()
    val marketScroll = rememberLazyListState()
    var installProgress by remember { mutableStateOf<Pair<String, PluginInstallProgress>?>(null) }
    val installBusy = installProgress?.first
    fun action(progressPluginId: String? = null, block: suspend (onProgress: (PluginInstallProgress) -> Unit) -> Unit) {
        if (busy) return
        scope.launch {
            busy = true
            message = null
            success = null
            if (progressPluginId != null) installProgress = progressPluginId to PluginInstallProgress.Downloading
            try {
                block { progress -> if (progressPluginId != null) installProgress = progressPluginId to progress }
                installed = store.installed(spaceId)
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (error: Exception) {
                message = error.message ?: tr("插件操作失败，请重试")
            } finally {
                if (progressPluginId != null) installProgress = null
                busy = false
            }
        }
    }
    var importProblem by remember { mutableStateOf<String?>(null) }
    val onPackage: (android.net.Uri?) -> Unit = { uri ->
        val target = importSpace
        if (uri != null) action { _ ->
            review = null
            try {
                review = store.prepare(uri) to target
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (error: Exception) {
                importProblem = (error as? PluginPackageValidation.Rejected)?.message
                    ?: tr("文件无法读取或插件包无效。")
            }
        }
    }
    val picker = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument(), onPackage)
    fun importPackage() {
        more = false
        importProblem = null
        importSpace = spaceId
        if (choosePackage == null) picker.launch(arrayOf("*/*")) else choosePackage(onPackage)
    }
    fun refreshMarket() {
        if (loadingCatalog) return
        loadingCatalog = true
        scope.launch {
            marketError = null
            try {
                // A failed refresh still resolves to the cached or bundled catalog; the
                // source decides which concise status accompanies the list on screen.
                val result = store.marketCatalog()
                catalog = result.plugins
                catalogSource = result.source
                marketError =
                    when (result.source) {
                        MarketCatalogSource.UNAVAILABLE ->
                            result.failure?.message ?: tr("市场暂时不可用；仍可管理或导入本地插件。")
                        MarketCatalogSource.CACHE -> tr("刷新失败，仍显示上次加载的目录。")
                        MarketCatalogSource.BUNDLED ->
                            tr("在线目录暂时不可用，正在显示随应用附带的目录。")
                        MarketCatalogSource.NETWORK,
                        MarketCatalogSource.EMPTY_NETWORK -> null
                    }
                catalogLoaded = true
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (error: Exception) {
                catalogSource = MarketCatalogSource.UNAVAILABLE
                marketError = marketFailure(error).message
            } finally {
                loadingCatalog = false
            }
        }
    }
    LaunchedEffect(installRequest) {
        val entry = installRequest ?: return@LaunchedEffect
        if (!busy) {
            action(entry.id) { onProgress ->
                review = store.prepare(entry, onProgress) to spaceId
            }
            installHandled()
        }
    }
    fun prepare(entry: MarketPlugin) {
        val target = spaceId
        action(entry.id) { onProgress ->
            review = store.prepare(entry, onProgress) to target
        }
    }
    val colors = MaterialTheme.colorScheme
    LaunchedEffect(discover, catalogLoaded) {
        if (discover && !catalogLoaded) refreshMarket()
    }
    LaunchedEffect(query, category) {
        if (discover && (query.isNotBlank() || category != "全部")) marketScroll.scrollToItem(0)
    }
    review?.let { (prepared, targetSpace) ->
        val manifest = prepared.manifest
        val id = manifest.getString("id")
        val current = installed.firstOrNull { it.id == id }
        val defaults = remember(prepared, targetSpace, installed) { store.installDefaultExtensions(prepared) }
        var makeDefault by remember(prepared, targetSpace) { mutableStateOf(false) }
        val closeReview = { review = null; message = null }
        PluginPage(if (current != null) tr("确认更新") else if (prepared.origin == tr("本地文件（未通过市场校验）")) tr("导入插件包") else tr("确认安装"), spaceName, busy, closeReview,
            showLoading = busy && installBusy != id,
            footer = {
                message?.let { Text(it, color = colors.error, fontSize = 13.sp) }
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    Box(Modifier.weight(1f)) { LibrarySecondaryButton(tr("取消"), !busy, closeReview) }
                    Box(Modifier.weight(2f)) {
                        PluginProgressButton(if (current == null) tr("安装并启用") else tr("更新并启用"), !busy && targetSpace == spaceId,
                            progress = installProgress?.takeIf { it.first == id }?.second,
                            filled = true) {
                            action(id) { onProgress ->
                                store.install(prepared, targetSpace, makeDefault && defaults.isNotEmpty(), onProgress)
                                review = null
                                preview = null
                                discover = false
                                installedScroll.scrollToItem(0)
                                detailsId = id
                                success = tr("安装完成，已在发起安装的 Space 启用。")
                            }
                        }
                    }
                }
            }) {
            PluginIdentity(manifest.getString("name"), id, manifest.getString("version"), manifest.optJSONObject("icon"))
            val local = prepared.origin == tr("本地文件（未通过市场校验）")
            Spacer(Modifier.height(1.dp))
            PluginNotice(prepared.origin.substringBefore('\n'), warning = local)
            if (current != null) PluginNotice(tr("将替换 {0}。版本内容变化后需重新在其他 Space 启用。",
                current.manifest.getString("version")))
            PluginMetadata(LibraryIcons.space, tr("启用空间"), spaceName)
            if (current != null) PluginMetadata(Icons.Outlined.History, tr("版本"),
                current.manifest.getString("version") + " → " + manifest.getString("version"))
            PluginPermissionsList(manifest)
            if (defaults.isNotEmpty()) {
                Row(Modifier.fillMaxWidth().heightIn(min = 48.dp)
                    .toggleable(value = makeDefault, enabled = !busy, role = Role.Checkbox) { makeDefault = it },
                    horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
                    Checkbox(checked = makeDefault, onCheckedChange = null, enabled = !busy)
                    Text(tr("设为此 Space 中 {0} 文件的默认打开方式", defaults.joinToString()), fontSize = 13.sp, color = colors.onSurfaceVariant)
                }
            }
            Text(id, fontSize = 12.sp, color = colors.onSurfaceVariant)
        }
        return
    }
    preview?.let { entry ->
        val current = installed.firstOrNull { it.id == entry.id }
        val same = current?.manifest?.optString("version") == entry.version
        PluginPage(tr("插件详情"), spaceName, busy, { preview = null; message = null }, showLoading = busy && installBusy != entry.id, footer = {
            message?.let { Text(it, color = colors.error, fontSize = 13.sp) }
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                Box(Modifier.weight(1f)) { LibrarySecondaryButton(tr("取消"), !busy) { preview = null; message = null } }
                Box(Modifier.weight(2f)) {
                    PluginProgressButton(if (same) tr("管理") else if (current == null) tr("安装") else tr("更新"), !busy,
                        progress = installProgress?.takeIf { it.first == entry.id }?.second, filled = true) {
                        if (same) { preview = null; detailsId = current?.id } else prepare(entry)
                    }
                }
            }
        }) {
            PluginIdentity(entry.name, entry.id, entry.version, entry.icon, tr(pluginCategory(entry.category)))
            Text(entry.description, fontSize = 15.sp, lineHeight = 24.sp)
            if (entry.id == "eidos.canvas" && entry.url.startsWith("https://github.com/eidos-space/eidos-canvas/")) CanvasExample()
            SheetAction(tr("使用说明"), LibraryIcons.book, !busy) { openReadme(entry.id, entry.name, entry) }
            PluginMetadata(LibraryIcons.puzzle, tr("标识"), entry.id)
            PluginMetadata(Icons.Outlined.History, tr("版本"), entry.version)
        }
        return
    }
    val goBack = close
    BackHandler { if (!busy) goBack() }
    val managed = installed.firstOrNull { it.id == detailsId }
    if (managed != null) {
        val manifest = managed.manifest
        val name = manifest.getString("name")
        val extensions = remember(managed) { manifestFileViews(manifest, managed.revision).flatMap { it.extensions }.distinct() }
        var showOpenWith by remember(managed) { mutableStateOf(false) }
        val dismiss = { detailsId = null; success = null; message = null }
        val views = manifest.optJSONArray("views")
        val page = views != null && (0 until views.length()).any { views.optJSONObject(it)?.optString("kind") == "page" }
        PluginPage(if (success != null) tr("安装完成") else tr("管理插件"), spaceName, busy, dismiss, footer = {
            message?.let { Text(it, color = colors.error, fontSize = 13.sp) }
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                Box(Modifier.weight(1f)) { LibrarySecondaryButton(tr("关闭"), !busy, dismiss) }
                Box(Modifier.weight(2f)) {
                    when {
                        !managed.enabled -> SheetButton(tr("启用"), !busy && manifest.optString("kind") != "theme") { enabling = managed }
                        page -> SheetButton(tr("打开插件"), !busy) { openPlugin(managed.id) }
                        extensions.isNotEmpty() -> SheetButton(tr("查看打开方式"), !busy) { showOpenWith = true }
                        else -> SheetButton(tr("使用说明"), !busy) { openReadme(managed.id, name, null) }
                    }
                }
            }
        }) {
            PluginIdentity(name, managed.id, manifest.getString("version"), manifest.optJSONObject("icon"),
                catalog.firstOrNull { it.id == managed.id }?.let { tr(pluginCategory(it.category)) })
            success?.let { PluginNotice(it, warning = false) }
            Row(Modifier.fillMaxWidth().heightIn(min = 60.dp), verticalAlignment = Alignment.CenterVertically) {
                Text(spaceName, Modifier.weight(1f), fontSize = 15.sp, fontWeight = FontWeight.SemiBold)
                PluginSwitch(managed, busy) { if (it) enabling = managed else disabling = managed }
            }
            HorizontalDivider(color = colors.outlineVariant)
            SheetAction(tr("插件详情"), LibraryIcons.book, !busy) { openReadme(managed.id, name, null) }
            PluginPermissionsList(manifest)
            SheetAction(tr("卸载插件"), Icons.Outlined.Delete, !busy, destructive = true) { removing = managed }
        }
        if (showOpenWith) LibrarySheet(tr("打开方式"), { showOpenWith = false }) {
            Text(tr("从文件的「打开方式」中使用此插件。"), Modifier.padding(vertical = 12.dp))
            extensions.forEach { PluginMetadata(LibraryIcons.note, it, name) }
            SheetButton(tr("关闭"), true) { showOpenWith = false }
        }
    } else Scaffold(
        topBar = {
            TopAppBar(
                expandedHeight = 46.dp,
                title = {
                    Text(tr("插件"), fontSize = 16.sp,
                        fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
                },
                navigationIcon = {
                    IconButton(onClick = goBack, enabled = !busy) {
                        Icon(Icons.AutoMirrored.Outlined.ArrowBack, tr("返回"), Modifier.size(20.dp))
                    }
                },
                actions = {
                    Box {
                        IconButton(onClick = { more = true }, enabled = !busy) {
                            Icon(Icons.Outlined.MoreHoriz, tr("插件更多操作"))
                        }
                    }
                },
            )
        }
    ) { padding ->
        val keyboardVisible = WindowInsets.ime.getBottom(androidx.compose.ui.platform.LocalDensity.current) > 0
        val focus = androidx.compose.ui.platform.LocalFocusManager.current
        Column(Modifier.padding(padding).consumeWindowInsets(padding).imePadding().fillMaxSize()) {
            PluginTabs(discover, installed.size) { discover = it; success = null }
            if (discover) {
                EidosSearchField(
                    query,
                    { query = it },
                    tr("搜索插件"),
                    modifier = Modifier.fillMaxWidth().padding(horizontal = 18.dp, vertical = 5.dp), compact = true,
                )
                Row(
                    Modifier.horizontalScroll(rememberScrollState()).padding(horizontal = 18.dp),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    for (label in listOf("全部", "知识记录", "数据视图", "自动化", "其他")) {
                        FilterChip(
                            selected = category == label,
                            onClick = { category = label },
                            label = { Text(tr(label), fontWeight = FontWeight.Medium) },
                            shape = RoundedCornerShape(20.dp), border = null,
                            colors = FilterChipDefaults.filterChipColors(
                                containerColor = colors.surfaceContainer,
                                selectedContainerColor = colors.primary,
                                selectedLabelColor = colors.onPrimary,
                            ),
                        )
                    }
                }
            }
            if ((busy && installProgress == null) || (discover && loadingCatalog)) LinearProgressIndicator(Modifier.fillMaxWidth().testTag("plugin-shared-progress"))
            message?.let {
                Text(
                    it,
                    Modifier.padding(20.dp, 8.dp),
                    color = MaterialTheme.colorScheme.error,
                    style = MaterialTheme.typography.bodySmall,
                )
            }
            LazyColumn(
                state = if (discover) marketScroll else installedScroll,
                modifier = Modifier.weight(1f),
                contentPadding = PaddingValues(start = 18.dp, end = 18.dp, top = if (discover) 2.dp else 6.dp, bottom = 16.dp),
            ) {
                if (!discover) {
                    item {
                        Row(Modifier.fillMaxWidth().heightIn(min = 46.dp), verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                            Icon(LibraryIcons.space, null, Modifier.size(19.dp), colors.primary)
                            Text(spaceName, Modifier.weight(1f), fontSize = 15.sp, fontWeight = FontWeight.SemiBold,
                                maxLines = 1, overflow = TextOverflow.Ellipsis)
                            Text(tr("当前空间"), fontSize = 12.sp, color = colors.onSurfaceVariant)
                        }
                        HorizontalDivider(color = colors.outlineVariant)
                        Text(
                            tr("启用的页面会出现在当前空间的底栏或「更多」中。"),
                            Modifier.padding(top = 10.dp, bottom = 20.dp),
                            fontSize = 13.sp, lineHeight = 20.sp,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                        if (installed.isNotEmpty()) MarketHeading(tr("本机插件"), installed.size)
                    }
                    if (installed.isEmpty()) item {
                        Column(Modifier.fillMaxWidth().padding(vertical = 44.dp),
                            horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(12.dp)) {
                            Icon(LibraryIcons.puzzle, null, Modifier.size(36.dp), tint = colors.primary)
                            Text(tr("还没有安装插件"), fontSize = 18.sp, fontWeight = FontWeight.Bold)
                            Text(tr("从发现页选择插件，或导入本地插件包。"), fontSize = 13.sp, color = colors.onSurfaceVariant)
                            SheetButton(tr("浏览插件市场"), !busy) { discover = true }
                            LibrarySecondaryButton(tr("导入插件包"), !busy, ::importPackage)
                        }
                    }
                    items(installed, key = { it.id }) { plugin ->
                        val name = plugin.manifest.getString("name")
                        Row(
                            Modifier.fillMaxWidth().heightIn(min = 78.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Row(
                                Modifier.weight(1f)
                                    .clickable(enabled = !busy) { detailsId = plugin.id }
                                    .heightIn(min = 48.dp),
                                horizontalArrangement = Arrangement.spacedBy(10.dp),
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                val manifest = plugin.manifest
                                PluginGlyph(manifest.optJSONObject("icon")
                                    ?: manifest.optJSONArray("views")?.optJSONObject(0)?.optJSONObject("icon"), id = plugin.id)
                                Column(Modifier.weight(1f).padding(vertical = 6.dp)) {
                                    Text(name, fontSize = 14.sp, fontWeight = FontWeight.SemiBold,
                                        maxLines = 2, overflow = TextOverflow.Ellipsis)
                                    Text((if (plugin.enabled) tr("已启用") else tr("未启用")) + " · " + manifest.optString("version"),
                                        color = colors.onSurfaceVariant, fontSize = 12.sp, lineHeight = 18.sp)
                                    if (manifest.optString("kind") == "theme")
                                        Text(tr("移动端不支持主题"), fontSize = 12.sp,
                                            color = MaterialTheme.colorScheme.onSurfaceVariant)
                                }
                            }
                            IconButton(onClick = { detailsId = plugin.id }, enabled = !busy) {
                                Icon(
                                    LibraryIcons.more, modifier = Modifier.size(18.dp), tint = MaterialTheme.colorScheme.onSurfaceVariant,
                                    contentDescription = tr("管理 ") + plugin.manifest.getString("name"),
                                )
                            }
                            PluginSwitch(plugin, busy) { if (it) enabling = plugin else disabling = plugin }
                        }
                        HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
                    }
                    if (installed.isNotEmpty()) item {
                        SheetAction(tr("导入插件包"), Icons.Outlined.FileUpload, !busy, onClick = ::importPackage)
                    }
                } else {
                    val matches =
                        catalog.filter {
                            (category == "全部" || pluginCategory(it.category) == category) &&
                                (it.name + " " + it.description + " " + it.id).contains(
                                    query.trim(),
                                    ignoreCase = true,
                                )
                        }
                    marketError?.let { error ->
                        item {
                            if (catalog.isEmpty()) {
                                Column(Modifier.fillMaxWidth().padding(vertical = if (keyboardVisible) 16.dp else 48.dp),
                                    horizontalAlignment = Alignment.CenterHorizontally,
                                    verticalArrangement = Arrangement.spacedBy(12.dp)) {
                                    Icon(Icons.Outlined.CloudOff, null, Modifier.size(36.dp), tint = colors.primary)
                                    Text(tr("暂时无法连接市场"), fontSize = 18.sp, fontWeight = FontWeight.Bold)
                                    Text(error, fontSize = 13.sp, color = colors.onSurfaceVariant)
                                    SheetButton(tr("重新加载"), !loadingCatalog, onClick = ::refreshMarket)
                                    LibrarySecondaryButton(tr("已安装"), !busy) { discover = false }
                                }
                            } else {
                                PluginNotice(error)
                                TextButton(
                                    onClick = ::refreshMarket,
                                    modifier = Modifier.testTag("market-retry"),
                                ) { Text(tr("重试")) }
                            }
                        }
                    }
                    if (catalogSource == MarketCatalogSource.EMPTY_NETWORK && marketError == null) {
                        item {
                            Column(
                                Modifier.fillMaxWidth().padding(vertical = 16.dp),
                                horizontalAlignment = Alignment.CenterHorizontally,
                                verticalArrangement = Arrangement.spacedBy(8.dp),
                            ) {
                                Text(tr("插件市场目录目前为空。"), fontWeight = FontWeight.SemiBold)
                                Text(
                                    tr("市场已回应，但暂无可安装插件。"),
                                    fontSize = 14.sp,
                                    color = colors.onSurfaceVariant,
                                )
                                TextButton(
                                    onClick = ::refreshMarket,
                                    modifier = Modifier.testTag("market-retry"),
                                ) { Text(tr("重试")) }
                            }
                        }
                    }
                    if (matches.isNotEmpty()) item {
                        MarketHeading(if (query.isNotBlank()) tr("搜索结果") else if (category == "全部") tr("全部插件") else tr(category), matches.size)
                    }
                    if (
                        catalogLoaded &&
                            marketError == null &&
                            catalogSource != MarketCatalogSource.EMPTY_NETWORK &&
                            !loadingCatalog &&
                            matches.isEmpty()
                    )
                        item {
                            Column(
                                Modifier.fillMaxWidth().padding(vertical = if (keyboardVisible) 16.dp else 48.dp),
                                horizontalAlignment = Alignment.CenterHorizontally,
                                verticalArrangement = Arrangement.spacedBy(10.dp),
                            ) {
                                Icon(Icons.Outlined.Search, null,
                                    Modifier.background(MaterialTheme.colorScheme.primaryContainer, androidx.compose.foundation.shape.CircleShape)
                                        .padding(14.dp).size(26.dp),
                                    tint = MaterialTheme.colorScheme.primary)
                                Text(tr("没有匹配的插件"), fontWeight = FontWeight.SemiBold)
                                if (query.isNotBlank() || category != "全部") {
                                    Text(tr("换个关键词，或清除分类筛选。"), fontSize = 14.sp, color = colors.onSurfaceVariant)
                                    Spacer(Modifier.height(4.dp))
                                    SheetButton(tr("清除筛选"), !busy) { focus.clearFocus(); query = ""; category = "全部" }
                                }
                            }
                        }
                    items(matches, key = { it.id }) { entry ->
                        val current = installed.firstOrNull { it.id == entry.id }
                        val upToDate = current?.manifest?.optString("version") == entry.version
                        Row(
                            Modifier.fillMaxWidth()
                                .clickable(enabled = !busy) { preview = entry; message = null }
                                .heightIn(min = 80.dp).padding(vertical = 8.dp),
                            horizontalArrangement = Arrangement.spacedBy(12.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            PluginGlyph(entry.icon, entry.id)
                            Column(
                                Modifier.weight(1f),
                                verticalArrangement = Arrangement.spacedBy(4.dp),
                            ) {
                                Text(entry.name, style = MaterialTheme.typography.titleSmall)
                                Text(
                                    entry.description,
                                    style = MaterialTheme.typography.bodySmall,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis,
                                )
                            }
                            PluginProgressButton(
                                if (upToDate) tr("管理") else if (current != null) tr("更新") else tr("安装"),
                                enabled = !busy,
                                progress = installProgress?.takeIf { it.first == entry.id }?.second,
                            ) {
                                if (upToDate) detailsId = current?.id else prepare(entry)
                            }
                        }
                        HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
                    }
                }
            }
        }
    }
    if (more) LibrarySheet(tr("插件操作"), { more = false }) {
        SheetAction(tr("导入插件包"), Icons.Outlined.FileUpload, !busy, onClick = ::importPackage)
        SheetAction(tr("检查更新"), Icons.Outlined.Refresh, !loadingCatalog) {
            more = false
            discover = true
            refreshMarket()
        }
        SheetAction(tr("已安装"), LibraryIcons.puzzle) { more = false; discover = false }
    }
    importProblem?.let { reason ->
        LibrarySheet(tr("无法安装"), { importProblem = null }) {
            Box(Modifier.padding(vertical = 14.dp)) { PluginNotice(reason) }
            SheetButton(tr("重新选择文件"), !busy, onClick = ::importPackage)
        }
    }
    disabling?.let { plugin ->
        LibrarySheet(tr("停用「{0}」？", plugin.manifest.getString("name")), { disabling = null }, busy = busy) {
            Text(tr("仅在「{0}」中停用。其他空间不受影响。", spaceName), Modifier.padding(vertical = 16.dp))
            SheetButton(tr("停用"), !busy) {
                action { _ ->
                    withContext(Dispatchers.IO) { store.setEnabled(spaceId, plugin, false) }
                    disabling = null
                }
            }
        }
    }
    removing?.let { plugin ->
        LibrarySheet(tr("卸载 {0}", plugin.manifest.getString("name")), { removing = null }, busy = busy) {
            Text(tr("将从所有 Space 移除此插件的安装和启用状态，本地资料不会被删除。"),
                Modifier.padding(vertical = 16.dp), color = colors.onSurfaceVariant, fontSize = 14.sp)
            SheetButton(tr("卸载"), !busy, destructive = true) {
                action { _ ->
                    withContext(Dispatchers.IO) {
                        if (uninstall != null) uninstall(plugin.id) else store.uninstall(plugin.id)
                    }
                    detailsId = null
                    removing = null
                }
            }
        }
    }
    enabling?.let { plugin ->
        LibrarySheet(tr("启用 {0}", plugin.manifest.getString("name")), { enabling = null }, busy = busy) {
            Text(spaceName, fontSize = 13.sp, color = colors.onSurfaceVariant)
            PluginPermissionsList(plugin.manifest)
            Spacer(Modifier.height(14.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                Box(Modifier.weight(1f)) { LibrarySecondaryButton(tr("取消"), !busy) { enabling = null } }
                Box(Modifier.weight(2f)) {
                    SheetButton(tr("启用"), !busy) {
                        action { _ ->
                            withContext(Dispatchers.IO) { store.setEnabled(spaceId, plugin, true) }
                            enabling = null
                        }
                    }
                }
            }
        }
    }
}
