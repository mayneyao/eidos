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

class FileHistoryTest {
    @get:Rule val compose = createAndroidComposeRule<MainActivity>()

    @Test
    fun historyIsScopedToThePathAndReadsWithoutRestoring(): Unit = runBlocking {
        val app = compose.activity.application
        val id = "file-history-${UUID.randomUUID()}"
        val repo = SpaceRepository(app, id)
        val root = File(app.filesDir, "spaces/$id")
        var model: EidosModel? = null
        try {
            val path = repo.create("", "南京散步路线", "markdown")
            assertTrue(repo.fileVersions(path, null).items.isEmpty())
            val file = File(root, path)
            file.writeText("第一稿")
            repo.checkpoint()
            File(root, "其他.md").writeText("另一份笔记")
            repo.checkpoint()
            file.writeText("第二稿")
            repo.checkpoint()
            file.writeText("第三稿")
            repo.checkpoint()
            val history = repo.fileVersions(path, null)
            assertEquals(3, history.items.size)
            assertNull(history.cursor)
            assertEquals(listOf("第三稿", "第二稿", "第一稿"), history.items.map { repo.versionText(path, it.id) })
            compose.runOnUiThread {
                val instance = EidosModel(app, repo)
                model = instance
                compose.activity.setContent { EidosApp(instance) }
            }
            compose.waitUntil(15000) { model?.state?.value?.busy == false }
            compose.onNodeWithText("南京散步路线").performTouchInput { longClick() }
            compose.onNodeWithText("发布").assertDoesNotExist()
            compose.onNodeWithText("导出").performScrollTo().assertIsDisplayed()
            compose.onNodeWithText("历史版本").performClick()
            compose.waitUntil(15000) { compose.onAllNodesWithText("最新版本").fetchSemanticsNodes().size == 1 }
            compose.onNodeWithText("今天").assertIsDisplayed()
            compose.waitForIdle()
            val bitmap = InstrumentationRegistry.getInstrumentation().uiAutomation.takeScreenshot()
            File(app.getExternalFilesDir(null), "file-history.png").outputStream().use {
                bitmap.compress(android.graphics.Bitmap.CompressFormat.PNG, 100, it)
            }
            bitmap.recycle()
            compose.onAllNodesWithText(history.items[1].title())[1].performClick()
            compose.waitUntil(10000) { compose.onAllNodesWithText("第二稿").fetchSemanticsNodes().isNotEmpty() }
            compose.onNodeWithContentDescription("关闭").performClick()
            compose.onNodeWithContentDescription("关闭历史版本").performClick()
            compose.onNodeWithText("南京散步路线").assertIsDisplayed()
            assertEquals("第三稿", file.readText())
            assertEquals(history, repo.fileVersions(path, null))
        } finally {
            compose.runOnUiThread { compose.activity.setContent {}; model?.viewModelScope?.cancel() }
            repo.close()
            root.deleteRecursively()
        }
    }
}
