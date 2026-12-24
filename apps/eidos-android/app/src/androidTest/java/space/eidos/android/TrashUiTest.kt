package space.eidos.android

import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.webkit.WebView
import java.util.concurrent.atomic.AtomicBoolean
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

/**
 * Whole-file trash UI against a UUID-isolated local Space fixture. No network, no
 * real Space files or settings are touched: every file is created in
 * `spaces/<uuid>` and removed in `finally`, and the only deletions go through the
 * trash UI under test. Screenshots land in `cacheDir/trash-*.png`.
 */
class TrashUiTest {
    @get:Rule val compose = createAndroidComposeRule<MainActivity>()

    private fun awaitDiary() {
        fun findWeb(view: View): WebView? {
            if (view is WebView && view.isShown) return view
            if (view is ViewGroup) {
                for (i in 0 until view.childCount) findWeb(view.getChildAt(i))?.let { return it }
            }
            return null
        }
        val visible = AtomicBoolean(false)
        compose.waitUntil(30_000) {
            compose.runOnUiThread {
                findWeb(compose.activity.window.decorView)?.evaluateJavascript(
                    """!!document.querySelector('.mobile-view-switcher') &&
                        ['五台山散步','整理书房'].every(t => document.body.textContent.includes(t))""",
                ) { if (it == "true") visible.set(true) }
            }
            visible.get()
        }
    }

    private fun capture(app: android.app.Application, name: String) {
        compose.waitForIdle()
        android.os.SystemClock.sleep(400)
        val bitmap = checkNotNull(
            InstrumentationRegistry.getInstrumentation().uiAutomation.takeScreenshot()
        ) { "screenshot unavailable for $name" }
        val file = File(app.cacheDir, "trash-$name.png")
        try {
            file.outputStream().use { bitmap.compress(android.graphics.Bitmap.CompressFormat.PNG, 100, it) }
        } finally {
            bitmap.recycle()
        }
        assertTrue("screenshot $name missing", file.exists() && file.length() > 0)
    }

    private fun EidosModel.awaitIdle() =
        compose.waitUntil(20_000) { !state.value.busy && !state.value.peerBusy }

    private fun openTrashFromSettings() {
        compose.onNodeWithContentDescription(tr("设置")).performClick()
        compose.onNodeWithText(tr("回收站")).performScrollTo().performClick()
        compose.waitUntil(15_000) {
            compose.onAllNodesWithText(tr("回收站是空的")).fetchSemanticsNodes().isNotEmpty() ||
                compose.onAllNodesWithTag("trash-list").fetchSemanticsNodes().isNotEmpty()
        }
    }

    @Test fun emptyTrashShowsEmptyStateAndBackReturnsToSettingsThenLibrary(): Unit = runBlocking {
        val app = compose.activity.application
        val id = "trash-empty-${UUID.randomUUID()}"
        val repository = SpaceRepository(app, id)
        var model: EidosModel? = null
        try {
            repository.create("", "留存笔记", "markdown")
            compose.runOnUiThread {
                compose.activity.window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
                val instance = EidosModel(app, repository)
                model = instance
                compose.activity.setContent { EidosApp(instance) }
            }
            model!!.awaitIdle()
            compose.onNodeWithContentDescription(tr("设置")).performClick()
            compose.onNodeWithText(tr("回收站")).performClick()
            compose.onNodeWithText(tr("回收站是空的")).assertIsDisplayed()
            capture(app, "9-empty")
            compose.onNodeWithContentDescription(tr("返回")).performClick()
            compose.onNodeWithText(tr("管理空间")).assertIsDisplayed()
            compose.onNodeWithContentDescription(tr("返回")).performClick()
            compose.onNodeWithText(tr("留存笔记")).assertIsDisplayed()
            assertTrue(repository.files("").any { it.name == "留存笔记.md" })
        } finally {
            compose.runOnUiThread { compose.activity.setContent {}; model?.viewModelScope?.cancel() }
            repository.close()
            File(app.filesDir, "spaces/$id").deleteRecursively()
            File(app.filesDir, "trash-$id").deleteRecursively()
            app.deleteSharedPreferences("space-$id")
        }
    }

    @Test fun trashUndoConflictRestoreAndPermanentDelete(): Unit = runBlocking {
        val app = compose.activity.application
        val id = "trash-ui-${UUID.randomUUID()}"
        val repository = SpaceRepository(app, id)
        val root = File(app.filesDir, "spaces/$id")
        var model: EidosModel? = null
        try {
            // Fixture: a .eidos file with two offline records, plus a markdown survivor.
            val diary = repository.create("", "日记", "eidos")
            val page = repository.loadEidos(diary)
            val label = checkNotNull(page.table).labelFieldId
            for (title in listOf("五台山散步", "整理书房")) {
                repository.mutate(repository.loadEidos(diary), null, mapOf(label to title))
            }
            val survivor = repository.create("", "南京散步路线", "markdown")
            val marker = "离线标记-${UUID.randomUUID()}"
            repository.saveText(repository.readText(survivor).copy(text = marker))

            compose.runOnUiThread {
                compose.activity.window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
                val instance = EidosModel(app, repository)
                model = instance
                compose.activity.setContent { EidosApp(instance) }
            }
            val active = model!!
            active.awaitIdle()
            capture(app, "0-before")

            // 1) Delete the whole .eidos file from the library list.
            compose.onNodeWithText("日记").performTouchInput { longClick() }
            compose.onNodeWithText(tr("删除")).performClick()
            compose.onNodeWithText(tr("将整个文件移入回收站？")).assertIsDisplayed()
            compose.onNode(hasText(tr("只想删除一条记录"), substring = true)).assertIsDisplayed()
            capture(app, "1-confirm")
            compose.onNodeWithText(tr("移入回收站")).performClick()
            compose.waitUntil(20_000) { !active.state.value.busy && active.state.value.lastTrashed != null }
            assertFalse(File(root, diary).exists())
            assertEquals(diary, active.state.value.lastTrashed!!.path)

            // 2) Undo bar: undo restores the file in place with its records intact.
            compose.onNode(hasTestTag("trash-undo-bar")).assertIsDisplayed()
            compose.onNodeWithText(tr("已移入回收站")).assertIsDisplayed()
            capture(app, "2-undone")
            compose.onNodeWithText(tr("撤销")).performClick()
            compose.waitUntil(20_000) { !active.state.value.busy && active.state.value.restoredFile != null }
            val restoredPath = active.state.value.restoredFile!!.path
            assertEquals(diary, restoredPath)
            assertTrue(File(root, restoredPath).exists())
            val restoredTitles = repository.loadEidos(restoredPath).rows
                .map { it.values[label]?.toString() }
            assertTrue(restoredTitles.containsAll(listOf("五台山散步", "整理书房")))
            compose.onNodeWithText(tr("已恢复至原位置")).assertIsDisplayed()
            capture(app, "6-restored")
            // Open the restored file: the banner offers 打开, and the editor shows the records.
            compose.onNodeWithText(tr("打开")).performClick()
            compose.waitUntil(20_000) { active.state.value.webFile?.path == restoredPath }
            awaitDiary()
            capture(app, "7-opened")
            compose.waitUntil(20_000) { !active.state.value.busy }
            compose.runOnUiThread { active.leaveWebEditor() }
            compose.waitUntil(20_000) { active.state.value.webFile == null && !active.state.value.busy }

            // 3) Trash it again, then create a different file with the same name.
            compose.onNodeWithText("日记").performTouchInput { longClick() }
            compose.onNodeWithText(tr("删除")).performClick()
            compose.onNodeWithText(tr("移入回收站")).performClick()
            compose.waitUntil(20_000) { !active.state.value.busy && active.state.value.lastTrashed != null }
            val existing = repository.create("", "日记", "eidos")
            val existingLabel = checkNotNull(repository.loadEidos(existing).table).labelFieldId
            repository.mutate(repository.loadEidos(existing), null, mapOf(existingLabel to "现有文件记录"))
            val existingBytes = File(root, existing).readBytes()

            // 4) Restore from trash: the name collision must keep both files.
            compose.onNodeWithText(tr("回收站")).performClick()
            compose.waitUntil(20_000) { active.state.value.trashEntries.size == 1 }
            compose.onNodeWithText("日记.eidos").assertIsDisplayed()
            capture(app, "list")
            compose.onNodeWithText("日记.eidos").performClick()
            compose.onNodeWithText(tr("恢复至原位置")).assertIsDisplayed()
            compose.onNodeWithText(tr("原位置")).assertIsDisplayed()
            capture(app, "4-detail")
            compose.onNodeWithText(tr("恢复至原位置")).performClick()
            compose.waitUntil(20_000) { !active.state.value.busy && active.state.value.trashConflict != null }
            compose.onNodeWithText(tr("原位置已有同名文件")).assertIsDisplayed()
            compose.onNodeWithText("日记（恢复）.eidos").assertIsDisplayed()
            capture(app, "5-conflict")
            compose.onNodeWithText(tr("保留两份并恢复")).performClick()
            compose.waitUntil(20_000) {
                !active.state.value.busy && active.state.value.trashConflict == null &&
                    active.state.value.restoredFile != null
            }
            val keptPath = active.state.value.restoredFile!!.path
            assertNotEquals(existing, keptPath)
            assertArrayEquals(existingBytes, File(root, existing).readBytes())
            val keptTitles = repository.loadEidos(keptPath).rows.map { it.values[label]?.toString() }
            assertTrue(keptTitles.containsAll(listOf("五台山散步", "整理书房")))
            val existingTitles = repository.loadEidos(existing).rows.map { it.values[existingLabel]?.toString() }
            assertEquals(listOf("现有文件记录"), existingTitles)
            compose.onNodeWithText(tr("已恢复至原位置")).assertIsDisplayed()
            capture(app, "6-restored-conflict")
            compose.onNodeWithText(tr("打开")).performClick()
            compose.waitUntil(20_000) { active.state.value.webFile?.path == keptPath }
            awaitDiary()
            capture(app, "7-kept")
            compose.waitUntil(20_000) { !active.state.value.busy }
            compose.runOnUiThread { active.leaveWebEditor() }
            compose.waitUntil(20_000) { active.state.value.webFile == null && !active.state.value.busy }

            // 5) Trash the markdown survivor and permanently delete only that sample.
            compose.onNodeWithText("南京散步路线").performTouchInput { longClick() }
            compose.onNodeWithText(tr("删除")).performClick()
            compose.onNodeWithText(tr("移入回收站")).performClick()
            compose.waitUntil(20_000) { !active.state.value.busy && active.state.value.lastTrashed != null }
            assertFalse(File(root, survivor).exists())
            openTrashFromSettings()
            compose.waitUntil(20_000) { active.state.value.trashEntries.size == 1 }
            compose.onNodeWithText("南京散步路线.md").performClick()
            compose.onNodeWithText(tr("永久删除…")).performClick()
            compose.onNodeWithText(tr("永久删除「{0}」？", "南京散步路线.md")).assertIsDisplayed()
            compose.onNodeWithText(tr("恢复至原位置")).assertDoesNotExist()
            capture(app, "8-perm")
            compose.onNodeWithText(tr("永久删除")).performClick()
            compose.waitUntil(20_000) { !active.state.value.busy && active.state.value.trashEntries.isEmpty() }
            compose.onNodeWithText(tr("回收站是空的")).assertIsDisplayed()
            capture(app, "9-empty-after-perm")
            assertFalse(File(root, survivor).exists())
            val trashRoot = File(app.filesDir, "trash-$id")
            val payloads = trashRoot.walkTopDown().filter { it.name == "payload" }.toList()
            assertTrue("permanently deleted sample still in trash payloads", payloads.isEmpty())
            // The kept restored copy and the pre-existing file are untouched.
            assertTrue(File(root, keptPath).exists())
            assertTrue(File(root, existing).exists())
        } finally {
            compose.runOnUiThread { compose.activity.setContent {}; model?.viewModelScope?.cancel() }
            repository.close()
            root.deleteRecursively()
            File(app.filesDir, "trash-$id").deleteRecursively()
            app.deleteSharedPreferences("space-$id")
        }
    }
}
