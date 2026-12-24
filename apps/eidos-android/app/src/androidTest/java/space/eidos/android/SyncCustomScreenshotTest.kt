package space.eidos.android

import androidx.activity.compose.setContent
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.lifecycle.viewModelScope
import java.io.File
import java.util.UUID
import kotlinx.coroutines.cancel
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test

class SyncCustomScreenshotTest {
    @get:Rule val compose = createAndroidComposeRule<MainActivity>()

    private fun capture(app: android.app.Application, name: String) {
        compose.waitForIdle()
        val dir = File(app.cacheDir, "sync-screenshots").apply { mkdirs() }
        compose.onRoot().captureToImage().asAndroidBitmap().let { bitmap ->
            File(dir, "$name.png").outputStream().use {
                bitmap.compress(android.graphics.Bitmap.CompressFormat.PNG, 100, it)
            }
            bitmap.recycle()
        }
    }

    private fun repository(): CustomSyncRepository =
        CustomSyncRepository("personal", "我的资料库", "https://sync.example.com/personal", UUID.randomUUID().toString())

    @Test
    fun overviewKeepsCustomServerAndSettingsGearWithPairedDevice() {
        val app = compose.activity.application
        val fingerprint = "air"
        val local = PeerLocalSpace("ms-local", "我的资料库", fingerprint, "personal", System.currentTimeMillis())
        val repo = repository()
        val state = mutableStateOf(
            AppState(
                spaceId = "ms-local",
                spaceName = "我的资料库",
                graft = GraftState(true, false, remoteUrl = repo.url, syncStatus = "completed"),
                peerDevices = listOf(PeerDevice(fingerprint, "MacBook Pro")),
                peerAvailability = mapOf(fingerprint to PeerAvailability(true, setOf("personal"))),
                peerLocalSpaces = listOf(local),
                automaticSync = AutomaticSyncState(enabled = true, message = tr("等待 Android 调度自动同步")),
            ),
        )
        lateinit var model: EidosModel
        var opened = false
        try {
            compose.runOnUiThread {
                model = EidosModel(app, SpaceRepository(app, "ms-local"))
                compose.activity.setContent {
                    MaterialTheme(colorScheme = eidosColorScheme()) {
                        SyncScreen(state.value, model, onOpenSettings = { opened = true })
                    }
                }
            }
            compose.onNodeWithText(tr("同步")).assertIsDisplayed()
            // Server-only connection is no longer a duplicate root status card.
            compose.onNodeWithText(tr("已连接 · 自动同步")).assertDoesNotExist()
            compose.onNodeWithText(tr("自定义服务器")).assertDoesNotExist()
            compose.onNodeWithText(tr("扫码连接电脑")).assertDoesNotExist()
            compose.onNodeWithContentDescription(tr("设置")).assertIsDisplayed().performClick()
            assertTrue(opened)
            capture(app, "ms-overview")
            compose.onNodeWithText(tr("MacBook Pro")).performClick()
            compose.onNodeWithText(tr("自定义服务器")).performScrollTo().performClick()
            compose.onNodeWithText(tr("服务器地址")).assertIsDisplayed()
            compose.onNodeWithText(tr("已连接")).assertIsDisplayed()
            compose.onNodeWithText(tr("修改服务器设置")).assertIsDisplayed()
            compose.onNodeWithText(tr("断开连接")).assertIsDisplayed()
            capture(app, "ms-custom-connected")
        } finally {
            compose.runOnUiThread { model.viewModelScope.cancel() }
        }
    }

    @Test
    fun customServerSetupAndChosenSpaceScreenshotsWithoutNetworking() {
        val app = compose.activity.application
        val repo = repository()
        val work = repo.copy(name = "work", displayName = "工作资料", url = "https://sync.example.com/work")
        val home = repo.copy(name = "ledger", displayName = "家庭账本", url = "https://sync.example.com/ledger")
        val state = mutableStateOf(
            AppState(spaceId = "ms-setup", spaceName = "我的资料库", graft = GraftState(true, false)),
        )
        lateinit var model: EidosModel
        try {
            compose.runOnUiThread {
                model = EidosModel(app, SpaceRepository(app, "ms-setup"))
                compose.activity.setContent {
                    MaterialTheme(colorScheme = eidosColorScheme()) {
                        SyncScreen(state.value, model, onOpenSettings = {})
                    }
                }
            }
            compose.onNodeWithText(tr("自定义服务器")).performScrollTo().assertIsDisplayed()
            compose.onNodeWithText(tr("自定义服务器")).performScrollTo().performClick()
            compose.onNodeWithText(tr("填写与桌面端相同的服务器地址和访问密钥，无需 Eidos 账号。")).assertIsDisplayed()
            compose.onNodeWithText(tr("服务器地址")).assertIsDisplayed()
            compose.onNodeWithText(tr("服务器访问密钥")).assertIsDisplayed()
            compose.onNodeWithText(tr("浏览服务器 Space")).assertIsDisplayed()
            compose.onNodeWithText(tr("高级连接")).assertIsDisplayed()
            capture(app, "ms-custom-setup")
            compose.onAllNodes(hasSetTextAction()).onFirst().performTextReplacement("https://sync.example.com")
            // Seed the browse result locally; no network call is made.
            compose.runOnIdle {
                state.value = state.value.copy(customSpaces = listOf(repo, work, home))
            }
            compose.onAllNodesWithText(tr("我的资料库")).onLast().performScrollTo().assertIsDisplayed()
            compose.onNodeWithText(tr("工作资料")).performScrollTo().assertIsDisplayed()
            compose.onNodeWithText(tr("同步密码")).performScrollTo().assertIsDisplayed()
            compose.onNodeWithText(tr("连接当前空间")).performScrollTo().assertIsDisplayed()
            compose.onNodeWithText(tr("下载到本机")).performScrollTo().assertIsDisplayed()
            capture(app, "ms-custom-choose")
            compose.runOnIdle { state.value = state.value.copy(customSpaces = null) }
            compose.onNodeWithText(tr("高级连接")).performScrollTo().performClick()
            compose.onNodeWithText(tr("直接连接仓库")).performScrollTo().assertIsDisplayed()
            compose.onNodeWithText(tr("下载远程 Space")).performScrollTo().assertIsDisplayed()
        } finally {
            compose.runOnUiThread { model.viewModelScope.cancel() }
        }
    }
}
