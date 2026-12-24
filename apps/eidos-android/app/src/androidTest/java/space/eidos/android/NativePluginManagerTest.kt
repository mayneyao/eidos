package space.eidos.android

import android.graphics.Bitmap
import android.view.View
import android.view.ViewGroup
import android.webkit.WebView
import androidx.activity.compose.setContent
import androidx.compose.material3.MaterialTheme
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.test.platform.app.InstrumentationRegistry
import java.io.File
import java.util.UUID
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test

class NativePluginManagerTest {
    @get:Rule val compose = createAndroidComposeRule<MainActivity>()

    @Test
    fun discoverHidesUnsupportedReleaseAndOffersCanvasReview() {
        val fixtures = InstrumentationRegistry.getArguments().getString("marketFixtures")
        assumeTrue(fixtures != null)
        val app = compose.activity.application
        val name = "market-ui-${UUID.randomUUID()}"
        val directory = File(fixtures!!)
        val offline = java.util.concurrent.atomic.AtomicBoolean(true)
        val store = PluginMarketStore(app, name, downloadWithProgress = { url, limit, onProgress ->
            check(!offline.get())
            val file = if (url == PluginMarketTransport.registryUrl) "plugins.mobile-v1.registry.json" else url.substringAfterLast('/')
            File(directory, file).inputStream().use { PluginMarketTransport.bounded(it, limit, onProgress = onProgress) }
        })
        val invalid = File(app.cacheDir, "$name.eidos-plugin").apply { writeText("invalid") }
        var firstPick = true
        fun capture(filename: String) {
            compose.waitForIdle()
            android.os.SystemClock.sleep(350)
            val screenshot = InstrumentationRegistry.getInstrumentation().uiAutomation.takeScreenshot()
            File(compose.activity.getExternalFilesDir(null), filename).outputStream().use {
                screenshot.compress(Bitmap.CompressFormat.PNG, 100, it)
            }
            screenshot.recycle()
        }
        try {
            compose.runOnUiThread {
                compose.activity.setContent { MaterialTheme(colorScheme = eidosColorScheme()) { PluginMarketScreen(store, "test", "Test Space", {}, choosePackage = { deliver ->
                    deliver(android.net.Uri.fromFile(if (firstPick) invalid else File(directory, "eidos.canvas-0.5.7.eidos-plugin")))
                    firstPick = false
                }) } }
            }
            capture("market-empty.png")
            compose.onNodeWithContentDescription("插件更多操作").performClick()
            capture("market-more.png")
            compose.onAllNodesWithText("导入插件包").onLast().performClick()
            compose.waitUntil(5000) { compose.onAllNodesWithText("无法安装").fetchSemanticsNodes().isNotEmpty() }
            capture("market-invalid.png")
            compose.onNodeWithText("重新选择文件").performClick()
            compose.waitUntil(15000) { compose.onAllNodesWithText("本地文件（未通过市场校验）").fetchSemanticsNodes().isNotEmpty() }
            capture("market-local.png")
            compose.onNodeWithText("取消").performClick()
            compose.onNodeWithText("浏览插件市场").performClick()
            compose.waitUntil(5000) { compose.onAllNodesWithText("暂时无法连接市场").fetchSemanticsNodes().isNotEmpty() }
            capture("market-offline.png")
            offline.set(false)
            compose.onNodeWithText("重新加载").performClick()
            compose.waitUntil(30_000) { compose.onAllNodesWithText("Canvas", substring = true).fetchSemanticsNodes().isNotEmpty() }
            capture("market-discover.png")
            offline.set(true)
            compose.onNodeWithContentDescription("插件更多操作").performClick()
            compose.onNodeWithText("检查更新").performClick()
            compose.onNodeWithText("刷新失败，仍显示上次加载的目录。").assertExists()
            capture("market-stale.png")
            offline.set(false)
            compose.onNodeWithText("重试").performClick()
            compose.onNodeWithText("Canvas", substring = true).performClick()
            compose.onNodeWithText("插件详情").assertIsDisplayed()
            capture("market-detail.png")
            compose.onNodeWithContentDescription("返回").performClick()
            val search = compose.onNode(hasSetTextAction())
            search.performTextReplacement("图")
            capture("market-search.png")
            search.performTextReplacement("Recent History")
            compose.waitUntil(30_000) { compose.onAllNodesWithText("没有匹配的插件").fetchSemanticsNodes().isNotEmpty() }
            compose.onNodeWithText("安装").assertDoesNotExist()
            capture("market-unsupported-hidden.png")
            compose.onNodeWithText("清除筛选").assertIsDisplayed().performClick()
            compose.onNodeWithText("Canvas", substring = true).assertExists()
            search.performTextReplacement("eidos.canvas")
            compose.onNodeWithText("安装").performClick()
            compose.waitUntil(15_000) { compose.onAllNodesWithText("确认安装").fetchSemanticsNodes().isNotEmpty() }
            compose.onNodeWithText("eidos.canvas ·", substring = true).assertExists()
            compose.onNodeWithText("插件市场（SHA-256 已匹配）", substring = true).assertExists()
            compose.onNodeWithText("读写所选资料").assertIsDisplayed()
            compose.onNodeWithText("读取空间文件").assertIsDisplayed()
            compose.onNodeWithText("不允许联网").assertIsDisplayed()
            capture("market-canvas-review.png")
            assertTrue(store.installed("test").isEmpty())
            compose.onNodeWithText("安装并启用").performClick()
            compose.waitUntil(10_000) { store.installed("test").singleOrNull()?.enabled == true }
            assertFalse(store.installed("other").single().enabled)
            compose.onNodeWithText("安装完成，已在发起安装的 Space 启用。").assertIsDisplayed()
            capture("market-success.png")
            compose.onNodeWithText("查看打开方式").performClick()
            compose.onNodeWithText(".canvas").assertExists()
            capture("market-open-with.png")
            androidx.test.espresso.Espresso.pressBack()
            compose.onNodeWithContentDescription("返回").performClick()
            capture("market-installed.png")
            compose.onNodeWithContentDescription("管理 Canvas 画布").performClick()
            compose.onNodeWithText("管理插件").assertIsDisplayed()
            capture("market-manage.png")
            compose.onNode(isToggleable() and hasContentDescription("启用 ", substring = true)).performClick()
            compose.onNodeWithText("停用").assertIsDisplayed()
            capture("market-disable.png")
            compose.onNodeWithText("停用").performClick()
            compose.waitUntil(5000) { !store.installed("test").single().enabled }
            compose.onNodeWithContentDescription("返回").performClick()
            compose.onNode(isToggleable() and hasContentDescription("启用 ", substring = true)).performClick()
            capture("market-enable.png")
            compose.onNodeWithText("启用", useUnmergedTree = true).performClick()
            compose.waitUntil(5000) { store.installed("test").single().enabled }
            compose.onNodeWithContentDescription("管理 Canvas 画布").performClick()
            compose.onNodeWithText("卸载插件").performClick()
            capture("market-remove.png")
            compose.onNodeWithText("卸载").performClick()
            compose.waitUntil(5000) { store.installed("test").isEmpty() }
        } finally {
            compose.runOnUiThread { compose.activity.setContent {} }
            invalid.delete()
            File(app.filesDir, "$name-packages").deleteRecursively()
            app.deleteSharedPreferences(name)
        }
    }

    @Test
    fun reviewUpdateBeforeReplacingInstalledRevision() {
        val fixtures = InstrumentationRegistry.getArguments().getString("marketFixtures")
        assumeTrue(fixtures != null)
        val directory = File(fixtures!!)
        val app = compose.activity.application
        val name = "market-update-${UUID.randomUUID()}"
        val store = fixtureMarketStore(app, name, directory)
        val previous = File(app.cacheDir, "$name.eidos-plugin")
        try {
            val source = File(directory, "eidos.canvas-0.5.7.eidos-plugin")
            val raw = JSONObject(PluginMarketTransport.unpack(source.readBytes()))
            raw.getJSONObject("manifest").put("version", "0.5.6")
            java.util.zip.GZIPOutputStream(previous.outputStream()).use { it.write(raw.toString().toByteArray()) }
            kotlinx.coroutines.runBlocking {
                store.install(store.prepare(android.net.Uri.fromFile(previous)), "test")
            }
            compose.runOnUiThread {
                compose.activity.setContent {
                    MaterialTheme(colorScheme = eidosColorScheme()) { PluginMarketScreen(store, "test", "Test Space", {}) }
                }
            }
            compose.onNodeWithText("发现").performClick()
            compose.waitUntil(10000) { compose.onAllNodesWithText("更新").fetchSemanticsNodes().isNotEmpty() }
            compose.onNodeWithText("更新").performClick()
            compose.waitUntil(15000) { compose.onAllNodesWithText("更新并启用").fetchSemanticsNodes().isNotEmpty() }
            compose.onNodeWithText("确认更新").assertIsDisplayed()
            compose.onNodeWithText("0.5.6 → 0.5.7").assertIsDisplayed()
            assertEquals("0.5.6", store.installed("test").single().manifest.getString("version"))
            compose.waitForIdle()
            android.os.SystemClock.sleep(350)
            val bitmap = InstrumentationRegistry.getInstrumentation().uiAutomation.takeScreenshot()
            File(compose.activity.getExternalFilesDir(null), "market-update.png").outputStream().use {
                bitmap.compress(Bitmap.CompressFormat.PNG, 100, it)
            }
            bitmap.recycle()
            compose.onNodeWithText("更新并启用").performClick()
            compose.waitUntil(10000) { store.installed("test").single().manifest.getString("version") == "0.5.7" }
            compose.onNodeWithText("安装完成").assertExists()
        } finally {
            compose.runOnUiThread { compose.activity.setContent {} }
            previous.delete()
            File(app.filesDir, "$name-packages").deleteRecursively()
            app.deleteSharedPreferences(name)
        }
    }

    @Test
    fun installProgressStaysOnButtonWhileDownloadIsGated() {
        val fixtures = InstrumentationRegistry.getArguments().getString("marketFixtures")
        assumeTrue(fixtures != null)
        val directory = File(fixtures!!)
        val app = compose.activity.application
        val name = "market-install-progress-${UUID.randomUUID()}"
        val release = java.util.concurrent.CountDownLatch(1)
        val failOnce = java.util.concurrent.atomic.AtomicBoolean(true)
        val store = PluginMarketStore(app, name, downloadWithProgress = { url, limit, onProgress ->
            val file = if (url == PluginMarketTransport.registryUrl) "plugins.mobile-v1.registry.json" else url.substringAfterLast('/')
            val bytes = File(directory, file).inputStream().use { PluginMarketTransport.bounded(it, limit) }
            if (url != PluginMarketTransport.registryUrl) {
                if (failOnce.getAndSet(false)) throw java.io.IOException("Test download failed")
                onProgress(50L, 100L)
                release.await(15, java.util.concurrent.TimeUnit.SECONDS)
            }
            bytes
        })
        try {
            compose.runOnUiThread {
                compose.activity.setContent {
                    MaterialTheme(colorScheme = eidosColorScheme()) { PluginMarketScreen(store, "test", "Test Space", {}) }
                }
            }
            compose.onNodeWithText("发现").performClick()
            compose.waitUntil(15000) { compose.onAllNodesWithText("安装").fetchSemanticsNodes().isNotEmpty() }
            val button = compose.onAllNodesWithText("安装").onFirst()
            val initialBounds = button.fetchSemanticsNode().boundsInRoot
            button.performClick()
            compose.waitUntil(10000) {
                compose.onAllNodesWithText("Test download failed").fetchSemanticsNodes().isNotEmpty()
            }
            button.assertIsEnabled().performClick()
            compose.waitUntil(10000) {
                compose.onAllNodesWithContentDescription("正在下载 50%").fetchSemanticsNodes().isNotEmpty()
            }
            compose.onNodeWithTag("plugin-shared-progress").assertDoesNotExist()
            val active = compose.onNodeWithContentDescription("正在下载 50%").onParent().assertIsNotEnabled()
            assertEquals(initialBounds, active.fetchSemanticsNode().boundsInRoot)
            run {
                val shot = InstrumentationRegistry.getInstrumentation().uiAutomation.takeScreenshot()
                File(compose.activity.getExternalFilesDir(null), "market-progress.png").outputStream().use {
                    shot.compress(Bitmap.CompressFormat.PNG, 100, it)
                }
                shot.recycle()
            }
            release.countDown()
            compose.waitUntil(15000) { compose.onAllNodesWithText("确认安装").fetchSemanticsNodes().isNotEmpty() }
            compose.onNodeWithContentDescription("正在下载", substring = true).assertDoesNotExist()
        } finally {
            release.countDown()
            compose.runOnUiThread { compose.activity.setContent {} }
            File(app.filesDir, "$name-packages").deleteRecursively()
            app.deleteSharedPreferences(name)
        }
    }

    @Test
    fun nativeSwitchReviewsPermissionsAndUninstallWorksWithoutWebView() {
        val app = compose.activity.application
        val name = "native-manager-${UUID.randomUUID()}"
        val preferences = app.getSharedPreferences(name, 0)
        val manifest =
            JSONObject(
                """{"id":"test.native","name":"Native test","version":"1.0.0","workspace":{"files":{"read":true,"write":true}}}"""
            )
        val store = PluginMarketStore(app, name)
        preferences
            .edit()
            .putString(
                "installed",
                JSONObject()
                    .put(
                        "test.native",
                        JSONObject().put("manifest", manifest).put("revision", "test"),
                    )
                    .toString(),
            )
            .commit()
        fun hasWeb(view: View): Boolean =
            view is WebView ||
                (view is ViewGroup && (0 until view.childCount).any { hasWeb(view.getChildAt(it)) })
        try {
            compose.runOnUiThread {
                compose.activity.setContent {
                    MaterialTheme(colorScheme = eidosColorScheme()) { PluginMarketScreen(store, "test", "Test Space", {}) }
                }
            }
            compose.onNodeWithText("已安装").assertExists()
            compose.runOnIdle { assertFalse(hasWeb(compose.activity.window.decorView)) }
            androidx.test.platform.app.InstrumentationRegistry.getInstrumentation()
                .uiAutomation
                .takeScreenshot()
                .let { bitmap ->
                    java.io
                        .File(
                            compose.activity.getExternalFilesDir(null),
                            "native-plugin-manager.png",
                        )
                        .outputStream()
                        .use {
                            bitmap.compress(android.graphics.Bitmap.CompressFormat.PNG, 100, it)
                        }
                    bitmap.recycle()
                }
            compose.onNodeWithContentDescription("启用 Native test").performClick()
            compose.onNodeWithText("启用 Native test").assertExists()
            compose.onNodeWithText("可读取和修改当前 Space 的普通文件。", substring = true).assertExists()
            compose.onNodeWithText("取消").performClick()
            assertFalse(store.installed("test").single().enabled)
            compose.onNodeWithContentDescription("启用 Native test").performClick()
            compose.onNodeWithText("启用", useUnmergedTree = true).performClick()
            compose.waitUntil(5000) { store.installed("test").single().enabled }
            compose.onNodeWithContentDescription("管理 Native test").performClick()
            compose.onNodeWithText("卸载插件").performClick()
            compose.onAllNodesWithText("卸载").onLast().performClick()
            compose.waitUntil(5000) { store.installed("test").isEmpty() }
            compose.onNodeWithText("还没有安装插件").assertExists()
        } finally {
            compose.runOnUiThread { compose.activity.setContent {} }
            preferences.edit().clear().commit()
        }
    }
}
