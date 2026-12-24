package space.eidos.android

import androidx.activity.compose.setContent
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.lifecycle.viewModelScope
import java.io.File
import java.util.UUID
import kotlinx.coroutines.cancel
import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test

class FileBrowserSortTest {
    @get:Rule val compose = createAndroidComposeRule<MainActivity>()

    @Test
    fun creationAllowsNamedAndUniqueUntitledEntries() = runBlocking {
        val app = compose.activity.application
        val id = "untitled-${UUID.randomUUID()}"
        val repository = SpaceRepository(app, id)
        assertEquals("Untitled.md", repository.createUntitled("", "markdown"))
        assertEquals("Untitled 2.md", repository.createUntitled("", "markdown"))
        assertEquals("Untitled.eidos", repository.createUntitled("", "eidos"))
        assertEquals("Untitled 2.eidos", repository.createUntitled("", "eidos"))
        assertEquals("Untitled", repository.createUntitled("", "folder"))
        repository.setFavorite(Favorite("Untitled.md", "Untitled.md"), true)
        assertEquals("Named.md", repository.rename("Untitled.md", "Named.md"))
        assertEquals("Named.md", repository.favorites().first().path)
        assertEquals("", repository.readText("Named.md").text)
        assertTrue(runCatching { repository.rename("Named.md", "Untitled 2.md") }.isFailure)
        lateinit var model: EidosModel
        try {
            compose.runOnUiThread {
                model = EidosModel(app, repository)
                compose.activity.setContent { EidosApp(model) }
            }
            compose.waitUntil(15000) { !model.state.value.busy }
            compose.onNodeWithContentDescription("新建").performClick()
            compose.onNodeWithText("名称").assertDoesNotExist()
            compose.onNodeWithText("新建文件夹").performClick()
            compose.onNodeWithText("文件夹名称").assertIsDisplayed()
            compose.onNodeWithText("创建").performClick()
            compose.waitUntil(5000) {
                model.state.value.folder == "Untitled 2" && !model.state.value.busy
            }
            compose.onNodeWithContentDescription("新建").performClick()
            compose.onNodeWithText("新建笔记").performClick()
            compose.onNodeWithText("文件名称").performTextInput("笔记 A")
            compose.onNodeWithText("创建").performClick()
            compose.waitUntil(15000) {
                !model.state.value.busy &&
                    (model.state.value.webFile?.path == "Untitled 2/笔记 A.md")
            }
            assertEquals("", repository.readText("Untitled 2/笔记 A.md").text)
        } finally {
            compose.runOnUiThread {
                compose.activity.setContent {}
                model.viewModelScope.cancel()
            }
            repository.close()
            File(app.filesDir, "spaces/$id").deleteRecursively()
        }
    }

    @Test
    fun favoritesKeepFileMenusAndFolderNavigation() = runBlocking {
        val app = compose.activity.application
        val id = "favorite-row-${UUID.randomUUID()}"
        val repository = SpaceRepository(app, id)
        repository.create("", "Note", "markdown")
        repository.create("", "Folder", "folder")
        repository.setFavorite(Favorite("Note.md", "Note.md"), true)
        repository.setFavorite(Favorite("Folder", "Folder"), true)
        lateinit var model: EidosModel
        try {
            compose.runOnUiThread {
                model = EidosModel(app, repository)
                compose.activity.setContent { EidosApp(model) }
            }
            compose.waitUntil(15000) {
                !model.state.value.busy && model.state.value.favoriteFiles.size == 2
            }
            assertTrue(model.state.value.favoriteFiles.getValue("Folder").directory)
            compose.onNodeWithText("收藏").performClick()
            compose.onAllNodesWithText("资料").assertCountEquals(1)
            compose.onNodeWithContentDescription("取消收藏 Note.md").assertDoesNotExist()
            compose.onAllNodesWithContentDescription("更多 Note.md")[0].performClick()
            compose.onNodeWithText("导出").assertIsDisplayed()
            compose.onNodeWithText("取消收藏").performClick()
            compose.waitUntil(15_000) { !model.state.value.busy && model.state.value.favorites.none { it.path == "Note.md" } }
            assertTrue(repository.file("Note.md").markdown)
            compose.onAllNodesWithText("Folder")[0].performClick()
            compose.waitUntil(15_000) {
                model.state.value.folder == "Folder" && !model.state.value.busy
            }
        } finally {
            compose.runOnUiThread {
                compose.activity.setContent {}
                model.viewModelScope.cancel()
            }
            repository.close()
            File(app.filesDir, "spaces/$id").deleteRecursively()
        }
    }

    @Test
    fun libraryCountSurvivesReopenAndExpiresOnFileChange() = runBlocking {
        val app = compose.activity.application
        val id = "counts-${UUID.randomUUID()}"
        val repository = SpaceRepository(app, id)
        val root = File(app.filesDir, "spaces/$id")
        try {
            val path = repository.create("", "Table", "eidos")
            repository.close()
            repository.rememberRecordCount(path, 6)
            val reopened = SpaceRepository(app, id)
            try {
                assertEquals(6, reopened.file(path).recordCount)
                val wal = File(root, "$path-wal")
                wal.writeText("pending")
                assertNull(reopened.file(path).recordCount)
                wal.delete()
                val file = File(root, path)
                assertTrue(file.setLastModified(file.lastModified() - 2000))
                assertNull(reopened.file(path).recordCount)
            } finally { reopened.close() }
        } finally {
            app.deleteSharedPreferences("space-$id")
            root.deleteRecursively()
        }
    }

    @Test
    fun allFoldersOpensDestinationsBeyondFourShortcuts(): Unit = runBlocking {
        val app = compose.activity.application
        val id = "folders-${UUID.randomUUID()}"
        val repository = SpaceRepository(app, id)
        lateinit var model: EidosModel
        try {
            repeat(6) { repository.create("", "Folder $it", "folder") }
            repository.create("", "Note", "markdown")
            compose.runOnUiThread {
                model = EidosModel(app, repository)
                compose.activity.setContent { EidosApp(model) }
            }
            compose.waitUntil(15000) { !model.state.value.busy && model.state.value.files.size == 7 }
            val last = model.state.value.run { files.filter { it.directory }.sortedWith(fileSort.comparator()).last().name }
            compose.onNodeWithContentDescription(tr("全部文件夹")).performClick()
            val inSheet = hasAnyAncestor(hasTestTag("all-folders-sheet"))
            compose.onNode(inSheet and hasText("Note")).assertDoesNotExist()
            compose.onNodeWithTag("all-folders-sheet").performScrollToNode(hasText(last))
            compose.onNode(inSheet and hasText(last)).performClick()
            compose.waitUntil(15000) { !model.state.value.busy && model.state.value.folder == last }
            compose.onNodeWithTag("all-folders-sheet").assertDoesNotExist()
            compose.onNodeWithContentDescription(tr("返回上级")).performClick()
            compose.waitUntil(15000) { !model.state.value.busy && model.state.value.folder.isEmpty() }
            compose.onNodeWithContentDescription(tr("全部文件夹")).assertIsDisplayed()
        } finally {
            compose.runOnUiThread {
                compose.activity.setContent {}
                model.viewModelScope.cancel()
            }
            repository.close()
            File(app.filesDir, "spaces/$id").deleteRecursively()
        }
    }

    @Test
    fun floatingCreationAndPersistentSort() = runBlocking {
        val app = compose.activity.application
        val id = "sort-${UUID.randomUUID()}"
        val repository = SpaceRepository(app, id)
        repository.create("", "Note 10", "markdown")
        repository.create("", "Note 2", "markdown")
        lateinit var model: EidosModel
        var original = FileSort()
        try {
            compose.runOnUiThread {
                model = EidosModel(app, repository)
                original = model.state.value.fileSort
                model.sortFiles(FileSort())
                compose.activity.setContent { EidosApp(model) }
            }
            compose.waitUntil(15000) { !model.state.value.busy }
            val search =
                compose.onNodeWithContentDescription("搜索").fetchSemanticsNode().boundsInRoot
            val create =
                compose.onNodeWithContentDescription("新建").fetchSemanticsNode().boundsInRoot
            assertTrue(create.top > search.bottom)
            assertTrue(create.center.x > search.center.x)
            assertTrue(
                compose.onNodeWithText("Note 2").fetchSemanticsNode().boundsInRoot.top <
                    compose.onNodeWithText("Note 10").fetchSemanticsNode().boundsInRoot.top
            )
            // Sorting is contextual at the list header, including inside a subfolder.
            compose.onNodeWithTag("sort-button").performClick()
            compose.onNodeWithText("降序").performClick()
            assertEquals(FileSort(descending = true), model.state.value.fileSort)
            compose.runOnUiThread {
                val restored = EidosModel(app, repository)
                assertEquals(FileSort(descending = true), restored.state.value.fileSort)
                restored.viewModelScope.cancel()
            }
        } finally {
            compose.runOnUiThread {
                model.sortFiles(original)
                compose.activity.setContent {}
                model.viewModelScope.cancel()
            }
            repository.close()
            File(app.filesDir, "spaces/$id").deleteRecursively()
        }
    }
}
