package space.eidos.android

import androidx.activity.compose.setContent
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.lifecycle.viewModelScope
import java.io.File
import java.util.UUID
import kotlinx.coroutines.*
import org.json.JSONArray
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test

class SpaceSwitchTest {
    @get:Rule val compose = createAndroidComposeRule<MainActivity>()

    private fun capture(name: String) {
        if (androidx.test.platform.app.InstrumentationRegistry.getArguments().getString("captureLibrary") == "true") {
            compose.waitForIdle()
            android.os.SystemClock.sleep(650)
            val bitmap = androidx.test.platform.app.InstrumentationRegistry.getInstrumentation().uiAutomation.takeScreenshot()
            try {
                File(compose.activity.getExternalFilesDir(null), "$name.png").outputStream().use {
                    bitmap.compress(android.graphics.Bitmap.CompressFormat.PNG, 100, it)
                }
            } finally { bitmap.recycle() }
        }
    }

    @Test
    fun createsSwitchesRemembersActiveAndRecoversIsolatedDrafts(): Unit = runBlocking {
        val app = compose.activity.application
        val catalog = SpaceCatalog(app)
        val original = catalog.activeId()
        val suffix = UUID.randomUUID().toString()
        val first = catalog.create(if(catalog.spaces().none { it.name == "设计工作室" }) "设计工作室" else "设计工作室 ${suffix.take(4)}")
        val created = mutableListOf(first.id)
        val repository = SpaceRepository(app, first.id)
        val folder = repository.create("", "产品设计", "folder")
        val path = repository.create("", "相同文件", "markdown")
        repository.saveText(repository.readText(path).copy(text = "甲的内容"))
        repository.setFavorite(Favorite(path, "甲的收藏"), true)
        var model: EidosModel? = null
        try {
            for (name in listOf("需求池", "用户访谈")) repository.create(folder, name, "eidos")
            for (name in listOf("迭代计划", "交互规范")) repository.create(folder, name, "markdown")
            repository.create(folder, "设计资产", "folder")
            val cover = File(app.cacheDir, "query-art-0.png")
            if(cover.isFile) cover.copyTo(File(app.filesDir, "spaces/${first.id}/$folder/首页草图.png"))
            compose.runOnUiThread {
                val isolated = EidosModel(app, repository)
                model = isolated
                compose.activity.setContent { EidosApp(isolated) }
            }
            compose.waitUntil(15_000) {
                model?.state?.value?.spaceId == first.id && model?.state?.value?.busy == false
            }
            compose.onNodeWithText("产品设计").performClick()
            compose.waitUntil(15_000) {
                model?.state?.value?.folder == folder && model?.state?.value?.busy == false
            }
            compose.onNodeWithContentDescription("切换 Space").performClick()
            capture("spaces")
            compose.onNodeWithText("新建本地空间").performClick()
            capture("newspace")
            compose.onNodeWithText("空间名称").performTextInput("  ${first.name}  ")
            compose.onNodeWithText("Space 名称已存在").assertIsDisplayed()
            compose.onNodeWithText("创建并打开").assertIsNotEnabled()
            capture("space-duplicate")
            compose.onNodeWithContentDescription("返回").performClick()
            compose.onNodeWithText("新建本地空间").performClick()
            repeat(6) { created.add(catalog.create("参考项目 $it · ${suffix.take(6)}").id) }
            compose.onNodeWithText("  ${first.name}  ").performTextReplacement("项目资料")
            capture("spacekeyboard")
            compose.onNodeWithText("项目资料").performTextReplacement("资料乙-$suffix")
            compose.onNodeWithText("创建并打开").performClick()
            compose.waitUntil(15_000) {
                model?.state?.value?.spaceName == "资料乙-$suffix" &&
                    model?.state?.value?.busy == false
            }
            val second = model!!.state.value.spaceId
            created.add(second)
            assertTrue(model!!.state.value.files.isEmpty())
            assertTrue(model!!.state.value.favorites.isEmpty())
            assertEquals(second, SpaceCatalog(app).activeId())
            compose.onNodeWithText("新建资料").assertIsDisplayed().assertHasClickAction()
            compose.onNodeWithText("扫码连接电脑上的空间").assertIsDisplayed().assertIsEnabled()
            compose.onNodeWithContentDescription("设置").performClick()
            compose.onNodeWithText("设置").assertIsDisplayed()
            compose.onNodeWithText("管理空间").assertHasClickAction()
            compose.onNodeWithText("插件管理").assertHasClickAction()
            compose.onNodeWithText("导出当前目录").assertHasClickAction()
            compose.onNodeWithContentDescription("返回").performClick()
            val secondRepository = model!!.repository
            val secondPath = secondRepository.create("", "相同文件", "markdown")
            secondRepository.saveText(secondRepository.readText(secondPath).copy(text = "乙的内容"))
            compose.onNodeWithContentDescription("切换 Space").performClick()
            val search = compose.onNodeWithTag("space-search")
            search.performClick().performTextInput(suffix.reversed())
            compose.onNodeWithText("没有找到匹配内容").assertIsDisplayed()
            compose.onNodeWithContentDescription("清空搜索").performClick()
            search.performTextInput("设计")
            compose.onNodeWithText(first.name).assertIsDisplayed()
            compose.onNode(hasText("扫码连接电脑上的空间") and hasAnyAncestor(hasTestTag("space-picker"))).assertIsDisplayed()
            compose.onNodeWithText("新建本地空间").assertIsDisplayed()
            capture("space-results")
            compose.onNodeWithText(first.name).performClick()
            compose.waitUntil(15_000) {
                model?.state?.value?.spaceId == first.id && model?.state?.value?.busy == false
            }
            assertEquals(folder, model!!.state.value.folder)
            compose.onNodeWithText("产品设计").assertIsDisplayed()
            assertEquals(if(cover.isFile) 6 else 5, model!!.state.value.files.size)
            capture("space-restored")
            assertEquals("甲的收藏", model!!.state.value.favorites.single().name)
            assertEquals("甲的内容", model!!.repository.readText(path).text)
            val file = repository.file(path)
            repository.saveDraft(repository.readText(path).copy(text = "甲的未提交草稿"))
            compose.runOnUiThread { model!!.switchSpace(second) }
            compose.waitUntil(15_000) {
                model?.state?.value?.spaceId == second && model?.state?.value?.busy == false
            }
            assertEquals("乙的内容", model!!.repository.readText(path).text)
            assertFalse(model!!.repository.readText(path).recovered)
            val recovered = SpaceRepository(app, first.id).readText(path)
            assertTrue(recovered.recovered)
            assertEquals("甲的未提交草稿", recovered.text)
            assertNull(model!!.state.value.webFile)
            assertEquals("local", model!!.state.value.graft?.syncStatus)
            assertNull(model!!.state.value.graft?.remoteUrl)
            assertTrue(model!!.state.value.matches.isEmpty())
        } finally {
            compose.runOnUiThread { model?.viewModelScope?.cancel() }
            catalog.select(original)
            val preferences =
                app.getSharedPreferences("space-catalog", android.content.Context.MODE_PRIVATE)
            val list = JSONArray(preferences.getString("spaces", "[]"))
            val kept =
                (0 until list.length()).map(list::getJSONObject).filter {
                    it.getString("id") !in created
                }
            preferences.edit().putString("spaces", JSONArray(kept).toString()).commit()
            created.forEach {
                SpaceRepository(app, it).close()
                File(app.filesDir, "spaces/$it").deleteRecursively()
                File(app.filesDir, "drafts-$it").deleteRecursively()
                File(app.filesDir, "staging/$it").deleteRecursively()
                app.deleteSharedPreferences("space-$it")
            }
        }
    }
}
