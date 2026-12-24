package space.eidos.android

import android.net.Uri
import androidx.activity.compose.setContent
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.lifecycle.viewModelScope
import androidx.test.platform.app.InstrumentationRegistry
import java.io.File
import android.view.accessibility.AccessibilityNodeInfo
import org.json.JSONObject
import java.util.Calendar
import java.util.UUID
import java.util.zip.GZIPOutputStream
import kotlinx.coroutines.cancel
import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test

class LibraryNavigationTest {
    @get:Rule val compose = createAndroidComposeRule<MainActivity>()

    private fun capture(name: String) {
        val instrumentation = InstrumentationRegistry.getInstrumentation()
        if (InstrumentationRegistry.getArguments().getString("captureLibrary") != "true") return
        compose.waitForIdle()
        android.os.SystemClock.sleep(600)
        val bitmap = instrumentation.uiAutomation.takeScreenshot()
        try {
            File(compose.activity.getExternalFilesDir(null), "$name.png").outputStream().use {
                bitmap.compress(android.graphics.Bitmap.CompressFormat.PNG, 100, it)
            }
        } finally { bitmap.recycle() }
    }

    @Test fun sectionSortLeavesOtherListsInPlace(): Unit = runBlocking {
        val app = compose.activity.application
        val id = "library-sort-${UUID.randomUUID()}"
        val repository = SpaceRepository(app, id)
        lateinit var model: EidosModel
        fun checkOrder(first: String, second: String) {
            compose.waitForIdle()
            assertTrue(compose.onNodeWithText(first).fetchSemanticsNode().boundsInRoot.top <
                compose.onNodeWithText(second).fetchSemanticsNode().boundsInRoot.top)
        }
        fun sort() = compose.onNodeWithContentDescription(tr("排序")).performClick()
        fun choose(key: String) = compose.onNodeWithText(tr(key)).performClick()
        fun close() = compose.onNodeWithContentDescription(tr("关闭")).performClick()
        try {
            for (name in listOf("城市漫游", "读书笔记", "设计参考", "生活清单")) repository.create("", name, "folder")
            val first = repository.create("", "Note 2", "markdown")
            val last = repository.create("", "Note 10", "markdown")
            repository.readText(first)
            repository.readText(last)
            repository.setFavorite(Favorite(last, last), true)
            repository.setFavorite(Favorite(first, first), true)
            compose.runOnUiThread {
                model = EidosModel(app, repository)
                compose.activity.setContent { EidosApp(model) }
            }
            compose.waitUntil(15000) { !model.state.value.busy && model.state.value.recent.size == 2 }
            val original = model.state.value.fileSort
            checkOrder("Note 10", "Note 2")
            sort()
            choose("名称")
            capture("recent-order")
            close()
            checkOrder("Note 2", "Note 10")
            choose("收藏")
            checkOrder(last, first)
            sort()
            choose("名称")
            close()
            checkOrder(first, last)
            sort()
            choose("降序")
            close()
            checkOrder(last, first)
            choose("文件")
            checkOrder("Note 2", "Note 10")
            sort()
            choose("默认顺序")
            close()
            checkOrder("Note 10", "Note 2")
            assertEquals(original, model.state.value.fileSort)
            assertEquals(listOf(last, first), repository.recent().map { it.path })
        } finally {
            compose.runOnUiThread { compose.activity.setContent {}; model.viewModelScope.cancel() }
            repository.close()
            app.deleteSharedPreferences("space-$id")
            File(app.filesDir, "spaces/$id").deleteRecursively()
        }
    }

    @Test fun settingsSaveVersionsForTheCurrentSpace(): Unit = runBlocking {
        val app = compose.activity.application
        val id = "settings-${UUID.randomUUID()}"
        val repository = SpaceRepository(app, id)
        lateinit var model: EidosModel
        try {
            repository.create("", "读书笔记", "markdown")
            compose.runOnUiThread {
                model = EidosModel(app, repository)
                compose.activity.setContent { EidosApp(model) }
            }
            compose.waitUntil(15000) { !model.state.value.busy }
            compose.onNodeWithContentDescription(tr("当前文件夹操作")).performClick()
            compose.onNodeWithText(tr("本地版本")).performScrollTo().performClick()
            compose.waitUntil(15000) { !model.state.value.busy && model.state.value.graft != null }
            compose.onNodeWithText(tr("保存本地版本")).assertIsEnabled()
            capture("settings-version-before")
            compose.onNodeWithText(tr("保存本地版本")).performClick()
            compose.waitUntil(15000) { !model.state.value.busy && model.state.value.localVersions.isNotEmpty() }
            compose.onNodeWithText(tr("本地版本已保存")).assertIsDisplayed()
            compose.onNodeWithText(tr("保存本地版本")).assertIsNotEnabled()
            val first = repository.localVersions().first()
            assertNotNull(first.timestampMs)
            compose.onNodeWithText(first.id.take(12)).assertIsDisplayed()
            compose.onNodeWithText("Save Eidos Android changes").assertDoesNotExist()
            repository.create("", "旅行计划", "markdown")
            compose.onNodeWithContentDescription(tr("刷新状态")).performClick()
            compose.waitUntil(15000) { !model.state.value.busy && model.state.value.graft?.dirty == true }
            compose.onNodeWithText(tr("保存本地版本")).performClick()
            compose.waitUntil(15000) { !model.state.value.busy && model.state.value.localVersions.size == 2 }
            val saved = repository.localVersions().first().id
            assertNotEquals(first.id, saved)
            val newer = compose.onNodeWithText(saved.take(12)).assertIsDisplayed().fetchSemanticsNode()
            val older = compose.onNodeWithText(first.id.take(12)).assertIsDisplayed().fetchSemanticsNode()
            assertTrue(newer.boundsInRoot.top < older.boundsInRoot.top)
            capture("settings-version-after")
            compose.onNodeWithContentDescription(tr("刷新状态")).performClick()
            compose.waitUntil(15000) { !model.state.value.busy }
            assertEquals(saved, model.state.value.localVersions.first().id)
            compose.onNodeWithContentDescription(tr("返回")).performClick()
            compose.onNodeWithText(tr("设置")).assertIsDisplayed()
        } finally {
            compose.runOnUiThread { compose.activity.setContent {}; model.viewModelScope.cancel() }
            repository.close()
            app.deleteSharedPreferences("space-$id")
            File(app.filesDir, "spaces/$id").deleteRecursively()
        }
    }

    // Settings is a full page reached from the library gear; sorting is contextual
    // at the list header and no longer a settings row.
    @Test fun appearancePersistsAndRestoresSystemMode() {
        val app = compose.activity.application
        val original = AppAppearance.selected
        try {
            compose.onNodeWithContentDescription(tr("设置")).performClick()
            capture("settings-current")
            compose.onNodeWithContentDescription(tr("切换 Space")).performClick()
            compose.onNodeWithText(tr("新建本地空间")).assertIsDisplayed()
            capture("settings-spaces")
            compose.onNodeWithContentDescription(tr("关闭")).performClick()
            for (label in listOf("语言", "外观")) {
                compose.onNodeWithText(tr(label)).performScrollTo().performClick()
                if (label == "语言") {
                    compose.onNode(hasText(AppLanguage.label(AppLanguage.selected())) and isSelected()).assertIsDisplayed()
                    capture("settings-language")
                }
                compose.onNodeWithContentDescription(tr("关闭")).performClick()
                compose.onNodeWithText(tr("设置")).assertExists()
            }
            for (choice in listOf(AppAppearance.Dark, AppAppearance.Light, AppAppearance.System)) {
                compose.onNodeWithText(tr("外观")).performScrollTo().performClick()
                compose.onNode(hasText(tr(AppAppearance.selected.label)) and isSelected()).assertIsDisplayed()
                if (choice == AppAppearance.Dark) capture("settings-appearance")
                compose.onNode(hasText(tr(choice.label)) and hasClickAction()).performClick()
                if (choice == AppAppearance.Dark) capture("settings-dark")
                compose.waitForIdle()
                assertEquals(choice, AppAppearance.selected)
                compose.runOnUiThread { AppAppearance.load(app) }
                assertEquals(choice, AppAppearance.selected)
                assertEquals(choice != AppAppearance.Light, choice.resolve(true))
                assertEquals(choice == AppAppearance.Dark, choice.resolve(false))
            }
        } finally {
            compose.runOnUiThread { AppAppearance.select(app, original) }
        }
    }

    private fun calendarControl(label: String): AccessibilityNodeInfo {
        val automation = InstrumentationRegistry.getInstrumentation().uiAutomation
        fun find(node: AccessibilityNodeInfo): AccessibilityNodeInfo? {
            if (!node.refresh()) return null
            if (listOf(node.text, node.contentDescription).any { it?.toString()?.trim() == label })
                return node
            return (0 until node.childCount).firstNotNullOfOrNull { index ->
                node.getChild(index)?.let { find(it) }
            }
        }
        var match: AccessibilityNodeInfo? = null
        compose.waitUntil(15000) {
            match = automation.rootInActiveWindow?.let { find(it) }
            match != null
        }
        return checkNotNull(match)
    }

    private fun tapCalendar(label: String, target: ((android.graphics.Rect, Float) -> Unit)? = null) {
        var node = calendarControl(label)
        while (!node.isClickable) node = checkNotNull(node.parent)
        val bounds = android.graphics.Rect()
        node.getBoundsInScreen(bounds)
        target?.invoke(bounds, compose.activity.resources.displayMetrics.density)
        val instrumentation = InstrumentationRegistry.getInstrumentation()
        val time = android.os.SystemClock.uptimeMillis()
        for (action in listOf(android.view.MotionEvent.ACTION_DOWN, android.view.MotionEvent.ACTION_UP)) {
            val event = android.view.MotionEvent.obtain(time, android.os.SystemClock.uptimeMillis(), action,
                bounds.exactCenterX(), bounds.exactCenterY(), 0)
            event.source = android.view.InputDevice.SOURCE_TOUCHSCREEN
            instrumentation.sendPointerSync(event)
            event.recycle()
        }
        compose.waitForIdle()
    }

    @Test fun navigationOverflowTracksEnabledPluginPages() = exerciseLibrary(false)

    @Test fun recentlyOpenedFilesKeepTheirMetadataWithPluginNavigation() = exerciseLibrary(true)

    private fun exerciseLibrary(withRecent: Boolean): Unit = runBlocking {
        val app = compose.activity.application
        val id = "nav-${UUID.randomUUID()}"
        val store = PluginMarketStore(app, id)
        val repository = SpaceRepository(app, id)
        val input = File(app.cacheDir, "$id.eidos-plugin")
        lateinit var model: EidosModel
        val nav = hasAnyAncestor(hasTestTag("library-navigation"))
        fun waitForTab(label: String) {
            compose.waitUntil(10000) {
                compose.onAllNodes(nav and hasText(label)).fetchSemanticsNodes().isNotEmpty()
            }
        }
        suspend fun install(key: String, title: String, path: String) {
            val raw = """{"format":2,"manifest":{"apiVersion":1,"id":"test.$key","name":"$title","version":"1.0.0","requires":{"pluginApi":"3.7.0"},"views":[{"id":"main","title":"$title","kind":"page","icon":{"paths":["$path"]},"entry":"./main.js"}],"placements":[{"location":"navigation","view":"main"}]},"modules":{"./main.js":"export default function mount(ctx) { ctx.root.textContent = '$title'; }"}}"""
            val bundle = if (key == "calendar") {
                val assets = InstrumentationRegistry.getInstrumentation().context.assets
                fun source(name: String) = assets.open("calendar/$name").bufferedReader().use { it.readText() }
                JSONObject().put("format", 2)
                    .put("manifest", JSONObject(source("plugin.json")))
                    .put("modules", JSONObject().put("./main.js", source("main.js"))).toString()
            } else raw
            val packaged = InstrumentationRegistry.getArguments().getString("calendarPackage")
            if (key == "calendar" && packaged != null) {
                File(packaged).copyTo(input, overwrite = true)
            } else {
                GZIPOutputStream(input.outputStream()).use { it.write(bundle.toByteArray()) }
            }
            store.install(store.prepare(Uri.fromFile(input)), id)
            assertTrue(store.navigationPages(id).any { it.title == title && it.iconPaths == listOf(path) })
        }
        val root = File(app.filesDir, "spaces/$id")
        var modelStarted = false
        var originalSort: FileSort? = null
        try {
            val folders = listOf("城市漫游", "读书笔记", "设计参考", "生活清单")
            for (name in folders) repository.create("", name, "folder")
            if (withRecent) {
                val folder = folders.first()
                val image = File(root, "$folder/城市速写.png")
                android.graphics.Bitmap.createBitmap(8, 8, android.graphics.Bitmap.Config.ARGB_8888).also { bitmap ->
                    image.outputStream().use { bitmap.compress(android.graphics.Bitmap.CompressFormat.PNG, 100, it) }
                    bitmap.recycle()
                }
                repository.rememberOpened("$folder/${image.name}")
                val paths = mutableListOf("$folder/${image.name}")
                for ((name, count) in listOf("十二月旅行手记" to 0, "街角的咖啡馆" to 12, "南京散步路线" to 0, "独立书店" to 18)) {
                    val path = repository.create(folder, name, if (count == 0) "markdown" else "eidos")
                    paths.add(path)
                    if (count == 0) repository.readText(path) else {
                        repeat(count) { index ->
                            val page = repository.loadEidos(path)
                            repository.mutate(page, null, mapOf(page.table!!.labelFieldId to "地点 $index"))
                        }
                        assertEquals(count, repository.loadEidos(path).rows.size)
                    }
                }
                NativeRuntime.close()
                val now = System.currentTimeMillis()
                for ((index, path) in paths.reversed().withIndex()) {
                    assertTrue(File(root, path).setLastModified(now - listOf(0L, 3600000L, 86400000L, 172800000L, 259200000L)[index]))
                }
                val tickets = repository.create(folder, "票根收藏", "folder")
                repeat(6) { File(root, "$tickets/$it.txt").writeText("票根") }
                for (hidden in listOf(".cache", "db-wal", "db-shm")) File(root, "$tickets/$hidden").createNewFile()
                assertTrue(File(root, tickets).setLastModified(now - 345600000L))
                assertEquals(6, repository.visibleChildCount(tickets))
                repository.rememberRecordCount(paths[2], 12)
                repository.rememberRecordCount(paths[4], 18)
                folders.forEachIndexed { index, path -> assertTrue(File(root, path).setLastModified(now - index * 1000L)) }
            } else for (name in listOf("独立书店", "南京散步路线", "街角的咖啡馆")) {
                val path = repository.create("", name, if (name == "南京散步路线") "markdown" else "eidos")
                val moment = Calendar.getInstance().apply {
                    set(Calendar.DAY_OF_MONTH, 18)
                    set(Calendar.HOUR_OF_DAY, when (name) { "独立书店" -> 10; "南京散步路线" -> 9; else -> 8 })
                    set(Calendar.MINUTE, 16)
                }
                assertTrue(File(app.filesDir, "spaces/$id/$path").setLastModified(moment.timeInMillis))
            }
            compose.runOnUiThread {
                model = EidosModel(app, repository, store)
                modelStarted = true
                if (withRecent) {
                    originalSort = model.state.value.fileSort
                    model.sortFiles(FileSort("modified", true))
                }
                compose.activity.setContent { EidosApp(model) }
            }
            compose.waitUntil(15000) { !model.state.value.busy && model.state.value.files.size == (if (withRecent) 4 else 7) }
            compose.onAllNodes(nav and hasClickAction()).assertCountEquals(2)
            install("calendar", "日历", "M3 5H21V21H3Z M3 10H21 M8 3V7 M16 3V7 M8 14H9 M14 14H15 M8 17H9")
            waitForTab("日历")
            compose.onAllNodes(nav and hasClickAction()).assertCountEquals(3)
            install("reader", "阅读", "M12 6V21 M2 4H8Q12 4 12 7Q12 4 16 4H22V18H16Q12 18 12 21Q12 18 8 18H2Z")
            waitForTab("阅读")
            compose.onAllNodes(nav and hasClickAction()).assertCountEquals(4)
            install("saved", "收藏", "M5 3H19V21L12 16L5 21Z")
            waitForTab(tr("更多"))
            assertTrue(store.navigationPages("other").isEmpty())
            compose.onNode(nav and hasText("阅读")).assertDoesNotExist()
            compose.onNode(nav and hasText("日历")).assertIsDisplayed()
            if (withRecent) {
                compose.onNodeWithText(tr("最近打开")).assertIsDisplayed()
                for (count in listOf(12, 18)) compose.onNodeWithText(tr("{0} 条记录", count), substring = true).assertIsDisplayed()
                capture("library-recent")
                compose.onNode(nav and hasText(tr("更多"))).performClick()
                capture("recent-overflow")
                compose.onNodeWithContentDescription(tr("关闭")).performClick()
                compose.onNodeWithText(folders.first()).performClick()
                compose.waitUntil(15000) { !model.state.value.busy && model.state.value.folder == folders.first() }
                compose.onNodeWithText("独立书店").assertIsDisplayed()
                compose.onNodeWithText("票根收藏").assertIsDisplayed()
                compose.onNodeWithText(tr("{0} 个项目", 6) + "   ·", substring = true).assertIsDisplayed()
                capture("recent-directory")
                val fab = compose.onNodeWithContentDescription(tr("新建"))
                val bounds = fab.fetchSemanticsNode().boundsInRoot
                fab.performClick()
                compose.onNodeWithText(tr("新建 .eidos 文件")).assertIsDisplayed()
                capture("create")
                compose.onNodeWithText(tr("新建 .eidos 文件")).performClick()
                compose.onNodeWithText(tr("保存到 {0}", folders.first())).assertIsDisplayed()
                capture("naming")
                compose.onNodeWithContentDescription(tr("关闭")).performClick()
                compose.onNodeWithText("独立书店").performTouchInput { longClick() }
                compose.onNodeWithText(tr("制作副本")).assertIsDisplayed()
                capture("actions")
                compose.onNodeWithText(tr("删除")).performClick()
                compose.onNodeWithText(tr("确认删除")).assertIsDisplayed()
                compose.onNodeWithText(tr("删除这份文件？")).assertIsDisplayed()
                compose.onNodeWithText("独立书店.eidos", substring = true).assertIsDisplayed()
                capture("delete")
                compose.onNodeWithText(tr("取消")).performClick()
                compose.onNodeWithText("独立书店").performTouchInput { longClick() }
                compose.onNodeWithText(tr("移动到…")).performClick()
                compose.onNodeWithContentDescription(tr("取消")).assertIsDisplayed()
                capture("move")
                compose.onNodeWithContentDescription(tr("取消")).performClick()

                val reader = """{"format":2,"manifest":{"apiVersion":1,"id":"test.markdown","name":"阅读模式",
                    "version":"1.0.0","requires":{"pluginApi":"3.0.0"},
                    "views":[{"id":"main","title":"阅读模式","kind":"file","access":"read","entry":"./main.js"}],
                    "placements":[{"location":"file/open","view":"main","extensions":[".md"]}]},
                    "modules":{"./main.js":"export default function mount() {}"}}"""
                GZIPOutputStream(input.outputStream()).use { it.write(reader.toByteArray()) }
                store.install(store.prepare(Uri.fromFile(input)), id, makeDefault = true)
                compose.onNodeWithText("南京散步路线").performTouchInput { longClick() }
                compose.onNodeWithText(tr("打开方式")).performClick()
                val checked = hasContentDescription(tr("已选择"))
                compose.onNode(hasText("阅读模式") and checked).assertIsDisplayed()
                capture("open-with")
                val restore = tr("为 {0} 文件恢复内置打开方式", ".md")
                compose.onNodeWithText(restore).performClick()
                compose.waitUntil(5000) { compose.onAllNodesWithText(restore).fetchSemanticsNodes().isEmpty() }
                compose.onNode(hasText(tr("内置打开方式")) and checked).assertIsDisplayed()
                compose.onNode(hasAnyAncestor(hasTestTag("file-actions-sheet")) and hasContentDescription(tr("返回"))).performClick()
                compose.onNodeWithText(tr("打开方式")).assertIsDisplayed()
                compose.onNodeWithContentDescription(tr("关闭")).performClick()
                compose.onNodeWithText("独立书店").performTouchInput { longClick() }
                compose.onNodeWithText(tr("制作副本")).performClick()
                compose.waitUntil(15000) {
                    !model.state.value.busy && model.state.value.files.any { it.name == "独立书店 (2).eidos" }
                }
                compose.waitForIdle()
                assertEquals(bounds, fab.fetchSemanticsNode().boundsInRoot)
                compose.onAllNodesWithText(tr("{0} 条记录", 18), substring = true).assertCountEquals(2)
                compose.onNode(nav and hasText("日历")).assertIsDisplayed()
                compose.onNode(nav and hasText(tr("更多"))).assertIsDisplayed()
                if (InstrumentationRegistry.getArguments().getString("captureLibrary") == "true")
                    android.os.SystemClock.sleep(2200)
                capture("duplicate-done")
                return@runBlocking
            }
            capture("library-plugins")
            compose.onNode(nav and hasText("日历")).performClick()
            compose.onNode(nav and hasText("日历")).assertIsSelected()
            calendarControl("下个月")
            compose.waitForIdle()
            tapCalendar("下个月")
            val next = Calendar.getInstance().apply { add(Calendar.MONTH, 1) }
            calendarControl("${next.get(Calendar.YEAR)} 年 ${next.get(Calendar.MONTH) + 1} 月")
            tapCalendar("上个月")
            val current = Calendar.getInstance()
            val month = current.get(Calendar.MONTH) + 1
            calendarControl("${current.get(Calendar.YEAR)} 年 $month 月")
            val first = current.apply { set(Calendar.DAY_OF_MONTH, 1) }
            val mondayOffset = (first.get(Calendar.DAY_OF_WEEK) + 5) % 7
            val dayIndex = mondayOffset + 17
            val rows = (mondayOffset + first.getActualMaximum(Calendar.DAY_OF_MONTH) + 6) / 7
            // Android WebView may expose only the first few dates through accessibility.
            // Locate the grid relative to the month controls, accounting for week count and density.
            val right = android.graphics.Rect().also { calendarControl("下个月").getBoundsInScreen(it) }
            tapCalendar("上个月") { rect, density ->
                val width = (right.right - rect.left) / 7f
                rect.offset((width * (dayIndex % 7 + 0.5f) - rect.width() / 2).toInt(),
                    ((87 + dayIndex / 7 * 45) * density).toInt())
            }
            compose.waitForIdle()
            capture("plugin-calendar")
            tapCalendar("上个月") { rect, density ->
                rect.offset((right.right - rect.right) / 2, ((159 + rows * 45) * density).toInt())
            }
            compose.waitUntil(15000) { !model.state.value.busy && model.state.value.webFile != null }
            assertEquals("独立书店.eidos", model.state.value.webFile!!.path)
            compose.runOnUiThread { model.leaveWebEditor() }
            compose.waitUntil(15000) { model.state.value.webFile == null }
            compose.onNodeWithContentDescription(tr("返回")).performClick()
            compose.onNode(nav and hasText(tr("资料"))).assertIsSelected()
            compose.onNode(nav and hasText(tr("更多"))).performClick()
            compose.onNodeWithText("阅读").assertIsDisplayed()
            capture("library-overflow")
            compose.onNodeWithText("阅读").performClick()
            compose.onNode(nav and hasText(tr("更多"))).assertIsSelected()
            compose.onNode(nav and hasText(tr("资料"))).performClick()
            compose.onNode(nav and hasText(tr("资料"))).assertIsSelected()
            install("project", "项目", "M3 5H10L12 8H21V20H3Z")
            store.setEnabled(id, store.installed(id).first { it.id == "test.project" }, false)
            compose.onNode(nav and hasText(tr("更多"))).performClick()
            compose.onNodeWithText(tr("插件管理")).performClick()
            compose.onNodeWithTag("library-navigation").assertDoesNotExist()
            compose.onNodeWithContentDescription(tr("启用 ") + "日历").assertIsOn()
            compose.onNodeWithContentDescription(tr("启用 ") + "项目").assertIsOff()
            capture("plugin-manager")
        } finally {
            compose.runOnUiThread {
                if (modelStarted) {
                    originalSort?.let(model::sortFiles)
                    compose.activity.setContent {}
                    model.viewModelScope.cancel()
                }
            }
            repository.close()
            input.delete()
            app.deleteSharedPreferences(id)
            app.deleteSharedPreferences("space-$id")
            File(app.filesDir, "$id-packages").deleteRecursively()
            File(app.filesDir, "spaces/$id").deleteRecursively()
        }
    }
}
