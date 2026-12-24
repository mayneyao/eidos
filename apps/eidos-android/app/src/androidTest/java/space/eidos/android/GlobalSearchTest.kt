package space.eidos.android

import androidx.activity.compose.setContent
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.unit.dp
import androidx.lifecycle.viewModelScope
import java.io.File
import java.util.UUID
import kotlinx.coroutines.*
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test

class GlobalSearchTest {
    @get:Rule val compose = createAndroidComposeRule<MainActivity>()

    private fun web(view: android.view.View): android.webkit.WebView? {
        if (view is android.webkit.WebView) return view
        if (view is android.view.ViewGroup)
            for (i in 0 until view.childCount) web(view.getChildAt(i))?.let { return it }
        return null
    }

    private fun verifyRecord(title: String) {
        var opened = false
        compose.waitUntil(20_000) {
            compose.runOnUiThread {
                web(compose.activity.window.decorView)?.evaluateJavascript(
                    "document.querySelector('[data-mobile-record-page] h1 textarea')?.value === '$title'"
                ) { opened = it == "true" }
            }
            opened
        }
    }

    @Test
    fun sameTableMatchesOpenTheChosenRecord(): Unit = runBlocking {
        val app = compose.activity.application
        val id = "global-directory-${UUID.randomUUID()}"
        val repository = SpaceRepository(app, id)
        val root = File(app.filesDir, "spaces/$id")
        var model: EidosModel? = null
        try {
            val dir = repository.create("", "城市漫游", "folder")
            val path = repository.create(dir, "独立书店", "eidos")
            val page = repository.loadEidos(path)
            val label = checkNotNull(page.table).labelFieldId
            val titles = listOf("先锋书店", "山外书店", "方所书店")
            for (name in titles) {
                repository.mutate(repository.loadEidos(path), null, mapOf(label to name))
            }
            val before = File(root,path).readBytes()
            val matches = repository.search("书店").matches
            assertEquals(4, matches.size)
            assertEquals(4, matches.map { it.key }.distinct().size)
            assertEquals(titles.toSet(), matches.mapNotNull { it.preview }.toSet())
            assertArrayEquals(before, File(root,path).readBytes())
            compose.runOnUiThread {
                val instance = EidosModel(app,repository)
                model = instance
                compose.activity.setContent { EidosApp(instance) }
            }
            compose.waitUntil(15000) { model?.state?.value?.busy == false }
            compose.onNodeWithContentDescription("搜索").performClick()
            compose.onNodeWithText("搜索文件、Markdown 和数据记录").performTextInput("书店")
            compose.onNodeWithText("书店").performImeAction()
            compose.waitUntil(15000) { model?.state?.value?.matches?.size == 4 }
            compose.waitForIdle()
            val automation = androidx.test.platform.app.InstrumentationRegistry.getInstrumentation().uiAutomation
            val bitmap = automation.takeScreenshot()
            File(app.getExternalFilesDir(null),"library-search.png").outputStream().use { bitmap.compress(android.graphics.Bitmap.CompressFormat.PNG,100,it) }
            bitmap.recycle()
            compose.onNodeWithText("山外书店").performClick()
            verifyRecord("山外书店")
            assertEquals(matches.first { it.preview == "山外书店" }.rowId,model!!.state.value.webRowId)
        } finally {
            compose.runOnUiThread {
                compose.activity.setContent {}
                model?.viewModelScope?.cancel()
            }
            runBlocking { repository.close() }
            root.deleteRecursively()
        }
    }

    @Test
    fun searchesRecordContentsWithoutWritingAndOpensMatchingTable(): Unit = runBlocking {
        val app = compose.activity.application
        val id = "global-${UUID.randomUUID()}"
        val repository = SpaceRepository(app, id)
        val path = repository.create("", "资料", "eidos")
        val page = repository.loadEidos(path)
        val label = checkNotNull(page.table).labelFieldId
        val notes = page.fields.first { it.name == "笔记" }.id
        repository.mutate(page, null, mapOf(label to "原生搜索结果", notes to "needle-远足资料"))
        val markdown = repository.create("", "手记", "markdown")
        repository.saveText(repository.readText(markdown).copy(text = "needle-路线规划"))
        val root = File(app.filesDir, "spaces/$id")
        File(root, "broken.eidos").writeText("not SQLite")
        val before = File(root, path).readBytes()
        var model: EidosModel? = null
        try {
            val results = repository.search("needle")
            assertEquals(setOf(path, markdown), results.matches.map { it.file.path }.toSet())
            assertEquals(listOf("broken.eidos"), results.skipped)
            assertEquals("原生搜索结果", results.matches.first { it.tableId != null }.preview)
            assertArrayEquals(before, File(root, path).readBytes())
            compose.runOnUiThread {
                val isolated = EidosModel(app, repository)
                model = isolated
                compose.activity.setContent { EidosApp(isolated) }
            }
            compose.waitUntil(15_000) { model?.state?.value?.busy == false }
            compose.onNodeWithContentDescription("搜索").performClick()
            compose
                .onNodeWithTag("global-search-sheet")
                .assertIsDisplayed()
                .assertHeightIsAtLeast(200.dp)
            assertEquals(MainTab.Files, model!!.state.value.tab)
            compose.onNodeWithText("搜索文件、Markdown 和数据记录").performTextInput("needle")
            compose.waitUntil(60_000) { model?.state?.value?.searching == false }
            assertEquals("needle", model!!.state.value.search)
            assertNull(model!!.state.value.error)
            assertEquals(2, model!!.state.value.matches.size)
            compose.onNodeWithText("原生搜索结果").performClick()
            compose.waitUntil(15_000) {
                model?.state?.value?.webQuery == "needle" && model?.state?.value?.busy == false
            }
            assertEquals(page.table.id, model!!.state.value.webTableId)
            assertEquals("needle", model!!.state.value.webQuery)
            verifyRecord("原生搜索结果")
            compose.runOnUiThread { compose.activity.onBackPressedDispatcher.onBackPressed() }
            compose.waitUntil(15000) { compose.onAllNodesWithContentDescription("返回文件").fetchSemanticsNodes().isNotEmpty() }
            compose.onNodeWithContentDescription("返回文件").performClick()
            compose.waitUntil(15_000) {
                model?.state?.value?.webFile == null && model?.state?.value?.busy == false
            }
            compose.onNodeWithText("搜索文件、Markdown 和数据记录").assertDoesNotExist()
            compose.onNodeWithContentDescription("搜索").performClick()
            compose.onNodeWithText("needle").assertExists()
            compose.onNodeWithContentDescription("清空搜索").performClick()
            compose.waitUntil(15_000) { model?.state?.value?.searching == false }
            compose.onNodeWithText("搜索当前 Space").assertIsDisplayed()
            compose.onNodeWithContentDescription("清空搜索").assertDoesNotExist()
            compose.onNodeWithText("搜索文件、Markdown 和数据记录").performTextInput("no-matching-result")
            compose.waitUntil(15_000) { model?.state?.value?.searching == false }
            compose.onNodeWithText("没有找到资料").assertIsDisplayed()
            compose.onNodeWithText("no-matching-result").performImeAction()
            compose.onNodeWithText("no-matching-result").assertExists()
            compose.onNodeWithTag("global-search-sheet").assertIsDisplayed()
            compose.onNodeWithText("清空搜索").performScrollTo().performClick()
            compose.waitUntil(15_000) { model?.state?.value?.searching == false }
            compose.onNodeWithText("搜索当前 Space").assertIsDisplayed()
            compose.onNodeWithText("搜索文件、Markdown 和数据记录").performTextInput("needle")
            compose.waitUntil(15_000) { model?.state?.value?.searching == false }
            compose
                .onNode(hasText("手记.md") and hasAnyAncestor(hasTestTag("global-search-sheet")))
                .performTouchInput { longClick() }
            compose
                .onNodeWithTag("file-actions-sheet")
                .assertIsDisplayed()
                .assertHeightIsAtLeast(200.dp)
            compose
                .onNode(hasText("收藏") and hasAnyAncestor(hasTestTag("file-actions-sheet")))
                .performClick()
            compose.onNodeWithTag("file-actions-sheet").assertDoesNotExist()
            compose.onNodeWithText("needle").assertExists()
        } finally {
            compose.runOnUiThread { model?.viewModelScope?.cancel() }
            root.deleteRecursively()
        }
    }
}
