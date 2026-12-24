@file:OptIn(androidx.compose.material3.ExperimentalMaterial3Api::class)

package space.eidos.android

import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.Canvas
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.foundation.background
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.ui.unit.sp
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.dropShadow
import androidx.compose.ui.graphics.shadow.Shadow
import androidx.compose.ui.unit.DpOffset
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.material.icons.automirrored.outlined.DriveFileMove
import androidx.compose.material.icons.automirrored.outlined.InsertDriveFile
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.listSaver
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

@Composable
fun EidosApp(model: EidosModel) {
    val languageContext = LocalContext.current
    val language = AppLanguage.selected()
    var languageSheet by rememberSaveable { mutableStateOf(false) }
    val systemConfiguration = androidx.compose.ui.platform.LocalConfiguration.current
    SideEffect { AppLanguage.updateSystem(systemConfiguration.locales[0].toLanguageTag()) }
    val resolvedLanguage = AppLanguage.resolve(language, listOf(systemConfiguration.locales[0].toLanguageTag()))
    val dark = AppAppearance.selected.resolve(androidx.compose.foundation.isSystemInDarkTheme())
    val window = androidx.activity.compose.LocalActivity.current?.window
    DisposableEffect(window, dark) {
        val insets = window?.let { androidx.core.view.WindowCompat.getInsetsController(it, it.decorView) }
        val lightStatus = insets?.isAppearanceLightStatusBars
        val lightNavigation = insets?.isAppearanceLightNavigationBars
        insets?.isAppearanceLightStatusBars = !dark
        insets?.isAppearanceLightNavigationBars = !dark
        onDispose {
            if (lightStatus != null) insets.isAppearanceLightStatusBars = lightStatus
            if (lightNavigation != null) insets.isAppearanceLightNavigationBars = lightNavigation
        }
    }
    val localizedConfiguration = remember(systemConfiguration, resolvedLanguage, dark) {
        android.content.res.Configuration(systemConfiguration).apply {
            applyAppearance(dark)
            setLocale(java.util.Locale.forLanguageTag(AppLanguage.localeTag(resolvedLanguage)))
        }
    }
    CompositionLocalProvider(androidx.compose.ui.platform.LocalConfiguration provides localizedConfiguration) {
        val state by model.state.collectAsStateWithLifecycle()
        EidosLocalizedApp(model, state, chooseLanguage = { languageSheet = true })
        if (languageSheet) MaterialTheme(colorScheme = eidosColorScheme()) {
            LanguageSheet(language, select = {
                AppLanguage.set(languageContext, it)
            }, close = { languageSheet = false })
        }
    }
}

@Composable
internal fun EidosLocalizedApp(model: EidosModel, state: AppState, chooseLanguage: () -> Unit) {
    val editorPool = remember { EditorWebViewPool() }
    val editorContext = LocalContext.current.applicationContext
    val editorLifecycle = androidx.lifecycle.compose.LocalLifecycleOwner.current.lifecycle
    DisposableEffect(editorPool, editorLifecycle) {
        val observer =
            androidx.lifecycle.LifecycleEventObserver { _, event ->
                when (event) {
                    androidx.lifecycle.Lifecycle.Event.ON_STOP -> editorPool.background()
                    androidx.lifecycle.Lifecycle.Event.ON_START -> editorPool.foreground()
                    else -> Unit
                }
            }
        editorLifecycle.addObserver(observer)
        editorContext.registerComponentCallbacks(editorPool)
        onDispose {
            editorLifecycle.removeObserver(observer)
            editorContext.unregisterComponentCallbacks(editorPool)
            editorPool.shutdown()
        }
    }
    val pluginRegistry = remember(state.spaceId, state.pluginGeneration) { model.pluginOpenWith }
    val notificationContext = LocalContext.current
    val notificationPermission =
        rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) {}
    fun requestSyncNotifications() {
        if (
            android.os.Build.VERSION.SDK_INT >= 33 &&
                notificationContext.checkSelfPermission(
                    android.Manifest.permission.POST_NOTIFICATIONS
                ) != android.content.pm.PackageManager.PERMISSION_GRANTED
        )
            notificationPermission.launch(android.Manifest.permission.POST_NOTIFICATIONS)
    }
    val colors = eidosColorScheme()
    MaterialTheme(colorScheme = colors) {
        val scan = rememberSpaceScanner(model)
        var createSheet by rememberSaveable(state.spaceId, state.folder) { mutableStateOf(false) }
        var renameTarget by remember { mutableStateOf<SpaceFile?>(null) }
        var moveTarget by remember(state.spaceId) { mutableStateOf<SpaceFile?>(null) }
        var searchSheet by rememberSaveable(state.spaceId) { mutableStateOf(false) }
        var sortSheet by rememberSaveable(state.spaceId) { mutableStateOf<LibrarySortTarget?>(null) }
        var recentSort by rememberSaveable(state.spaceId, stateSaver = sectionSortSaver) { mutableStateOf(FileSort("default")) }
        var favoriteSort by rememberSaveable(state.spaceId, stateSaver = sectionSortSaver) { mutableStateOf(FileSort("default")) }
        val recent = remember(state.recent, recentSort) {
            if (recentSort.by == "default") state.recent else state.recent.sortedWith(recentSort.comparator())
        }
        val favorites = remember(state.favorites, state.favoriteFiles, favoriteSort) {
            if (favoriteSort.by == "default") state.favorites else {
                val comparator = favoriteSort.comparator()
                state.favorites.mapNotNull { favorite ->
                    val file = state.favoriteFiles[favorite.path] ?: return@mapNotNull null
                    favorite to if (favorite.tableId == null) file else file.copy(name = favorite.name + ".eidos")
                }.sortedWith { a, b -> comparator.compare(a.second, b.second) }.map { it.first }
            }
        }
        var scope by rememberSaveable(state.spaceId, state.folder) { mutableStateOf("文件") }
        val selectedScope = if (state.folder.isEmpty() && scope == "收藏" && state.favorites.isNotEmpty()) scope else "文件"
        val sortedFiles =
            remember(state.files, state.fileSort) {
                state.files.sortedWith(state.fileSort.comparator())
            }
        var pluginMarket by rememberSaveable { mutableStateOf(false) }
        val navigationPages =
            remember(state.spaceId, state.pluginGeneration) {
                model.pluginMarket.navigationPages(state.spaceId)
            }
        var selectedPage by rememberSaveable(state.spaceId) { mutableStateOf<String?>(null) }
        var retainedPage by rememberSaveable(state.spaceId) { mutableStateOf<String?>(null) }
        val activePage = navigationPages.find { it.key == selectedPage }
        val keptPage = navigationPages.find { it.key == retainedPage }
        // Retained plugin pages can keep private drafts or write while hidden.
        DisposableEffect(keptPage) {
            val owner = Any()
            if (keptPage != null) BackgroundSyncGate.update(owner, true)
            onDispose { BackgroundSyncGate.remove(owner) }
        }
        LaunchedEffect(navigationPages) {
            if (activePage == null) selectedPage = null
            if (keptPage == null) retainedPage = null
        }
        var connectionSheet by rememberSaveable { mutableStateOf(false) }
        var exportPath by rememberSaveable { mutableStateOf<String?>(null) }
        var exportSpaceId by rememberSaveable { mutableStateOf<String?>(null) }
        val syncDestination = rememberSaveable(state.spaceId, state.tab) { mutableStateOf(SyncDestination.Overview) }
        var searchSettings by remember(state.spaceId, state.tab, state.folder) { mutableStateOf(false) }
        var transferMenu by remember(state.spaceId, state.tab, state.folder) { mutableStateOf(false) }
        var exportFolder by rememberSaveable { mutableStateOf<String?>(null) }
        var exportFolderSpaceId by rememberSaveable { mutableStateOf<String?>(null) }
        val importDirectory =
            rememberLauncherForActivityResult(ActivityResultContracts.OpenDocumentTree()) {
                it?.let(model::importDirectory)
            }
        val exportDirectory =
            rememberLauncherForActivityResult(ActivityResultContracts.OpenDocumentTree()) { uri ->
                val path = exportFolder
                val spaceId = exportFolderSpaceId
                if (uri != null && path != null && spaceId != null)
                    model.exportDirectory(path, uri, spaceId)
                exportFolder = null
                exportFolderSpaceId = null
            }
        val import =
            rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) {
                it?.let(model::import)
            }
        val export =
            rememberLauncherForActivityResult(
                ActivityResultContracts.CreateDocument("application/octet-stream")
            ) { uri ->
                val path = exportPath
                val spaceId = exportSpaceId
                if (uri != null && path != null && spaceId != null) model.export(path, uri, spaceId)
                exportPath = null
                exportSpaceId = null
            }
        val exportFile: (String) -> Unit = { path ->
            exportPath = path
            exportSpaceId = state.spaceId
            export.launch(path.substringAfterLast('/'))
        }
        val exportEntry: (SpaceFile) -> Unit = { file ->
            if (file.directory) {
                exportFolder = file.path
                exportFolderSpaceId = state.spaceId
                exportDirectory.launch(null)
            } else exportFile(file.path)
        }
        val favoritePaths = state.favorites.filter { it.tableId == null }.map { it.path }.toSet()
        val toggleFile: (SpaceFile) -> Unit = { model.toggleFavorite(Favorite(it.path, it.name)) }
        val topFolders = remember(sortedFiles, state.folder) {
            if (state.folder.isEmpty()) sortedFiles.filter { it.directory } else emptyList()
        }
        val shortcuts = if (selectedScope == "文件") topFolders.take(4) else emptyList()
        var shortcutPaths by rememberSaveable(state.spaceId) { mutableStateOf(arrayListOf<String>()) }
        if (state.folder.isEmpty() && !state.busy) {
            SideEffect { shortcutPaths = topFolders.take(4).mapTo(arrayListOf()) { it.path } }
        }
        val libraryFiles = remember(sortedFiles, shortcuts, state.folder, state.recent) {
            sortedFiles.filterNot { file ->
                file in shortcuts || (state.folder.isEmpty() && state.recent.any { it.path == file.path })
            }
        }
        var historyFile by remember(state.spaceId) { mutableStateOf<SpaceFile?>(null) }
        val showHistory: (SpaceFile) -> Unit = { historyFile = it }
        var trashRequest by remember(state.spaceId, state.tab, state.folder) { mutableStateOf(false) }
        LaunchedEffect(searchSettings) { if (!searchSettings) trashRequest = false }
        LaunchedEffect(state.lastTrashed?.id, state.spaceId) {
            val entry = state.lastTrashed ?: return@LaunchedEffect
            delay(6_000)
            if (state.lastTrashed?.id == entry.id) model.clearTrashNotice()
        }
        val libraryEntry: @Composable (SpaceFile, Color?) -> Unit = { file, tint ->
            val repository = model.repository
            val count = if (file.directory && tint == null) {
                key(repository, file.path, file.modified) {
                    produceState<Int?>(null) { value = repository.visibleChildCount(file.path) }.value
                }
            } else null
            FileRow(
                file,
                !state.busy,
                model::open,
                exportEntry,
                file.path in favoritePaths,
                toggleFile,
                history = showHistory,
                pluginRegistry = pluginRegistry,
                openPlugin = model::openWithPlugin,
                openBuiltIn = model::openWithBuiltIn,
                clearPluginDefault = model::clearPluginFileDefault,
                rename = { renameTarget = it },
                move = { moveTarget = it },
                duplicate = model::duplicate,
                trash = model::trash,
                folderTint = tint,
                resultLabel = count?.let {
                    val label = tr("{0} 个项目", it)
                    if (file.modified > 0) "$label   ·   ${libraryTimeLabel(file.modified)}" else label
                },
            )
        }
        BackHandler(state.folder.isNotEmpty()) { if (!state.busy) model.back() }
        Surface(Modifier.fillMaxSize()) {
            when {
                searchSettings || (transferMenu && state.folder.isEmpty() && activePage == null) -> LibrarySettings(
                    state, model, scan,
                    close = { transferMenu = false; searchSettings = false },
                    language = chooseLanguage,
                    plugins = { searchSettings = false; transferMenu = false; pluginMarket = true },
                    importFiles = { searchSettings = false; transferMenu = false; import.launch(arrayOf("*/*")) },
                    export = {
                        searchSettings = false
                        transferMenu = false
                        exportFolder = state.folder
                        exportFolderSpaceId = state.spaceId
                        exportDirectory.launch(null)
                    },
                    trashRequest = trashRequest,
                    openRestored = { file ->
                        model.clearTrashNotice()
                        searchSettings = false
                        transferMenu = false
                        model.open(file)
                    },
                )
                pluginMarket -> NativePluginManager(model, state.spaceName) { pluginMarket = false }
                state.pluginFile != null -> {
                    val session = state.pluginFile!!
                    if (session.view.revision != null) {
                        MobilePluginScreen(model, session, close = model::closePluginFile)
                    } else {
                        PluginFileScreen(session, model.repository, model::closePluginFile)
                    }
                }
                state.shareRecord != null ->
                    key(
                        state.spaceId,
                        state.editorGeneration,
                        state.pendingShares.first().inboxId,
                        state.shareRecord!!.table?.id,
                    ) {
                        val page = state.shareRecord!!
                        EmbeddedEditorScreen(
                            SpaceFile(page.path, page.path.substringAfterLast('/'), false, 0, 0),
                            model,
                            editorPool,
                            shareMode = true,
                        )
                    }
                state.webFile != null ->
                    key(state.spaceId, state.editorGeneration) {
                        EmbeddedEditorScreen(state.webFile!!, model, editorPool,
                            history = showHistory, export = exportEntry, rename = { renameTarget = it },
                            move = { moveTarget = it }, trash = model::trash)
                    }
                else ->
                    Scaffold(
                        floatingActionButton = {
                            if (state.tab == MainTab.Files && activePage == null) {
                                FloatingActionButton(
                                    onClick = { if (!state.busy) createSheet = true },
                                    modifier = Modifier.offset(x = (-4).dp, y = 2.dp).size(54.dp)
                                        .dropShadow(
                                            androidx.compose.foundation.shape.CircleShape,
                                            Shadow(radius = 13.dp, color = Color(0x38234FCA), offset = DpOffset(0.dp, 5.dp)),
                                        ),
                                    elevation = FloatingActionButtonDefaults.elevation(defaultElevation = 0.dp, pressedElevation = 2.dp),
                                    shape = androidx.compose.foundation.shape.CircleShape,
                                    containerColor = MaterialTheme.colorScheme.primary,
                                ) { Icon(Icons.Outlined.Add, tr("新建"), Modifier.size(26.dp)) }
                                if (createSheet) LibraryCreateSheet(
                                    state, model,
                                    importFiles = { import.launch(arrayOf("*/*")) },
                                    importFolder = { importDirectory.launch(null) },
                                    close = { createSheet = false },
                                )
                            }
                        },
                        topBar = {
                            if (activePage != null) {
                                val back = androidx.activity.compose.LocalOnBackPressedDispatcherOwner.current?.onBackPressedDispatcher
                                Column(Modifier.statusBarsPadding()) {
                                    Row(
                                        Modifier.fillMaxWidth().height(44.dp).padding(horizontal = 6.dp),
                                        verticalAlignment = Alignment.CenterVertically,
                                    ) {
                                        IconButton(onClick = { back?.onBackPressed() }) {
                                            Icon(Icons.AutoMirrored.Outlined.ArrowBack, tr("返回"), Modifier.size(20.dp))
                                        }
                                        Box(Modifier.weight(1f)) {
                                            SpaceSelector(state, model, scan, compact = true)
                                        }
                                        IconButton(onClick = { searchSettings = true }, enabled = !state.busy) {
                                            Icon(Icons.Outlined.Settings, tr("设置"), Modifier.size(20.dp))
                                        }
                                    }
                                    Text(
                                        activePage.title,
                                        Modifier.padding(start = 18.dp, end = 18.dp, top = 10.dp, bottom = 14.dp),
                                        fontSize = 28.sp, lineHeight = 36.sp, fontWeight = FontWeight.Bold,
                                        maxLines = 1, overflow = TextOverflow.Ellipsis,
                                    )
                                }
                            } else if (state.tab != MainTab.Sync)
                                LibraryTabTopBar(
                                    title = {
                                        SpaceSelector(state, model, scan)
                                    },
                                    navigationIcon = {
                                        if (state.folder.isNotEmpty())
                                            IconButton(
                                                onClick = model::back,
                                                enabled = !state.busy,
                                            ) {
                                                Icon(Icons.AutoMirrored.Outlined.ArrowBack, tr("返回上级"), Modifier.offset(x = 2.dp).size(20.dp))
                                            }
                                    },
                                    actions = {
                                        if (state.folder.isNotEmpty()) IconButton(
                                            onClick = { searchSheet = true },
                                            enabled = !state.busy,
                                        ) {
                                            Icon(LibraryIcons.search, tr("搜索"), Modifier.offset(x = 3.dp).size(20.dp))
                                        }
                                        if (state.folder.isEmpty()) GlobalSettingsButton(!state.busy) { transferMenu = true }
                                        if (state.folder.isNotEmpty()) Box {
                                            IconButton(
                                                onClick = { transferMenu = true },
                                                enabled = !state.busy,
                                            ) {
                                                Icon(Icons.Outlined.MoreHoriz, tr("当前文件夹操作"), Modifier.offset(x = (-3).dp).size(21.dp), tint = MaterialTheme.colorScheme.onSurface)
                                            }
                                            DropdownMenu(transferMenu, { transferMenu = false }) {
                                                DropdownMenuItem(
                                                    text = { Text(tr("导出当前目录")) },
                                                    leadingIcon = {
                                                        Icon(Icons.Outlined.IosShare, null)
                                                    },
                                                    onClick = {
                                                        transferMenu = false
                                                        exportFolder = state.folder
                                                        exportFolderSpaceId = state.spaceId
                                                        exportDirectory.launch(null)
                                                    },
                                                )
                                            }
                                        }
                                    },
                                )
                        },
                        bottomBar = {
                            Column {
                                if (state.tab == MainTab.Files && activePage == null)
                                    state.captureNotice?.let {
                                        Text(
                                            it,
                                            Modifier.padding(horizontal = 24.dp, vertical = 4.dp),
                                            style = MaterialTheme.typography.bodySmall,
                                        )
                                    }
                                if (state.tab == MainTab.Files && activePage == null && state.trashConflict == null) {
                                    state.lastTrashed?.let { entry ->
                                        TrashUndoBar(
                                            entry, busy = state.busy,
                                            undo = { model.restoreTrash(entry) },
                                            openTrash = {
                                                trashRequest = true
                                                searchSettings = true
                                            },
                                            dismiss = { model.clearTrashNotice() },
                                        )
                                    }
                                    state.restoredFile?.let { file ->
                                        TrashRestoredBanner(
                                            file, busy = state.busy,
                                            open = { model.clearTrashNotice(); model.open(file) },
                                            dismiss = { model.clearTrashNotice() },
                                        )
                                    }
                                }
                                if (state.tab != MainTab.Sync || activePage != null ||
                                    (state.pendingPeerSpace == null && syncDestination.value != SyncDestination.DeviceManagement)
                                ) LibraryNavigation(
                                    tab = state.tab,
                                    enabled = !state.busy,
                                    pages = navigationPages,
                                    activePage = activePage,
                                    selectTab = { selectedPage = null; model.tab(it) },
                                    selectPage = { selectedPage = it.key; retainedPage = it.key },
                                    manage = { pluginMarket = true },
                                )
                            }
                        },
                    ) { padding ->
                        Box(Modifier.padding(padding).consumeWindowInsets(padding).fillMaxSize()) {
                            val showProgress = state.busy && state.downloadProgress == null &&
                                (state.peerProgress == null || state.peerProgress?.finishedAt != null)
                            Column(
                                if (activePage == null) Modifier.fillMaxSize()
                                else Modifier.size(0.dp)
                            ) {
                                when (state.tab) {
                                    MainTab.Files ->
                                        LazyColumn(
                                            Modifier.fillMaxSize(),
                                            contentPadding = PaddingValues(bottom = 96.dp),
                                        ) {
                                            if (state.folder.isEmpty()) item {
                                                LibraryHeader(if (selectedScope == "文件") topFolders else emptyList(), !state.busy, { searchSheet = true }, model::open, libraryEntry)
                                            }
                                            if (state.folder.isNotEmpty()) item {
                                                val index = shortcutPaths.indexOf(state.folder.substringBefore('/'))
                                                DirectoryHeading(state.folder, sortedFiles.size, folderColors.getOrElse(index) { colors.primary }, state.fileSort) { sortSheet = LibrarySortTarget.Files }
                                            } else if (state.files.isNotEmpty() || state.recent.isNotEmpty() || state.favorites.isNotEmpty()) {
                                                item {
                                                    val sectionSortLabel = sortPillLabel(
                                                        when {
                                                            selectedScope == "收藏" -> favoriteSort
                                                            recent.isNotEmpty() -> recentSort
                                                            else -> state.fileSort
                                                        }
                                                    )
                                                    LibrarySection(
                                                        tr(if (selectedScope == "收藏") "收藏" else if (state.recent.isNotEmpty()) "最近打开" else "文件"),
                                                        if (state.favorites.isEmpty()) null else tr(if (selectedScope == "收藏") "文件" else "收藏"),
                                                        { scope = if (selectedScope == "收藏") "文件" else "收藏" },
                                                        sectionSortLabel,
                                                    ) {
                                                            sortSheet = when {
                                                                selectedScope == "收藏" -> LibrarySortTarget.Favorites
                                                                recent.isNotEmpty() -> LibrarySortTarget.Recent
                                                                else -> LibrarySortTarget.Files
                                                            }
                                                        }
                                                }
                                                if (selectedScope == "文件") {
                                                    items(recent, key = { "recent:${it.path}" }) { libraryEntry(it, null) }
                                                    if (state.recent.isNotEmpty() && libraryFiles.isNotEmpty()) item {
                                                        val filesSortLabel = sortPillLabel(state.fileSort)
                                                        LibrarySection(tr("文件"), sortLabel = filesSortLabel) { sortSheet = LibrarySortTarget.Files }
                                                    }
                                                }
                                            }
                                            if (selectedScope == "收藏") {
                                                items(
                                                    favorites,
                                                    key = { "favorite:${it.key}" },
                                                ) { favorite ->
                                                    val file =
                                                        state.favoriteFiles[favorite.path]
                                                            ?: return@items
                                                    FileRow(
                                                        file = file,
                                                        enabled = !state.busy,
                                                        open = { model.openFavorite(favorite) },
                                                        export = exportEntry,
                                                        favorite = true,
                                                        toggleFavorite = {
                                                            model.toggleFavorite(favorite)
                                                        },
                                                        history = showHistory,
                                                        pluginRegistry = pluginRegistry,
                                                        openPlugin = model::openWithPlugin,
                                                        openBuiltIn = { model.openFavorite(favorite, usePluginDefault = false) },
                                                        clearPluginDefault = model::clearPluginFileDefault,
                                                        showPath = true,
                                                        rename = { renameTarget = it },
                                                        move = { moveTarget = it },
                                                        duplicate = model::duplicate,
                                                        trash = model::trash,
                                                        displayName =
                                                            if (favorite.tableId != null)
                                                                favorite.name
                                                            else file.name,
                                                    )
                                                }
                                            }
                                            if (selectedScope != "文件") return@LazyColumn
                                            if (state.files.isEmpty() && !state.busy)
                                                item {
                                                    EmptyState(
                                                        title = tr("从一份资料开始"),
                                                        message = tr("可以新建笔记、表格或导入文件。"),
                                                        icon = Icons.Outlined.CreateNewFolder,
                                                    ) {
                                                        SheetButton(tr("新建资料"), true) { createSheet = true }
                                                        if (state.folder.isEmpty()) {
                                                            Spacer(Modifier.height(12.dp))
                                                            LibrarySecondaryButton(tr("扫码连接电脑上的空间"), !state.peerBusy, scan)
                                                        }
                                                    }
                                                }
                                            items(libraryFiles, key = { it.path }) { libraryEntry(it, null) }
                                        }
                                    MainTab.Sync -> SyncScreen(state, model, onOpenSettings = { searchSettings = true }, destinationState = syncDestination)
                                }
                            }
                            if (activePage == null) {
                                // Overlay, not in-flow: a 4.dp loading slot above the
                                // content (as the Sync tab previously had) shifts the
                                // whole Sync top bar down vs. the library TopAppBar.
                                LoadingIndicator(showProgress, Modifier.align(Alignment.TopCenter))
                            }
                            keptPage?.let { page ->
                                key(
                                    state.spaceId,
                                    page.key,
                                    page.revision,
                                    state.pluginGeneration,
                                ) {
                                    Box(
                                        if (activePage != null) Modifier.fillMaxSize()
                                        else Modifier.size(0.dp)
                                    ) {
                                        MobilePluginScreen(
                                            model,
                                            navigationPage = page,
                                            active = activePage != null,
                                        ) {
                                            selectedPage = null
                                        }
                                    }
                                }
                            }
                        }
                    }
            }
        }
        state.attachmentPreview?.let { AttachmentPreviewDialog(it, model::closeAttachment) }
        if (state.shareInboxVisible && state.pendingShares.isNotEmpty()) {
            if (state.pendingShares.first().submitting)
                AlertDialog(
                    onDismissRequest = { if (!state.busy) model.showShareInbox(false) },
                    title = { Text(tr("检查上次分享的保存结果")) },
                    text = {
                        Text(
                            (state.pendingShares.first().destination?.let { tr("上次目标：{0}\n\n", it) }
                                ?: "") +
                                tr("上次保存被中断，部分内容可能已写入。请先检查目标文件夹或表格；重新保存可能产生重复内容。暂存副本会保留到你处理完成。")
                        )
                    },
                    confirmButton = {
                        TextButton(
                            enabled = !state.busy,
                            onClick = { model.showShareInbox(false) },
                        ) {
                            Text(tr("先检查文件"))
                        }
                    },
                    dismissButton = {
                        Column {
                            TextButton(
                                enabled = !state.busy,
                                onClick = model::retryInterruptedShare,
                            ) {
                                Text(tr("仍要重新保存"))
                            }
                            TextButton(enabled = !state.busy, onClick = model::cancelShare) {
                                Text(tr("移除待办"))
                            }
                        }
                    },
                )
            else if (state.shareRecord == null) ShareDestinationSheet(state, model)
        }
        sortSheet?.let { target ->
            val sort = when (target) {
                LibrarySortTarget.Files -> state.fileSort
                LibrarySortTarget.Recent -> recentSort
                LibrarySortTarget.Favorites -> favoriteSort
            }
            LibrarySortSheet(target, sort, { sortSheet = null }) { next ->
                when (target) {
                    LibrarySortTarget.Files -> model.sortFiles(next)
                    LibrarySortTarget.Recent -> recentSort = next
                    LibrarySortTarget.Favorites -> favoriteSort = next
                }
            }
        }
        historyFile?.let { file ->
            FileHistory(file, state.spaceName, model.repository) { historyFile = null }
        }
        if (state.trashConflict != null) TrashConflictSheet(state, model)
        if (searchSheet)
            ModalBottomSheet(
                onDismissRequest = { searchSheet = false },
                sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
                containerColor = MaterialTheme.colorScheme.surface,
                tonalElevation = 0.dp,
                dragHandle = null,
                shape = androidx.compose.ui.graphics.RectangleShape,
            ) {
                // Search only handles files and records; pairing stays in the space
                // picker and on the Sync tab.
                val searchFocus = remember { androidx.compose.ui.focus.FocusRequester() }
                val searchKeyboard = androidx.compose.ui.platform.LocalSoftwareKeyboardController.current
                LaunchedEffect(Unit) { searchFocus.requestFocus() }
                var searchKind by rememberSaveable(state.spaceId) { mutableStateOf("全部") }
                val clearQuery: () -> Unit = {
                    model.search("")
                    searchKind = "全部"
                    searchFocus.requestFocus()
                    searchKeyboard?.show()
                }
                val closeSearch: () -> Unit = {
                    searchSheet = false
                    model.search("")
                    searchKind = "全部"
                }
                // Chip selection follows the actual results: a kind with no matches
                // falls back to 全部 instead of leaving an empty filtered list.
                val recordMatches = remember(state.matches) { state.matches.filter { it.tableId != null } }
                val markdownMatches = remember(state.matches) {
                    state.matches.filter { it.tableId == null && it.file.markdown }
                }
                val fileMatches = remember(state.matches) {
                    state.matches.filter { it.tableId == null && !it.file.markdown }
                }
                val activeKind = searchKind
                val renderMatch: @Composable (SearchMatch) -> Unit = renderMatch@{ match ->
                    if (match.tableId != null) {
                        val fileName = match.file.path.substringBeforeLast('.').replace("/", " / ")
                        val table = match.tableName?.let { " / $it" }.orEmpty()
                        LibraryFile(
                            match.file, match.preview?.takeIf { it.isNotBlank() } ?: tr("匹配的记录"),
                            false, !state.busy,
                            { searchSheet = false; model.openSearchMatch(match) },
                            menu = null,
                            resultLabel = "$fileName$table · ${tr("记录")}",
                        )
                    } else
                        FileRow(
                            match.file,
                            !state.busy,
                            {
                                searchSheet = false
                                model.openSearchMatch(match)
                            },
                            exportEntry,
                            match.file.path in favoritePaths,
                            toggleFile,
                            history = { searchSheet = false; showHistory(it) },
                            pluginRegistry = pluginRegistry,
                            openPlugin = { file, key ->
                                searchSheet = false
                                model.openWithPlugin(file, key)
                            },
                            openBuiltIn = {
                                searchSheet = false
                                model.openSearchMatch(match, usePluginDefault = false)
                            },
                            clearPluginDefault = model::clearPluginFileDefault,
                            resultLabel = match.file.path.substringBeforeLast('/', tr("资料库")).replace("/", " / ") + " / " + tr("文件"),
                            trash = { searchSheet = false; model.trash(it) },
                            move = { searchSheet = false; moveTarget = it },
                            duplicate = { searchSheet = false; model.duplicate(it) },
                            rename = {
                                searchSheet = false
                                renameTarget = it
                            },
                        )
                }
                Column(Modifier.fillMaxSize().imePadding().testTag("global-search-sheet")) {
                    Row(
                        Modifier.fillMaxWidth().padding(horizontal = 18.dp, vertical = 8.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(10.dp),
                    ) {
                        Box(Modifier.weight(1f)) {
                            EidosSearchField(
                                state.search,
                                model::search,
                                tr("搜索资料与记录"),
                                Modifier.fillMaxWidth()
                                    .focusRequester(searchFocus)
                                    .testTag("global-search-field"),
                                compact = true,
                            )
                        }
                        TextButton(onClick = closeSearch) {
                            Text(tr("取消"), fontWeight = FontWeight.SemiBold)
                        }
                    }
                    Row(
                        Modifier.fillMaxWidth().horizontalScroll(rememberScrollState())
                            .padding(horizontal = 18.dp, vertical = 2.dp),
                        horizontalArrangement = Arrangement.spacedBy(7.dp),
                    ) {
                        for (kind in listOf("全部", "文件", "Markdown", "记录")) {
                            val selected = activeKind == kind
                            val colors = MaterialTheme.colorScheme
                            Box(
                                Modifier.clip(RoundedCornerShape(999.dp))
                                    .background(if (selected) colors.primary else colors.surfaceContainer)
                                    .clickable { searchKind = kind }
                                    .padding(horizontal = 14.dp, vertical = 7.dp),
                            ) {
                                Text(tr(kind), fontSize = 13.sp, fontWeight = FontWeight.SemiBold,
                                    color = if (selected) colors.onPrimary else colors.onSurfaceVariant)
                            }
                        }
                        if (state.searching) CircularProgressIndicator(
                            Modifier.padding(start = 4.dp).size(16.dp), strokeWidth = 2.dp)
                    }
                    if (state.searchSkipped.isNotEmpty())
                        Text(
                            tr("部分文件未能搜索：{0}", state.searchSkipped.joinToString("、")),
                            Modifier.padding(start = 18.dp, end = 18.dp, top = 6.dp),
                            color = MaterialTheme.colorScheme.error,
                            style = MaterialTheme.typography.bodySmall,
                        )
                    val hasResults = state.matches.isNotEmpty()
                    if (hasResults && state.matches.size == 100)
                        Text(tr("最多显示 100 项"), Modifier.padding(start = 18.dp, top = 6.dp),
                            fontSize = 12.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    LazyColumn(Modifier.weight(1f).testTag("global-search-results")) {
                        if (state.search.isBlank())
                            item { EmptyState(tr("搜索资料与记录"), tr("输入关键词，查找文件、笔记内容和数据记录。")) }
                        if (hasResults && activeKind == "全部") {
                            if (recordMatches.isNotEmpty()) {
                                item(key = "search-group-records") {
                                    SearchGroupHeading(tr("记录 · {0}", recordMatches.size))
                                }
                                items(recordMatches, key = { "record:${it.key}" }) { renderMatch(it) }
                            }
                            if (markdownMatches.isNotEmpty()) {
                                item(key = "search-group-markdown") {
                                    SearchGroupHeading(tr("Markdown · {0}", markdownMatches.size))
                                }
                                items(markdownMatches, key = { "markdown:${it.key}" }) { renderMatch(it) }
                            }
                            if (fileMatches.isNotEmpty()) {
                                item(key = "search-group-files") {
                                    SearchGroupHeading(tr("文件 · {0}", fileMatches.size))
                                }
                                items(fileMatches, key = { "file:${it.key}" }) { renderMatch(it) }
                            }
                        } else if (hasResults) {
                            val filtered = when (activeKind) {
                                "记录" -> recordMatches
                                "Markdown" -> markdownMatches
                                else -> fileMatches
                            }
                            item(key = "search-group-active") {
                                SearchGroupHeading(tr("{0} · {1}", tr(activeKind), filtered.size))
                            }
                            if (filtered.isEmpty() && !state.searching) {
                                item {
                                    EmptyState(tr("没有找到资料"), tr("换一个关键词试试")) {
                                        SheetButton(tr("全部"), true, onClick = { searchKind = "全部" })
                                    }
                                }
                            }
                            items(filtered, key = { "kind:${it.key}" }) { renderMatch(it) }
                        }
                        if (!state.searching && state.search.isNotBlank() && state.matches.isEmpty())
                            item {
                                EmptyState(tr("没有找到资料"), tr("换一个关键词试试")) {
                                    SheetButton(tr("清空搜索"), true, onClick = clearQuery)
                                }
                            }
                    }
                }
            }
        moveTarget?.let { file ->
            key(state.spaceId, file.path) {
                MoveFileSheet(file, model, state.busy || state.peerBusy) { moveTarget = null }
            }
        }
        renameTarget?.let { file ->
            var name by rememberSaveable(file.path) { mutableStateOf(file.name) }
            LibrarySheet(tr("重命名"), { renameTarget = null }, busy = state.busy) {
                SheetNameInput(name, { name = it }, tr("名称"), file.name, tr("保存"), state.busy) {
                    model.rename(file, name) { renameTarget = null }
                }
            }
        }
        if (connectionSheet)
            SyncConnectionSheet(state.graft?.remoteUrl, state.busy, { connectionSheet = false }) {
                url,
                token ->
                model.connectRemote(url, token) { connectionSheet = false }
            }
        state.mergeReview?.let { MergeReviewDialog(state, model) }
        state.error?.let { message ->
            AlertDialog(
                onDismissRequest = model::clearError,
                title = { Text(tr("操作未完成")) },
                text = { Text(message) },
                confirmButton = { TextButton(onClick = model::clearError) { Text(tr("知道了")) } },
            )
        }
    }
}

@Composable
private fun Heading(text: String) {
    Text(
        text,
        Modifier.padding(24.dp, 12.dp),
        style = MaterialTheme.typography.headlineLarge,
        fontWeight = FontWeight.SemiBold,
    )
}

@Composable
private fun SectionLabel(text: String) {
    Text(
        text,
        Modifier.padding(24.dp, 12.dp),
        style = MaterialTheme.typography.labelLarge,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
    )
}

@Composable
private fun EmptyState(
    title: String,
    message: String,
    icon: ImageVector = Icons.Outlined.Search,
    actions: @Composable ColumnScope.() -> Unit = {},
) {
    val colors = MaterialTheme.colorScheme
    val keyboardVisible = WindowInsets.ime.getBottom(androidx.compose.ui.platform.LocalDensity.current) > 0
    Column(
        Modifier.fillMaxWidth().padding(horizontal = 18.dp).padding(top = if (keyboardVisible) 20.dp else 52.dp, bottom = 24.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        if (icon == Icons.Outlined.Search) {
            Canvas(Modifier.size(56.dp)) {
                val unit = size.width / 56
                drawCircle(colors.primary, 17.5f * unit, Offset(24f, 24f) * unit, style = Stroke(3.3f * unit))
                drawLine(colors.primary, Offset(36.5f, 36.5f) * unit, Offset(48f, 48f) * unit,
                    3.3f * unit, StrokeCap.Round)
            }
        } else Icon(icon, null, Modifier.size(56.dp), tint = colors.primary)
        Text(title, Modifier.padding(top = 16.dp), fontWeight = FontWeight.Bold, fontSize = 22.sp,
            textAlign = androidx.compose.ui.text.style.TextAlign.Center)
        Text(message, Modifier.padding(top = 8.dp, bottom = if (keyboardVisible) 16.dp else 53.dp),
            textAlign = androidx.compose.ui.text.style.TextAlign.Center,
            style = MaterialTheme.typography.bodyMedium, color = colors.onSurfaceVariant)
        actions()
    }
}

@Composable
internal fun LibrarySecondaryButton(label: String, enabled: Boolean, onClick: () -> Unit) {
    val colors = MaterialTheme.colorScheme
    Button(onClick = onClick, enabled = enabled, shape = RoundedCornerShape(14.dp),
        colors = ButtonDefaults.buttonColors(containerColor = colors.surfaceContainer, contentColor = colors.primary),
        modifier = Modifier.fillMaxWidth().heightIn(min = 46.dp)) {
        Text(label, fontWeight = FontWeight.SemiBold)
    }
}

@Composable
internal fun FileRow(
    file: SpaceFile,
    enabled: Boolean,
    open: (SpaceFile) -> Unit,
    export: (SpaceFile) -> Unit,
    favorite: Boolean,
    toggleFavorite: (SpaceFile) -> Unit,
    history: (SpaceFile) -> Unit,
    pluginRegistry: PluginOpenWithRegistry,
    openPlugin: (SpaceFile, String) -> Unit,
    openBuiltIn: (SpaceFile) -> Unit = open,
    clearPluginDefault: ((SpaceFile) -> Unit)? = null,
    showPath: Boolean = false,
    resultLabel: String? = null,
    displayName: String = file.name,
    rename: (SpaceFile) -> Unit,
    move: ((SpaceFile) -> Unit)? = null,
    duplicate: ((SpaceFile) -> Unit)? = null,
    menuOnly: Boolean = false,
    folderTint: Color? = null,
    trash: ((SpaceFile) -> Unit)? = null,
) {
    var menu by remember { mutableStateOf(false) }
    var openWith by remember { mutableStateOf(false) }
    var deleting by remember { mutableStateOf(false) }
    val candidates = pluginRegistry.candidates(file)
    val configuredExtension = pluginRegistry.configuredExtension(file)
    if (folderTint != null) {
        Column(
            Modifier.fillMaxWidth().combinedClickable(
                enabled = enabled,
                onClick = { open(file) },
                onLongClickLabel = tr("更多 {0}", displayName),
                onLongClick = { menu = true },
            ).padding(vertical = 2.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            FolderArt(folderTint)
            Spacer(Modifier.height(5.dp))
            Text(displayName, maxLines = 1, overflow = TextOverflow.Ellipsis, fontSize = 12.sp, fontWeight = FontWeight.Bold)
        }
    } else if (menuOnly) {
        IconButton(onClick = { menu = true }, enabled = enabled, modifier = Modifier.size(48.dp, 40.dp)) {
            Icon(Icons.Outlined.MoreHoriz, tr("文件操作"), Modifier.size(20.dp))
        }
    } else {
        LibraryFile(file, displayName, showPath, enabled, { open(file) }, { menu = true }, resultLabel)
    }
    if (menu)
        LibrarySheet(
            title = if (openWith) tr("打开方式") else file.name,
            modifier = Modifier.testTag("file-actions-sheet"),
            back = if (openWith) ({ openWith = false }) else null,
            close = {
                menu = false
                openWith = false
            },
        ) {
            if (openWith) {
                val default = pluginRegistry.defaultFor(file)
                SheetAction(
                    tr("内置打开方式"), if (file.eidos) LibraryIcons.table else LibraryIcons.note,
                    enabled, selected = default == null,
                    supportingText = if (default == null) tr("默认打开方式") else null,
                ) {
                    menu = false
                    openWith = false
                    openBuiltIn(file)
                }
                candidates.forEach { view ->
                    val selected = default?.id == view.id
                    val source = if (view.revision == null) tr("内置插件") else tr("已启用插件")
                    SheetAction(
                        view.title, Icons.Outlined.Extension, enabled, selected = selected,
                        supportingText = if (selected) source + " · " + tr("默认打开方式") else source,
                    ) {
                        menu = false
                        openWith = false
                        openPlugin(file, view.id)
                    }
                }
                if (configuredExtension != null && clearPluginDefault != null) {
                    SheetAction(
                        tr("为 {0} 文件恢复内置打开方式", configuredExtension),
                        Icons.Outlined.Restore, enabled, selected = false,
                    ) { clearPluginDefault(file) }
                }
            } else {
                SheetAction(tr("重命名"), Icons.Outlined.Edit, enabled) {
                    menu = false
                    rename(file)
                }
                if (move != null) SheetAction(tr("移动到…"), LibraryIcons.folder, enabled) {
                    menu = false
                    move(file)
                }
                @Composable fun favoriteAction() {
                    SheetAction(if (favorite) tr("取消收藏") else tr("收藏"), if (favorite) Icons.Outlined.Star else Icons.Outlined.StarOutline, enabled) {
                        menu = false
                        toggleFavorite(file)
                    }
                }
                @Composable fun exportAction() {
                    SheetAction(tr("导出"), Icons.Outlined.IosShare, enabled) {
                        menu = false
                        export(file)
                    }
                }
                if (file.directory) favoriteAction()
                else {
                    Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                        Column(Modifier.weight(1f)) { favoriteAction() }
                        Column(Modifier.weight(1f)) {
                            SheetAction(tr("打开方式"), Icons.Outlined.OpenInNew, enabled) { openWith = true }
                        }
                    }
                    Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                        if (duplicate != null) Column(Modifier.weight(1f)) {
                            SheetAction(tr("制作副本"), Icons.Outlined.ContentCopy, enabled) {
                                menu = false
                                duplicate(file)
                            }
                        }
                        Column(Modifier.weight(1f)) {
                            SheetAction(tr("历史版本"), LibraryIcons.history, enabled) {
                                menu = false
                                history(file)
                            }
                        }
                    }
                }
                exportAction()
                if (trash != null) SheetAction(tr("删除"), Icons.Outlined.DeleteOutline, enabled, destructive = true,
                    supportingText = tr("移入本机回收站，可恢复")) {
                    menu = false
                    deleting = true
                }
                Spacer(Modifier.height(4.dp))
            }
        }
    if (deleting)
        TrashFileConfirmSheet(file, enabled, close = { deleting = false }) {
            deleting = false
            trash?.invoke(file)
        }
}

@Composable
private fun SearchGroupHeading(label: String) {
    Text(label, Modifier.padding(start = 18.dp, end = 18.dp, top = 12.dp, bottom = 2.dp),
        fontSize = 13.sp, fontWeight = FontWeight.Bold,
        color = MaterialTheme.colorScheme.onSurfaceVariant)
}

@Composable
private fun LibraryHeader(
    folders: List<SpaceFile>,
    enabled: Boolean,
    search: () -> Unit,
    openFolder: (SpaceFile) -> Unit,
    entry: @Composable (SpaceFile, Color?) -> Unit,
) {
    val colors = MaterialTheme.colorScheme
    Column(Modifier.padding(horizontal = 18.dp)) {
        Text(tr("资料库"), Modifier.padding(top = 4.dp, bottom = 14.dp), fontSize = 28.sp, lineHeight = 36.sp, fontWeight = FontWeight.ExtraBold)
        Row(Modifier.fillMaxWidth().background(colors.surfaceContainer, RoundedCornerShape(14.dp)), verticalAlignment = Alignment.CenterVertically) {
            Row(Modifier.fillMaxWidth().heightIn(min = 44.dp).clickable(enabled = enabled, onClick = search).padding(horizontal = 13.dp),
                verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(9.dp)) {
                Icon(LibraryIcons.search, tr("搜索"), tint = colors.onSurfaceVariant, modifier = Modifier.size(19.dp))
                Text(tr("搜索资料与记录"), color = colors.onSurfaceVariant, fontSize = 14.sp, fontWeight = FontWeight.Medium)
            }
        }
        if (folders.isNotEmpty()) {
            var showAll by remember { mutableStateOf(false) }
            Row(Modifier.fillMaxWidth().heightIn(min = 50.dp), verticalAlignment = Alignment.CenterVertically) {
                Text(tr("常用文件夹"), Modifier.weight(1f).padding(bottom = 4.dp), fontSize = 16.sp, fontWeight = FontWeight.Bold)
                IconButton(modifier = Modifier.offset(x = 12.dp), enabled = enabled, onClick = { showAll = true }) {
                    Icon(LibraryIcons.allFolders, tr("全部文件夹"), Modifier.size(20.dp), tint = colors.onSurfaceVariant)
                }
            }
            if (showAll) LibrarySheet(tr("全部文件夹"), { showAll = false }, scrollable = false) {
                LazyColumn(Modifier.fillMaxWidth().testTag("all-folders-sheet")) {
                    items(folders, key = { it.path }) { folder ->
                        SheetAction(folder.name, LibraryIcons.folder, enabled) {
                            showAll = false
                            openFolder(folder)
                        }
                    }
                }
            }
            Row(Modifier.fillMaxWidth().padding(horizontal = 2.dp).padding(bottom = 8.dp), horizontalArrangement = Arrangement.spacedBy(18.dp)) {
                folders.take(4).forEachIndexed { index, file ->
                    key(file.path) { Box(Modifier.weight(1f)) { entry(file, folderColors[index]) } }
                }
                repeat((4 - folders.size).coerceAtLeast(0)) { Spacer(Modifier.weight(1f)) }
            }
        }
    }
}

private val folderColors = listOf(Color(0xFF4066F4), Color(0xFFEE7948), Color(0xFF13896D), Color(0xFF8359CB))

@Composable
private fun FolderArt(tint: Color) {
    val icon = when (tint) {
        folderColors[0] -> LibraryIcons.map
        folderColors[1] -> LibraryIcons.book
        folderColors[2] -> LibraryIcons.shapes
        folderColors[3] -> LibraryIcons.coffee
        else -> LibraryIcons.folder
    }
    val back = androidx.compose.ui.graphics.lerp(Color.White, tint, .64f)
    Box(Modifier.widthIn(max = 66.dp).fillMaxWidth().height(53.dp)) {
        Box(Modifier.width(32.dp).height(19.dp).background(back, RoundedCornerShape(9.dp)))
        Box(Modifier.padding(top = 7.dp).fillMaxSize().background(back, RoundedCornerShape(9.dp)))
        Box(Modifier.padding(horizontal = 5.dp, vertical = 7.dp).fillMaxSize().rotate(-7f).background(Color.White, RoundedCornerShape(5.dp)))
        Box(Modifier.padding(top = 10.dp).fillMaxSize().background(tint, RoundedCornerShape(10.dp)), contentAlignment = Alignment.Center) {
            Icon(icon, null, Modifier.size(23.dp), tint = Color.White)
        }
    }
}

@Composable
internal fun LibraryNavigation(
    tab: MainTab,
    enabled: Boolean,
    pages: List<PluginNavigationPage>,
    activePage: PluginNavigationPage?,
    selectTab: (MainTab) -> Unit,
    selectPage: (PluginNavigationPage) -> Unit,
    manage: () -> Unit,
) {
    val overflow = pages.size > 2
    val inline = pages.take(if (overflow) 1 else 2)
    var expanded by remember(pages) { mutableStateOf(false) }
    HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
    Row(Modifier.fillMaxWidth().navigationBarsPadding().padding(horizontal = 10.dp).heightIn(min = 58.dp)
        .selectableGroup().testTag("library-navigation")) {
        listOf(
            Triple(MainTab.Files, tr("资料"), LibraryIcons.folder),
            Triple(MainTab.Sync, tr("同步"), LibraryIcons.sync),
        ).forEach { (item, label, icon) ->
            LibraryTab(
                selected = activePage == null && item == tab,
                enabled = enabled,
                onClick = { selectTab(item) },
                icon = { Icon(icon, label) },
                label = { Text(label) },
            )
        }
        inline.forEach { page ->
            val icon = remember(page.iconPaths) { LibraryIcons.page(page.iconPaths) }
            LibraryTab(
                selected = activePage?.key == page.key,
                onClick = { selectPage(page) },
                icon = { Icon(icon, page.title) },
                label = { Text(page.title, maxLines = 1, overflow = TextOverflow.Ellipsis) },
            )
        }
        if (overflow) LibraryTab(
            selected = activePage != null && activePage !in inline,
            onClick = { expanded = true },
            icon = { Icon(LibraryIcons.more, tr("更多页面")) },
            label = { Text(tr("更多")) },
        )
    }
    if (expanded) LibrarySheet(tr("更多页面"), { expanded = false }) {
        Spacer(Modifier.height(4.dp))
        pages.forEach { page ->
            val icon = remember(page.iconPaths) { LibraryIcons.page(page.iconPaths) }
            SheetAction(page.title, icon, selected = if (page.key == activePage?.key) true else null) {
                expanded = false
                selectPage(page)
            }
        }
        SheetAction(tr("插件管理"), LibraryIcons.puzzle) {
            expanded = false
            manage()
        }
    }
}

@Composable
private fun RowScope.LibraryTab(
    selected: Boolean,
    enabled: Boolean = true,
    onClick: () -> Unit,
    icon: @Composable () -> Unit,
    label: @Composable () -> Unit,
) {
    val colors = MaterialTheme.colorScheme
    CompositionLocalProvider(LocalContentColor provides if (selected) colors.primary else colors.onSurfaceVariant) {
        Column(Modifier.weight(1f).heightIn(min = 58.dp).selectable(selected, enabled, role = androidx.compose.ui.semantics.Role.Tab, onClick = onClick).padding(top = 8.dp),
            horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.Center) {
            Box(Modifier.size(21.dp)) { icon() }
            Spacer(Modifier.height(4.dp))
            ProvideTextStyle(MaterialTheme.typography.labelMedium.copy(fontSize = 11.sp)) { label() }
        }
    }
}

private enum class LibrarySortTarget { Files, Recent, Favorites }

private val sectionSortSaver = listSaver<FileSort, Any>(
    save = { listOf(it.by, it.descending) },
    restore = { FileSort(it[0] as String, it[1] as Boolean) },
)

@Composable
private fun LibrarySortSheet(target: LibrarySortTarget, sort: FileSort, close: () -> Unit, change: (FileSort) -> Unit) {
    val colors = MaterialTheme.colorScheme
    LibrarySheet(tr("排序方式"), close) {
        if (target != LibrarySortTarget.Files) {
            SheetAction(tr("默认顺序"), LibraryIcons.history, selected = sort.by == "default") {
                change(FileSort("default"))
            }
        }
        for ((key, label, icon) in listOf(
            Triple("name", tr("名称"), Icons.Outlined.SortByAlpha),
            Triple("modified", tr("修改时间"), Icons.Outlined.Schedule),
            Triple("type", tr("类型"), Icons.Outlined.Category),
        )) {
            SheetAction(label, icon, selected = sort.by == key) { change(sort.copy(by = key)) }
        }
        Text(tr("顺序"), Modifier.padding(top = 14.dp, bottom = 8.dp),
            fontSize = 13.sp, fontWeight = FontWeight.Bold, color = colors.onSurfaceVariant)
        Row(Modifier.fillMaxWidth().selectableGroup()
            .background(colors.surfaceContainer, RoundedCornerShape(11.dp)).padding(3.dp)) {
            for ((descending, label) in listOf(false to tr("升序"), true to tr("降序"))) {
                val active = sort.by != "default" && sort.descending == descending
                val tint = when {
                    sort.by == "default" -> colors.onSurfaceVariant.copy(alpha = .5f)
                    active -> colors.onSurface
                    else -> colors.onSurfaceVariant
                }
                Row(Modifier.weight(1f).heightIn(min = 38.dp)
                    .background(if (active) colors.surface else Color.Transparent, RoundedCornerShape(9.dp))
                    .selectable(active, enabled = sort.by != "default", role = androidx.compose.ui.semantics.Role.RadioButton) {
                        change(sort.copy(descending = descending))
                    }.padding(horizontal = 6.dp),
                    horizontalArrangement = Arrangement.spacedBy(6.dp, Alignment.CenterHorizontally),
                    verticalAlignment = Alignment.CenterVertically) {
                    Text(label, color = tint, fontSize = 14.sp, fontWeight = FontWeight.SemiBold)
                }
            }
        }
        if (target == LibrarySortTarget.Files) {
            Row(Modifier.fillMaxWidth().padding(top = 14.dp, bottom = 4.dp),
                verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(11.dp)) {
                Icon(LibraryIcons.folder, null, Modifier.size(20.dp), colors.primary)
                Column(Modifier.weight(1f)) {
                    Text(tr("文件夹始终置顶"), fontSize = 14.sp, fontWeight = FontWeight.SemiBold, color = colors.onSurface)
                    Text(tr("不受排序方向影响"), fontSize = 12.sp, color = colors.onSurfaceVariant)
                }
            }
        }
        Spacer(Modifier.height(14.dp))
        SheetButton(tr("完成"), true, onClick = close)
        Spacer(Modifier.height(6.dp))
    }
}

@Composable
private fun LibrarySection(title: String, toggle: String? = null, onToggle: () -> Unit = {}, sortLabel: String? = null, sort: () -> Unit) {
    val colors = MaterialTheme.colorScheme
    Row(Modifier.fillMaxWidth().heightIn(min = 48.dp).padding(start = 18.dp, end = 10.dp), verticalAlignment = Alignment.CenterVertically) {
        Text(title, Modifier.weight(1f).padding(bottom = 4.dp), fontSize = 16.sp, fontWeight = FontWeight.Bold)
        if (toggle != null) TextButton(onClick = onToggle) { Text(toggle) }
        Row(
            Modifier.clip(RoundedCornerShape(999.dp))
                .clickable(onClick = sort)
                .padding(horizontal = 11.dp, vertical = 6.dp)
                .testTag("sort-button"),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(5.dp),
        ) {
            Icon(LibraryIcons.sort, tr("排序"), Modifier.size(16.dp),
                tint = colors.onSurfaceVariant)
            Text(sortLabel ?: tr("排序"), fontSize = 13.sp, fontWeight = FontWeight.SemiBold,
                color = colors.onSurfaceVariant,
                maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
    }
}

private fun sortPillLabel(sort: FileSort): String {
    val name = when (sort.by) {
        "name" -> tr("名称")
        "modified" -> tr("修改时间")
        "type" -> tr("类型")
        else -> return tr("排序")
    }
    val arrow = if (sort.descending) " ↓" else " ↑"
    return name + arrow
}

@Composable
private fun DirectoryHeading(folder: String, count: Int, tint: Color, fileSort: FileSort, sort: () -> Unit) {
    Column(Modifier.padding(horizontal = 18.dp)) {
        Text(tr("资料库") + "   /   " + folder.substringBeforeLast('/', tr("文件夹")).replace("/", "   /   "),
            Modifier.padding(vertical = 11.dp), color = MaterialTheme.colorScheme.onSurfaceVariant, fontSize = 12.sp,
            maxLines = 1, overflow = TextOverflow.Ellipsis)
        Row(Modifier.fillMaxWidth().padding(top = 9.dp, bottom = 8.dp), verticalAlignment = Alignment.CenterVertically) {
            Text(folder.substringAfterLast('/'), Modifier.weight(1f).padding(bottom = 8.dp), fontSize = 28.sp, fontWeight = FontWeight.ExtraBold, maxLines = 2, overflow = TextOverflow.Ellipsis)
            FolderArt(tint)
        }
    }
    val label = sortPillLabel(fileSort)
    LibrarySection(tr("{0} 个项目", count), sortLabel = label, sort = sort)
}

internal fun libraryTimeLabel(timestamp: Long): String {
    val locale = java.util.Locale.forLanguageTag(AppLanguage.localeTag())
    val elapsed = (System.currentTimeMillis() - timestamp) / 60000L
    val day = java.time.Instant.ofEpochMilli(timestamp).atZone(java.time.ZoneId.systemDefault()).toLocalDate()
    val today = java.time.LocalDate.now()
    return when {
        elapsed == 0L -> tr("刚刚")
        elapsed in 1L..59L -> tr("{0} 分钟前", elapsed)
        day == today -> tr("今天") + " " +
            java.text.DateFormat.getTimeInstance(java.text.DateFormat.SHORT, locale).format(java.util.Date(timestamp))
        day == today.minusDays(1) -> tr("昨天")
        day.isAfter(today.minusDays(7)) && day.isBefore(today) -> day.dayOfWeek.getDisplayName(java.time.format.TextStyle.SHORT, locale)
        else -> java.text.DateFormat.getDateInstance(java.text.DateFormat.SHORT, locale).format(java.util.Date(timestamp))
    }
}

@Composable
private fun LibraryFile(file: SpaceFile, name: String, showPath: Boolean, enabled: Boolean, open: () -> Unit, menu: (() -> Unit)?, resultLabel: String? = null) {
    val colors = MaterialTheme.colorScheme
    val ext = file.name.substringAfterLast('.', "").lowercase()
    val image = ext in listOf("jpg","jpeg","webp","png","gif","heic")
    // Keep the same accent in recent files, folders and search, even after reordering.
    val hash = file.name.substringBeforeLast('.').hashCode()
    val alternate = (hash xor (hash ushr 16)) and 1 != 0
    val dark = colors.surface.luminance() < 0.5f
    val teal = if (dark) Color(0xFF65D5B8) else Color(0xFF00866D)
    val purple = if (dark) Color(0xFFC6A6FF) else Color(0xFF8458D6)
    val tint = when {
        menu == null || (file.eidos && alternate) -> teal
        file.markdown && alternate -> purple
        file.directory || file.markdown -> if (dark) Color(0xFFFFA477) else Color(0xFFF27943)
        image || file.eidos -> colors.primary
        else -> purple
    }
    val icon: ImageVector = when {
        file.directory -> LibraryIcons.folder
        file.eidos -> LibraryIcons.table
        image -> LibraryIcons.image
        else -> LibraryIcons.note
    }
    val type = when {
        file.directory -> tr("文件夹")
        file.markdown -> "Markdown"
        file.eidos -> file.recordCount?.let { tr("{0} 条记录", it) } ?: "Eidos"
        else -> ext.uppercase()
    }
    val subtitle = resultLabel ?: if (showPath) file.path else if (file.modified > 0) {
        val date = libraryTimeLabel(file.modified)
        listOf(type, date).filter { it.isNotEmpty() }.joinToString("   ·   ")
    } else type
    Column(Modifier.fillMaxWidth().combinedClickable(enabled = enabled, onClick = open,
        onLongClickLabel = tr("更多 {0}", name), onLongClick = menu).padding(horizontal = 18.dp)) {
        Row(Modifier.fillMaxWidth().heightIn(min = 59.dp), verticalAlignment = Alignment.CenterVertically) {
            Icon(icon, null, Modifier.size(40.dp).background(tint.copy(alpha = if (dark) .14f else .09f), RoundedCornerShape(12.dp)).padding(10.dp), tint = tint)
            Column(Modifier.weight(1f).padding(start = 11.dp, bottom = 2.dp), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                Text(if (menu != null && !showPath && (resultLabel == null || file.eidos) && name == file.name && !file.directory && (file.eidos || file.markdown || image)) name.substringBeforeLast('.') else name, fontSize = 15.sp, lineHeight = 20.sp, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
                Text(subtitle, fontSize = 12.sp, lineHeight = 16.sp, fontWeight = FontWeight.Medium, color = colors.onSurfaceVariant, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
            if (showPath && menu != null) IconButton(onClick = menu, enabled = enabled) {
                Icon(Icons.Outlined.MoreHoriz, tr("更多 {0}", name), Modifier.size(19.dp))
            }
        }
        HorizontalDivider(color = colors.outlineVariant)
    }
}
