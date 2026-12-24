package space.eidos.android

import androidx.activity.compose.setContent
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.lifecycle.viewModelScope
import androidx.test.platform.app.InstrumentationRegistry
import java.io.File
import java.util.UUID
import kotlinx.coroutines.cancel
import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test

/** Covers ms-0,5-11: shared global settings, 管理空间, header sorting, grouped search
 * with type chips, and the deletion confirmation (cancel only — no real deletion). */
class LibrarySettingsNavigationTest {
    @get:Rule val compose = createAndroidComposeRule<MainActivity>()

    private fun capture(name: String) {
        val instrumentation = InstrumentationRegistry.getInstrumentation()
        if (InstrumentationRegistry.getArguments().getString("captureLibrarySettings") != "true") return
        compose.waitForIdle()
        android.os.SystemClock.sleep(600)
        val bitmap = instrumentation.uiAutomation.takeScreenshot()
        try {
            File(compose.activity.getExternalFilesDir(null), "$name.png").outputStream().use {
                bitmap.compress(android.graphics.Bitmap.CompressFormat.PNG, 100, it)
            }
        } finally { bitmap.recycle() }
    }

    @Test fun settingsManageSpaceSortSearchAndDeleteConfirmCancel(): Unit = runBlocking {
        val app = compose.activity.application
        val id = "library-settings-${UUID.randomUUID()}"
        val repository = SpaceRepository(app, id)
        val prefs = app.getSharedPreferences("file-browser", 0)
        val originalBy = prefs.getString("sort-by", null)
        val originalDirection = if (prefs.contains("sort-descending")) prefs.getBoolean("sort-descending", false) else null
        lateinit var model: EidosModel
        try {
            // Fixtures: records + markdown + a plain file, all matching the query below.
            val tablePath = repository.create("", "独立书店", "eidos")
            val page = repository.loadEidos(tablePath)
            val label = checkNotNull(page.table).labelFieldId
            for (title in listOf("先锋书店", "山外书店")) {
                repository.mutate(repository.loadEidos(tablePath), null, mapOf(label to title))
            }
            val markdown = repository.create("", "南京散步路线", "markdown")
            repository.saveText(repository.readText(markdown).copy(text = "途经先锋书店"))
            val plain = File(app.filesDir, "spaces/$id/书店地图.txt")
            plain.writeText("城市漫游地图")
            repository.create("", "B 文件夹", "folder")
            repository.create("", "A 文件夹", "folder")

            compose.runOnUiThread {
                model = EidosModel(app, repository)
                compose.activity.setContent { EidosApp(model) }
            }
            compose.waitUntil(15000) { !model.state.value.busy }
            capture("ms-0-library")

            // No scan affordance on the library search box (ms-0); scan stays in the
            // space picker and on the Sync tab.
            compose.onNodeWithContentDescription(tr("扫码打开 Space")).assertDoesNotExist()

            // Global settings from the library gear (ms-5): no 排序 row any more.
            compose.onNodeWithContentDescription(tr("设置")).performClick()
            compose.onNodeWithText(tr("设置")).assertIsDisplayed()
            // Old borderless layout: no self-jumping gear on the settings page,
            // dark group headings, and no sync-status detail beside 同步.
            compose.onNodeWithContentDescription(tr("设置")).assertDoesNotExist()
            compose.onNodeWithText(tr("当前空间")).assertIsDisplayed()
            compose.onNodeWithText(tr("偏好")).assertIsDisplayed()
            compose.onNodeWithText(tr("数据")).assertIsDisplayed()
            compose.onNodeWithText(tr("管理空间")).assertIsDisplayed()
            compose.onNodeWithText(tr("导出当前目录")).assertIsDisplayed()
            compose.onNodeWithText(tr("正在同步")).assertDoesNotExist()
            compose.onNodeWithText(tr("已连接")).assertDoesNotExist()
            compose.onNodeWithText(tr("正在读取状态")).assertDoesNotExist()
            compose.onNodeWithText(tr("排序")).assertDoesNotExist()
            capture("ms-5-settings")

            // 管理空间 (ms-8): switch space / sync / local versions + standard danger row.
            compose.onNodeWithText(tr("管理空间")).performClick()
            compose.onNodeWithText(tr("切换空间")).assertIsDisplayed()
            compose.onNodeWithText(tr("同步")).assertIsDisplayed()
            compose.onNodeWithText(tr("本地版本")).assertIsDisplayed()
            compose.onNodeWithText(tr("删除本机数据")).assertIsDisplayed()
            capture("ms-8-manage-space")

            // Deletion confirmation (ms-9): cancel only, nothing is deleted.
            val spacesBefore = SpaceCatalog(app).spaces().map { it.id }
            compose.onNodeWithText(tr("删除本机数据")).performClick()
            compose.onNodeWithText(tr("删除「{0}」的本机数据？", model.state.value.spaceName)).assertIsDisplayed()
            compose.onNodeWithText(tr("验证身份并删除")).assertIsDisplayed()
            capture("ms-9-delete-confirm")
            compose.onNodeWithText(tr("取消")).performClick()
            compose.waitForIdle()
            assertEquals(spacesBefore, SpaceCatalog(app).spaces().map { it.id })
            assertTrue(File(app.filesDir, "spaces/$id/书店地图.txt").exists())

            // Back returns to settings, then out to the library.
            compose.onNodeWithContentDescription(tr("返回")).performClick()
            compose.onNodeWithText(tr("管理空间")).assertIsDisplayed()
            compose.onNodeWithContentDescription(tr("返回")).performClick()
            compose.onNodeWithText(tr("搜索资料与记录")).assertIsDisplayed()

            // Same global settings reachable from the Sync tab gear (ms-1 -> ms-5).
            compose.onNodeWithText(tr("同步")).performClick()
            compose.waitUntil(15000) { model.state.value.tab == MainTab.Sync }
            compose.onNodeWithContentDescription(tr("设置")).performClick()
            compose.onNodeWithText(tr("管理空间")).assertIsDisplayed()
            compose.onNodeWithContentDescription(tr("返回")).performClick()
            compose.waitUntil(15000) { model.state.value.tab == MainTab.Sync }
            compose.onNodeWithText(tr("资料")).performClick()
            compose.waitUntil(15000) { model.state.value.tab == MainTab.Files && !model.state.value.busy }

            // Contextual sorting lives at the list header (ms-6/7).
            compose.onAllNodesWithTag("sort-button").onLast().performClick()
            compose.onNodeWithText(tr("排序方式")).assertIsDisplayed()
            compose.onNodeWithText(tr("完成")).assertIsDisplayed()
            capture("ms-7-sort-sheet")
            compose.onNodeWithText(tr("名称")).performClick()
            compose.onNodeWithText(tr("完成")).performClick()
            compose.waitForIdle()
            assertEquals("name", model.state.value.fileSort.by)
            compose.onAllNodesWithTag("sort-button").onLast().assertTextContains(tr("名称"), substring = true)
            capture("ms-6-sorted")

            // Search: cancel/clear + type chips matching actual results, grouped (ms-10/11).
            compose.onNodeWithContentDescription(tr("搜索")).performClick()
            compose.onNodeWithTag("global-search-field").performTextInput("书店")
            compose.waitUntil(15000) {
                !model.state.value.searching && model.state.value.matches.isNotEmpty()
            }
            compose.onNodeWithText(tr("取消")).assertIsDisplayed()
            compose.onNodeWithText(tr("全部")).assertIsDisplayed()
            fun result(text: String) = compose.onNode(hasText(text, substring = true) and hasAnyAncestor(hasTestTag("global-search-sheet")))
            compose.onNode(hasText(tr("文件")) and hasAnyAncestor(hasTestTag("global-search-sheet"))).assertIsDisplayed()
            capture("ms-10-search")
            compose.onNodeWithTag("global-search-field").performImeAction()
            compose.waitForIdle()
            compose.onNodeWithText(tr("记录 · {0}", 2)).assertIsDisplayed()
            compose.onNodeWithText(tr("Markdown · {0}", 1)).assertIsDisplayed()
            compose.onNodeWithText(tr("文件 · {0}", 2)).assertIsDisplayed()
            // Filtering by 记录 hides the other groups; switching back restores them.
            compose.onNodeWithText(tr("记录")).performClick()
            compose.waitForIdle()
            result("先锋书店").assertIsDisplayed()
            result("南京散步路线").assertDoesNotExist()
            compose.onNodeWithText(tr("全部")).performClick()
            result("南京散步路线").assertIsDisplayed()
            capture("ms-11-search-all")
            // Clear empties the query and the results.
            compose.onNodeWithContentDescription(tr("清空搜索")).performClick()
            compose.waitUntil(15000) { model.state.value.search.isBlank() && model.state.value.matches.isEmpty() }
            // Cancel leaves search and returns to the library.
            compose.onNodeWithText(tr("取消")).performClick()
            compose.waitUntil(5000) { compose.onAllNodesWithTag("global-search-sheet").fetchSemanticsNodes().isEmpty() }
            compose.onNodeWithText(tr("搜索资料与记录")).assertIsDisplayed()
        } finally {
            compose.runOnUiThread { compose.activity.setContent {}; model.viewModelScope.cancel() }
            prefs.edit().putString("sort-by", originalBy).also {
                if (originalDirection == null) it.remove("sort-descending") else it.putBoolean("sort-descending", originalDirection)
            }.commit()
            repository.close()
            app.deleteSharedPreferences("space-$id")
            File(app.filesDir, "spaces/$id").deleteRecursively()
        }
    }
}
