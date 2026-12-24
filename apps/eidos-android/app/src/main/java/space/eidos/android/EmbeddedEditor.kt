@file:OptIn(androidx.compose.material3.ExperimentalMaterial3Api::class)

package space.eidos.android

import android.annotation.SuppressLint
import android.content.Intent
import android.net.Uri
import android.webkit.*
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.*
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.material.icons.outlined.ExpandMore
import androidx.compose.material.icons.outlined.Description
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.viewinterop.AndroidView
import java.io.ByteArrayInputStream
import kotlinx.coroutines.*
import kotlinx.coroutines.channels.Channel
import org.json.JSONObject

private const val EDITOR_HOST = "appassets.androidplatform.net"
internal val MARKDOWN_SAVE_STATES = setOf("idle", "saving", "saved", "error")
private val SAVE_STATES = MARKDOWN_SAVE_STATES

/** File identity for the quiet editor bar: the note name without its Markdown suffix. */
internal fun markdownDisplayName(file: SpaceFile): String =
    file.name.replace(Regex("\\.(md|markdown)$", RegexOption.IGNORE_CASE), "")
        .ifBlank { file.name }

internal fun hasTableView(manifest: JSONObject): Boolean {
    val views = manifest.optJSONArray("views") ?: return false
    val placements = manifest.optJSONArray("placements") ?: return false
    return (0 until views.length()).any { index ->
        val view = views.optJSONObject(index) ?: return@any false
        val capabilities = view.optJSONArray("capabilities") ?: return@any false
        view.optString("kind") == "file" &&
            (0 until capabilities.length()).any { capabilities.optString(it) == "eidos/table" } &&
            (0 until placements.length()).any {
                val placement = placements.optJSONObject(it)
                placement?.optString("location") == "table/view" &&
                    placement.optString("view") == view.optString("id")
            }
    }
}
private const val EDITOR_URL = "https://$EDITOR_HOST/editor/index.html"

/** Content images and fonts can fail without making the editor unusable. */
private fun isEditorLoadFailure(request: WebResourceRequest): Boolean {
    if (request.isForMainFrame) return true
    val uri = request.url
    val path = uri.path.orEmpty()
    return uri.scheme == "https" &&
        uri.host == EDITOR_HOST &&
        path.startsWith("/editor/assets/") &&
        (path.endsWith(".js") || path.endsWith(".css"))
}

/**
 * One bridge is bound to one file. Javascript never receives a filesystem handle or account token.
 */
internal class EmbeddedEditorBridge(
    private val repository: SpaceRepository,
    private var file: SpaceFile,
    private val dark: Boolean,
    private val reply: (String, JSONObject) -> Unit,
    private val leave: () -> Unit,
    private val openLink: (Uri) -> Unit,
    private val hideKeyboard: () -> Unit,
    private val ready: () -> Unit,
    private val session: String,
    private val pluginStore: PluginMarketStore? = null,
    private val pickFiles: suspend (Boolean) -> List<Uri> = { error(tr("文件选择器不可用")) },
    private val tablesChanged: (List<Pair<String, String>>, String, Int) -> Unit = { _, _, _ -> },
    private val initial: JSONObject = JSONObject(),
    private val shareRequest: suspend (String, JSONObject) -> Any? = { _, _ -> error(tr("分享未打开")) },
    private val openLocalLink: (String) -> Unit = { error(tr("无法打开本地链接")) },
    private val overlayChanged: (Int, Boolean) -> Unit = { _, _ -> },
    private val recordPageChanged: (Boolean) -> Unit = {},
    private val fileActionReady: () -> Unit = {},
    private val capturePhoto: CapturePhoto = { error(tr("当前设备无法使用相机")) },
    private val fileRelocated: (SpaceFile) -> Unit = {},
    private val saveStateChanged: (String) -> Unit = {},
) {
    private var recordedOpen = false
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val messages = Channel<JSONObject>(64)
    // UI chrome must follow the WebView immediately, even during a slow Runtime read.
    // Keep these two notifications ordered without reordering any file operations.
    private val presentation = Channel<JSONObject>(64)

    init {
        scope.launch { process(messages) }
        scope.launch(Dispatchers.Main) { process(presentation) }
    }

    private suspend fun process(queue: Channel<JSONObject>) {
        for (message in queue) {
            val id = message.optString("id")
            val result =
                try {
                    JSONObject()
                        .put("ok", true)
                        .put("value", handle(message) ?: JSONObject.NULL)
                } catch (error: Exception) {
                    if (error is CancellationException) throw error
                    JSONObject().put("ok", false).put("error", error.message ?: tr("操作失败"))
                }
            withContext(Dispatchers.Main) { reply(id, result) }
        }
    }

    @JavascriptInterface
    fun postMessage(raw: String) {
        if (raw.length > 20 * 1024 * 1024) return
        val message = runCatching { JSONObject(raw) }.getOrNull() ?: return
        if (message.optString("session") != session) return
        val queue = when (message.optString("method")) {
            "editor.overlay", "editor.recordPage", "markdown.saveState" -> presentation
            else -> messages
        }
        if (!queue.trySend(message).isSuccess) {
            scope.launch(Dispatchers.Main) {
                reply(
                    message.optString("id"),
                    JSONObject().put("ok", false).put("error", tr("编辑请求过多，请稍后重试")),
                )
            }
        }
    }

    private suspend fun handle(message: JSONObject): Any? {
        val params = message.optJSONObject("params") ?: JSONObject()
        val method = message.getString("method")
        if (method.startsWith("share.")) return shareRequest(method, params)
        return when (method) {
            "editor.fileAction" -> {
                withContext(Dispatchers.Main) { fileActionReady() }
                null
            }
            "editor.overlay" -> {
                withContext(Dispatchers.Main) {
                    overlayChanged(params.optInt("depth").coerceIn(0, 8), params.optBoolean("fullPage"))
                }
                null
            }
            "editor.recordPage" -> {
                withContext(Dispatchers.Main) { recordPageChanged(params.optBoolean("active")) }
                null
            }
            "markdown.saveState" -> {
                val state = params.optString("state")
                if (state in SAVE_STATES) withContext(Dispatchers.Main) { saveStateChanged(state) }
                null
            }
            "editor.tables" -> {
                val tables = params.getJSONArray("tables")
                val entries =
                    (0 until tables.length()).map { index ->
                        val entry = tables.getJSONObject(index)
                        entry.getString("id") to entry.getString("name")
                    }
                // A successful snapshot identifies an open. Filters and edits also send this message.
                if (!recordedOpen && file.eidos) {
                    repository.rememberOpened(file.path)
                    recordedOpen = true
                }
                val total = params.optLong("fileRowCount", -1)
                if (total in 0..Int.MAX_VALUE.toLong()) {
                    repository.rememberRecordCount(file.path, total.toInt())
                }
                withContext(Dispatchers.Main) {
                    val selected = params.optString("selected")
                    val index = entries.indexOfFirst { it.first == selected }
                    tablesChanged(entries, selected, tables.optJSONObject(index)?.optInt("rowCount", -1) ?: -1)
                }
                null
            }
            "files.capturePhoto" -> {
                val path = file.path
                repository.assertEditorAssetWritable(path)
                capturePhoto { uri -> repository.importEditorFiles(path, listOf(uri)) }
            }
            "files.import" -> {
                repository.assertEditorAssetWritable(file.path)
                repository.importEditorFiles(file.path, pickFiles(params.optBoolean("imagesOnly")))
            }
            "plugin.catalog" ->
                org.json.JSONArray().also { result ->
                    pluginStore
                        ?.installed(repository.spaceId)
                        ?.filter {
                            it.enabled &&
                                (it.manifest.optString("kind") != "theme" &&
                                    !params.optBoolean("themeOnly") &&
                                    hasTableView(it.manifest))
                        }
                        ?.forEach { result.put(pluginStore.program(repository.spaceId, it.id)) }
                }
            "editor.ready" -> {
                withContext(Dispatchers.Main) { ready() }
                null
            }
            "init" ->
                JSONObject()
                    .put("path", file.path)
                    .put("recordPath", "${repository.spaceId}/${file.path}")
                    .put("kind", if (file.markdown) "markdown" else "eidos")
                    .put("dark", dark)
                    .also {
                        initial.keys().forEach { key -> it.put(key, initial.get(key)) }
                        if (file.markdown) {
                            val document = repository.readText(file.path)
                            it.put("text", document.text)
                                .put("digest", document.digest)
                                .put("recovered", document.recovered)
                        }
                    }
            "runtime" -> {
                check(file.eidos)
                repository.embeddedRuntime(
                    file.path,
                    params.getString("method"),
                    params.optJSONObject("request") ?: JSONObject(),
                )
            }
            "markdown.save" -> {
                check(file.markdown)
                val document =
                    TextDocument(file.path, params.getString("text"), params.getString("digest"))
                repository.saveDraft(document)
                val saved = repository.saveText(document)
                if (saved.path != file.path) {
                    file = repository.file(saved.path)
                    withContext(Dispatchers.Main) { fileRelocated(file) }
                }
                JSONObject().put("digest", saved.digest).put("path", saved.path).put("text", saved.text)
            }
            "leave" -> {
                withContext(Dispatchers.Main) { leave() }
                null
            }
            "keyboard.hide" -> {
                withContext(Dispatchers.Main) { hideKeyboard() }
                null
            }
            "openLink" -> {
                val uri = Uri.parse(params.getString("url"))
                withContext(Dispatchers.Main) {
                    when {
                        uri.scheme == null -> openLocalLink(uri.toString())
                        uri.scheme == "https" && uri.host == EDITOR_HOST -> {
                            val base = listOf("document", session)
                            val target = uri.encodedPath.orEmpty().trimStart('/').split('/')
                            val common = base.zip(target).takeWhile { it.first == it.second }.size
                            val relative = List(base.size - common) { ".." } + target.drop(common)
                            openLocalLink(
                                relative.joinToString("/") +
                                    (uri.encodedQuery?.let { "?$it" } ?: "") +
                                    (uri.encodedFragment?.let { "#$it" } ?: "")
                            )
                        }
                        uri.scheme in listOf("https", "http") && uri.host != EDITOR_HOST ->
                            openLink(uri)
                        else -> error(tr("不支持此链接"))
                    }
                }
                null
            }
            else -> error(tr("不支持的编辑操作"))
        }
    }

    fun dispose() {
        messages.close()
        presentation.close()
        scope.cancel()
    }
}

@SuppressLint("SetJavaScriptEnabled")
@Composable
internal fun EmbeddedEditorScreen(
    initialFile: SpaceFile,
    model: EidosModel,
    pool: EditorWebViewPool,
    shareMode: Boolean = false,
    history: (SpaceFile) -> Unit = {},
    export: (SpaceFile) -> Unit = {},
    rename: (SpaceFile) -> Unit = {},
    move: (SpaceFile) -> Unit = {},
    trash: (SpaceFile) -> Unit = {},
) {
    // The parent changes editorGeneration for navigation. Hook renames preserve this editor.
    val identity = remember { initialFile.path }
    var file by remember(identity) { mutableStateOf(initialFile) }
    val session = remember(identity) { java.util.UUID.randomUUID().toString() }
    val repository = model.repository
    val pluginOrigins =
        model.pluginMarket
            .installed(repository.spaceId)
            .filter { it.enabled }
            .flatMap { plugin ->
                val origins =
                    plugin.manifest.optJSONObject("browser")?.optJSONArray("networkOrigins")
                if (origins == null) emptyList()
                else (0 until origins.length()).map(origins::getString)
            }
            .toSet()
    val imagePrefix = "/document/$session/"
    val dark = isSystemInDarkTheme()
    val background = MaterialTheme.colorScheme.background.toArgb()
    var web by remember(identity) { mutableStateOf<WebView?>(null) }
    var bridge by remember(identity) { mutableStateOf<EmbeddedEditorBridge?>(null) }
    var pendingFileAction by remember(identity) { mutableStateOf<(() -> Unit)?>(null) }
    val state by model.state.collectAsState()
    fun afterSave(action: () -> Unit) {
        pendingFileAction = action
        web?.evaluateJavascript(
            "(async () => { if (!window.eidosFlush) return; try { await window.eidosFlush(); window.eidosFileActionReady(); } catch (_) {} })()", null)
    }
    var tables by remember(identity) { mutableStateOf<List<Pair<String, String>>>(emptyList()) }
    var recordCount by remember(identity) { mutableIntStateOf(-1) }
    var selectedTable by remember(identity) { mutableStateOf("") }
    var overlayDepth by remember(identity) { mutableIntStateOf(0) }
    var fullPageOverlay by remember(identity) { mutableStateOf(false) }
    var recordPage by remember(identity) { mutableStateOf(false) }
    var loading by remember(identity) { mutableStateOf(true) }
    var pageLoaded by remember(identity) { mutableStateOf(false) }
    var editorReady by remember(identity) { mutableStateOf(false) }
    var markdownSaveState by remember(identity) { mutableStateOf("idle") }
    var failed by remember(identity) { mutableStateOf(false) }
    var pendingPicker by remember { mutableStateOf<CompletableDeferred<List<Uri>>?>(null) }
    val capturePhoto = rememberEditorCamera()
    val picker =
        rememberLauncherForActivityResult(ActivityResultContracts.OpenMultipleDocuments()) { uris ->
            pendingPicker?.complete(uris)
            pendingPicker = null
        }
    val photoPicker =
        rememberLauncherForActivityResult(ActivityResultContracts.PickMultipleVisualMedia()) { uris
            ->
            pendingPicker?.complete(uris)
            pendingPicker = null
        }
    fun leave() {
        if (failed || (!pageLoaded && !editorReady)) model.leaveWebEditor()
        else
            web?.evaluateJavascript(
                "(() => { if (!window.eidosLeave) return false; window.eidosLeave('back'); return true; })()"
            ) { ready ->
                if (ready != "true") model.leaveWebEditor()
            }
    }
    BackHandler { leave() }
    DisposableEffect(identity) {
        onDispose {
            val currentPath =
                if (shareMode) model.state.value.shareRecord?.path
                else model.state.value.webFile?.path
            if (currentPath != file.path) pool.release(bridge, failed)
        }
    }
    Scaffold(
        topBar = {
            val depth = if (failed) 0 else overlayDepth
            Box(Modifier.fillMaxWidth()) {
                if (recordPage || fullPageOverlay) Spacer(Modifier.statusBarsPadding())
                else Row(
                    Modifier.fillMaxWidth().background(MaterialTheme.colorScheme.background)
                        .windowInsetsPadding(TopAppBarDefaults.windowInsets)
                        .offset(y = if (file.markdown) 0.dp else (-2).dp)
                        .heightIn(min = 48.dp)
                        .then(if (depth > 0) Modifier.clearAndSetSemantics {} else Modifier),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    IconButton(onClick = { leave() }, modifier = Modifier.size(48.dp, 48.dp)) {
                        Icon(Icons.AutoMirrored.Outlined.ArrowBack, tr("返回文件"), Modifier.size(20.dp))
                    }
                    val table = tables.find { it.first == selectedTable } ?: tables.firstOrNull()
                    Row(
                        Modifier.weight(1f).heightIn(min = 48.dp).clickable(enabled = table != null) {
                            web?.evaluateJavascript("window.eidosOpenTables?.()", null)
                        },
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        if (file.markdown) {
                            Icon(
                                Icons.Outlined.Description,
                                tr("Markdown 文件"),
                                Modifier.size(18.dp),
                                tint = MaterialTheme.colorScheme.primary,
                            )
                            Text(
                                markdownDisplayName(file),
                                fontSize = 16.sp,
                                fontWeight = FontWeight.SemiBold,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                                modifier = Modifier.weight(1f, false).padding(start = 8.dp),
                            )
                        } else Text(
                            table?.second ?: file.name,
                            fontSize = 18.sp,
                            fontWeight = FontWeight.Bold,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                            modifier = Modifier.weight(1f, false),
                        )
                        if (!file.markdown && table != null) {
                            Icon(Icons.Outlined.ExpandMore, tr("选择数据表"), Modifier.size(18.dp))
                            if (recordCount >= 0) Text(tr("{0} 条", recordCount), Modifier.padding(start = 6.dp), fontSize = 12.sp, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 1)
                        }
                    }

                    if (file.markdown) {
                        // Reserved slot: save progress never shifts the file identity.
                        Box(Modifier.size(20.dp), contentAlignment = Alignment.Center) {
                            when (markdownSaveState) {
                                "saving" -> CircularProgressIndicator(
                                    Modifier.size(14.dp)
                                        .clearAndSetSemantics { contentDescription = tr("正在保存…") },
                                    color = MaterialTheme.colorScheme.primary,
                                    strokeWidth = 2.dp,
                                )
                                "saved" -> Box(
                                    Modifier.size(6.dp)
                                        .clearAndSetSemantics { contentDescription = tr("本地版本已保存") }
                                        .background(MaterialTheme.colorScheme.primary, CircleShape),
                                )
                                "error" -> Box(
                                    Modifier.size(6.dp)
                                        .clearAndSetSemantics { contentDescription = tr("有待保存的文件改动") }
                                        .background(MaterialTheme.colorScheme.error, CircleShape),
                                )
                            }
                        }
                    }
                    if (!shareMode) FileRow(
                        file = file, enabled = editorReady && !state.busy,
                        open = { /* Already using the built-in editor. */ },
                        export = { afterSave { export(file) } },
                        favorite = state.favorites.any { it.path == file.path && it.tableId == null },
                        toggleFavorite = { model.toggleFavorite(Favorite(it.path, it.name)) },
                        history = { afterSave { history(file) } },
                        pluginRegistry = model.pluginOpenWith,
                        openPlugin = { _, id -> afterSave { model.openWithPlugin(file, id) } },
                        clearPluginDefault = model::clearPluginFileDefault,
                        rename = { afterSave { rename(file) } },
                        duplicate = { afterSave { model.duplicate(file) } },
                        move = { afterSave { move(file) } }, menuOnly = true,
                        trash = { afterSave { trash(file) } },
                    )
                }
                if (depth > 0) {
                    val tint = mobileSheetScrim()
                    repeat(depth) { Box(Modifier.matchParentSize().background(tint)) }
                    if (!recordPage && !fullPageOverlay) Box(
                        Modifier.matchParentSize().clickable(
                            interactionSource = remember { MutableInteractionSource() },
                            indication = null,
                            onClickLabel = tr("关闭"),
                        ) { web?.evaluateJavascript("window.eidosDismissOverlay?.()", null) }
                    )
                }
            }
        }
    ) { padding ->
        Box(Modifier.padding(padding).consumeWindowInsets(padding).fillMaxSize().imePadding()) {
            AndroidView(
                modifier = Modifier.fillMaxSize(),
                factory = { context ->
                    pool.acquire(context).apply {
                        layoutParams =
                            android.view.ViewGroup.LayoutParams(
                                android.view.ViewGroup.LayoutParams.MATCH_PARENT,
                                android.view.ViewGroup.LayoutParams.MATCH_PARENT,
                            )
                        web = this
                        setBackgroundColor(background)
                        settings.javaScriptEnabled = true
                        settings.domStorageEnabled = true
                        settings.allowFileAccess = false
                        settings.allowContentAccess = false
                        settings.mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
                        settings.setSupportMultipleWindows(false)
                        settings.javaScriptCanOpenWindowsAutomatically = false
                        settings.mediaPlaybackRequiresUserGesture = true
                        webChromeClient = WebChromeClient()
                        val pluginNonce = java.util.UUID.randomUUID().toString()
                        lateinit var channel: EmbeddedEditorBridge
                        channel =
                            EmbeddedEditorBridge(
                                repository,
                                file,
                                dark,
                                reply = { id, result ->
                                    if (pool.owns(channel))
                                        evaluateJavascript(
                                            "window.eidosReply(${JSONObject.quote(id)},$result)",
                                            null,
                                        )
                                },
                                leave = model::leaveWebEditor,
                                fileRelocated = { relocated ->
                                    if (pool.owns(channel)) {
                                        model.editorFileRelocated(repository, file.path, relocated)
                                        file = relocated
                                    }
                                },
                                fileActionReady = {
                                    val action = pendingFileAction
                                    pendingFileAction = null
                                    action?.invoke()
                                },
                                initial =
                                    JSONObject()
                                        .put("tableId", model.state.value.webTableId)
                                        .put("query", model.state.value.webQuery)
                                        .put("rowId", model.state.value.webRowId)
                                        .put("addRecord", model.state.value.webAddRecord)
                                        .put("share", shareMode),
                                openLocalLink = { model.openMarkdownLink(file.path, it) },
                                shareRequest = { method, params ->
                                    check(shareMode)
                                    val state = model.state.value
                                    val page = checkNotNull(state.shareRecord)
                                    val share = state.pendingShares.first()
                                    val table = checkNotNull(page.table).id
                                    val inbox =
                                        ShareInbox(model.getApplication(), repository.spaceId)
                                    when (method) {
                                        "share.init" ->
                                            checkNotNull(
                                                    inbox.form(share.inboxId, file.path, table)
                                                )
                                                .json()
                                                .put("pendingFileCount", share.files.size)
                                        "share.draft" -> {
                                            inbox.updateForm(
                                                share.inboxId,
                                                file.path,
                                                table,
                                                draft =
                                                    RecordDraft(
                                                        params.getString("revision"),
                                                        params.getJSONObject("changes").toString(),
                                                    ),
                                            )
                                            null
                                        }
                                        "share.attachmentField" -> {
                                            withContext(Dispatchers.Main) {
                                                model.selectShareAttachmentField(
                                                    params.getString("fieldId")
                                                )
                                            }
                                            null
                                        }
                                        "share.save" -> {
                                            val changes = params.getJSONObject("changes")
                                            withContext(Dispatchers.Main) {
                                                model.saveShareRecord(
                                                    changes.keys().asSequence().associateWith {
                                                        changes.get(it)
                                                    },
                                                    params.getString("revision"),
                                                )
                                            }
                                            null
                                        }
                                        else -> error(tr("不支持的分享操作"))
                                    }
                                },
                                openLink = {
                                    context.startActivity(Intent(Intent.ACTION_VIEW, it))
                                },
                                hideKeyboard = {
                                    (context.getSystemService(
                                            android.content.Context.INPUT_METHOD_SERVICE
                                        ) as android.view.inputmethod.InputMethodManager)
                                        .hideSoftInputFromWindow(windowToken, 0)
                                    clearFocus()
                                },
                                ready = {
                                    editorReady = true
                                    postVisualStateCallback(
                                        0,
                                        object : WebView.VisualStateCallback() {
                                            override fun onComplete(requestId: Long) {
                                                loading = false
                                            }
                                        },
                                    )
                                },
                                session = session,
                                tablesChanged = { entries, selected, count ->
                                    if (pool.owns(channel)) {
                                        tables = entries
                                        selectedTable = selected
                                        recordCount = count
                                    }
                                },
                                overlayChanged = { depth, fullPage ->
                                    if (pool.owns(channel)) {
                                        overlayDepth = depth
                                        fullPageOverlay = fullPage
                                    }
                                },
                                recordPageChanged = { active ->
                                    if (pool.owns(channel)) recordPage = active
                                },
                                saveStateChanged = { state ->
                                    if (pool.owns(channel) && file.markdown) markdownSaveState = state
                                },
                                pluginStore = model.pluginMarket,
                                capturePhoto = capturePhoto,
                                pickFiles = { imagesOnly ->
                                    withContext(Dispatchers.Main) {
                                        check(pendingPicker == null) { tr("请先完成当前文件选择") }
                                        val result = CompletableDeferred<List<Uri>>()
                                        pendingPicker = result
                                        try {
                                            if (imagesOnly) {
                                                photoPicker.launch(
                                                    PickVisualMediaRequest(
                                                        ActivityResultContracts.PickVisualMedia
                                                            .ImageOnly
                                                    )
                                                )
                                            } else {
                                                picker.launch(arrayOf("*/*"))
                                            }
                                            result.await()
                                        } finally {
                                            if (pendingPicker === result) pendingPicker = null
                                        }
                                    }
                                },
                            )
                        bridge = channel
                        pool.bind(channel)
                        webViewClient =
                            object : WebViewClient() {
                                override fun onRenderProcessGone(
                                    view: WebView,
                                    detail: RenderProcessGoneDetail,
                                ): Boolean {
                                    failed = true
                                    loading = false
                                    pool.destroy()
                                    return true
                                }

                                override fun shouldOverrideUrlLoading(
                                    view: WebView,
                                    request: WebResourceRequest,
                                ): Boolean =
                                    if (request.isForMainFrame) {
                                        request.url.buildUpon().fragment(null).build().toString() !=
                                            EDITOR_URL
                                    } else request.url.scheme != "about"

                                override fun onPageStarted(
                                    view: WebView,
                                    url: String,
                                    favicon: android.graphics.Bitmap?,
                                ) {
                                    pageLoaded = false
                                }

                                override fun onPageFinished(view: WebView, url: String) {
                                    // Fragment routes can finish navigation without loading a new
                                    // document.
                                    if (pageLoaded) return
                                    // HTML completion only makes JS evaluation safe. The editor
                                    // owns readiness.
                                    pageLoaded = true
                                    pool.loaded = true
                                    evaluateJavascript(
                                        "window.eidosOpen(${JSONObject.quote(session)})",
                                        null,
                                    )
                                }

                                override fun onReceivedError(
                                    view: WebView,
                                    request: WebResourceRequest,
                                    error: WebResourceError,
                                ) {
                                    if (isEditorLoadFailure(request)) {
                                        failed = true
                                        loading = false
                                    }
                                }

                                override fun onReceivedHttpError(
                                    view: WebView,
                                    request: WebResourceRequest,
                                    response: WebResourceResponse,
                                ) {
                                    if (isEditorLoadFailure(request)) {
                                        failed = true
                                        loading = false
                                    }
                                }

                                override fun shouldInterceptRequest(
                                    view: WebView,
                                    request: WebResourceRequest,
                                ): WebResourceResponse? {
                                    val uri = request.url
                                    if (
                                        uri.scheme == "https" &&
                                            uri.host != EDITOR_HOST &&
                                            pluginOrigins.contains(
                                                "https://${uri.host}" +
                                                    if (uri.port != -1) ":${uri.port}" else ""
                                            )
                                    )
                                        return null
                                    if (
                                        uri.scheme != "https" ||
                                            uri.host != EDITOR_HOST ||
                                            request.method != "GET"
                                    )
                                        return blocked()
                                    return try {
                                        val path = uri.path.orEmpty()
                                        if (
                                            path.startsWith("/editor/") &&
                                                path.split('/').none { it == ".." }
                                        ) {
                                            val name = path.removePrefix("/")
                                            if (name == "editor/index.html") {
                                                val html =
                                                    context.assets
                                                        .open(name)
                                                        .bufferedReader()
                                                        .use { it.readText() }
                                                        .replace(
                                                            "__EIDOS_PLUGIN_NONCE__",
                                                            pluginNonce,
                                                        )
                                                        .replace("__EIDOS_LOCALE__", AppLanguage.locale())
                                                        .replace(
                                                            "<html lang=\"${AppLanguage.locale()}\">",
                                                            "<html lang=\"${AppLanguage.locale()}\" class=\"${if (dark) "dark" else "light"}\" style=\"background:#${Integer.toHexString(background).takeLast(6)};color-scheme:${if (dark) "dark" else "light"}\">",
                                                        )
                                                return WebResourceResponse(
                                                    "text/html",
                                                    "UTF-8",
                                                    ByteArrayInputStream(
                                                        html.toByteArray(Charsets.UTF_8)
                                                    ),
                                                )
                                            }
                                            val mime =
                                                when (name.substringAfterLast('.')) {
                                                    "html" -> "text/html"
                                                    "js" -> "text/javascript"
                                                    "css" -> "text/css"
                                                    "woff2" -> "font/woff2"
                                                    "woff" -> "font/woff"
                                                    "ttf" -> "font/ttf"
                                                    else -> "application/octet-stream"
                                                }
                                            WebResourceResponse(
                                                mime,
                                                "UTF-8",
                                                context.assets.open(name),
                                            )
                                        } else if (
                                            path.startsWith(imagePrefix) && pool.owns(channel)
                                        ) {
                                            val relative = path.removePrefix(imagePrefix)
                                            // Markdown URLs are rooted at the Space within the session.
                                            // .eidos content assets are scoped to the database's folder.
                                            val folder = file.path.substringBeforeLast('/', "")
                                            val imagePath =
                                                if (file.markdown || folder.isEmpty()) relative
                                                else "$folder/$relative"
                                            val image = runBlocking {
                                                repository.embeddedImage(imagePath)
                                            }
                                            WebResourceResponse(
                                                image.first,
                                                null,
                                                ByteArrayInputStream(image.second),
                                            )
                                        } else blocked()
                                    } catch (_: Exception) {
                                        blocked()
                                    }
                                }

                                private fun blocked() =
                                    WebResourceResponse(
                                        "text/plain",
                                        "UTF-8",
                                        403,
                                        "Forbidden",
                                        emptyMap(),
                                        ByteArrayInputStream(ByteArray(0)),
                                    )
                            }
                        if (pool.loaded) {
                            pageLoaded = true
                            evaluateJavascript(
                                "window.eidosOpen(${JSONObject.quote(session)})",
                                null,
                            )
                        } else loadUrl(EDITOR_URL)
                    }
                },
                update = { it.evaluateJavascript("window.eidosSetLocale?.('${AppLanguage.locale()}')", null) },
            )
            LoadingIndicator(loading)
            if (failed) Surface(Modifier.fillMaxWidth()) {
                Text(tr("编辑器加载失败，请返回文件后重新打开。"), Modifier.padding(16.dp))
            }
        }
    }
}
