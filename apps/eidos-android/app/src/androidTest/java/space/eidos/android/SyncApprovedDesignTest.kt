package space.eidos.android

import androidx.activity.compose.setContent
import androidx.compose.foundation.layout.*
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.lifecycle.viewModelScope
import java.io.File
import java.util.UUID
import kotlinx.coroutines.cancel
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test

/**
 * Approved two-screen sync design (ms-1 / ms-15), safe on a real device with real user data:
 * - Fully controlled [AppState]; [EidosModel] is backed by a temporary UUID Space repository.
 * - No network: paired device is fabricated in state, availability is seeded fresh, and no
 *   scan / pair / sync / disconnect action is ever invoked.
 * - No writes to real user data: the only repository is `spaces/<uuid>` under filesDir,
 *   deleted in `finally`; auto-receive pref key is the temp id only.
 * - Screenshots go to cacheDir (`sync-approved-*.png`), never external storage.
 *
 * Run on Pixel via (host, USB):
 *   cd apps/eidos-android && ./gradlew :app:assembleDebug :app:assembleDebugAndroidTest
 *   adb install -r app/build/outputs/apk/debug/app-debug.apk
 *   adb install -r app/build/outputs/apk/androidTest/debug/app-debug-androidTest.apk
 *   adb shell am instrument -w -e class space.eidos.android.SyncApprovedDesignTest \
 *     space.eidos.android.dev.test/space.eidos.android.EidosTestRunner
 *   adb exec-out run-as space.eidos.android.dev cat cache/sync-approved-overview.png > overview.png
 */
class SyncApprovedDesignTest {
    @get:Rule val compose = createAndroidComposeRule<MainActivity>()

    @Composable
    private fun TestPage(state: AppState, model: EidosModel, openSettings: () -> Unit = {}) {
        val destination = remember { mutableStateOf(SyncDestination.Overview) }
        Scaffold(bottomBar = {
            if (destination.value != SyncDestination.DeviceManagement) {
                Column { LibraryNavigation(MainTab.Sync, true, emptyList(), null, {}, {}, {}) }
            }
        }) { padding ->
            Box(Modifier.padding(padding).consumeWindowInsets(padding).fillMaxSize()) {
                SyncScreen(state, model, onOpenSettings = openSettings, destinationState = destination)
            }
        }
    }

    private fun capture(app: android.app.Application, name: String) {
        compose.waitForIdle()
        val bitmap = checkNotNull(
            androidx.test.platform.app.InstrumentationRegistry.getInstrumentation().uiAutomation.takeScreenshot(),
        )
        File(app.cacheDir, "sync-approved-$name.png").outputStream().use {
            bitmap.compress(android.graphics.Bitmap.CompressFormat.PNG, 100, it)
        }
        bitmap.recycle()
    }

    @Test
    fun pairedOverviewAndDeviceManagementMatchApprovedDesign() {
        val app = compose.activity.application
        val id = "sync-approved-${UUID.randomUUID()}"
        val fingerprint = "air"
        val local = PeerLocalSpace(id, "我的资料库", fingerprint, "personal", System.currentTimeMillis(), autoReceive = true)
        val available = PeerAvailability(true, setOf("personal"))
        val state = mutableStateOf(
            AppState(
                tab = MainTab.Sync, spaceName = "我的资料库", spaceId = id,
                spaces = listOf(LocalSpace(id, "我的资料库"), LocalSpace("other-$id", "其他空间")),
                graft = GraftState(true, true),
                peerDevices = listOf(PeerDevice(fingerprint, "MacBook Pro")),
                peerAvailability = mapOf(fingerprint to available),
                peerLocalSpaces = listOf(local),
            ),
        )
        lateinit var model: EidosModel
        var settingsOpened = false
        try {
            compose.runOnUiThread {
                model = EidosModel(app, SpaceRepository(app, id))
                compose.activity.setContent {
                    MaterialTheme(colorScheme = eidosColorScheme()) {
                        TestPage(state.value, model) { settingsOpened = true }
                    }
                }
            }
            // Top bar: back / 同步 / current Space name with dropdown / global gear — exactly one.
            compose.onNodeWithTag("library-navigation").assertIsDisplayed()
            compose.onNode(hasText("同步") and !hasAnyAncestor(hasTestTag("library-navigation"))).assertIsDisplayed()
            compose.onNodeWithText("我的资料库").assertIsDisplayed()
            compose.onNodeWithContentDescription("切换 Space").assertIsDisplayed()
            compose.onNodeWithContentDescription("设置").assertIsDisplayed()
            // Kept upper layout.
            compose.onNodeWithText("有本地修改，等待同步").assertIsDisplayed()
            compose.onNodeWithText("上次同步 · 刚刚").assertIsDisplayed()
            compose.onNodeWithText("自动接收更新").performScrollTo().assertIsOn()
            compose.onNodeWithText("本地版本").performScrollTo().assertIsDisplayed()
            compose.onNodeWithText("立即同步").performScrollTo().assertIsEnabled()
            compose.onNodeWithText("MacBook Pro").assertIsDisplayed()
            compose.onNodeWithText("在线").assertIsDisplayed()
            // Removed: duplicate status card, duplicate big title, bottom card rows.
            compose.onNodeWithText("已连接 · 自动同步").assertDoesNotExist()
            compose.onNodeWithText("空间同步").assertDoesNotExist()
            compose.onNodeWithText("连接其他空间").assertDoesNotExist()
            compose.onNodeWithText("当前空间").assertDoesNotExist()
            compose.onNodeWithText("自定义服务器").assertDoesNotExist()
            compose.onAllNodesWithText("扫码连接电脑").assertCountEquals(0)
            capture(app, "overview")
            // Space selector reachable from top bar (opens sheet; selecting nothing, just close).
            compose.onNodeWithContentDescription("切换 Space").performClick()
            compose.onNodeWithText("切换空间").assertIsDisplayed()
            compose.onNodeWithContentDescription("关闭").performClick()
            compose.onNodeWithText("立即同步").performScrollTo().assertIsDisplayed()
            // Device row -> 设备管理 page (no sync/disconnect fired by navigation itself).
            compose.onNodeWithText("MacBook Pro").performClick()
            compose.onNodeWithText("设备管理").assertIsDisplayed()
            compose.onNodeWithText("当前设备").assertIsDisplayed()
            compose.onNodeWithText("当前连接").assertIsDisplayed()
            compose.onNodeWithText("在线").assertIsDisplayed()
            compose.onNodeWithText("添加设备").assertIsDisplayed()
            compose.onNodeWithText("扫码连接电脑").assertIsDisplayed()
            compose.onNodeWithText("扫描电脑上的 Eidos 配对二维码").assertIsDisplayed()
            compose.onNodeWithText("自定义服务器").performScrollTo().assertIsDisplayed()
            compose.onNodeWithText("切换空间").performScrollTo().assertIsDisplayed()
            compose.onNodeWithText("选择其他空间后，仍按上方扫码或服务器方式连接。").performScrollTo().assertIsDisplayed()
            // Root overview actions must not leak into the management page.
            compose.onNodeWithText("立即同步").assertDoesNotExist()
            compose.onNodeWithText("解除配对").assertDoesNotExist()
            compose.onNodeWithTag("library-navigation").assertDoesNotExist()
            capture(app, "device-management")
            // Current-device row still opens the legacy management sheet (open files /
            // pairing code / refresh / forget) — entry preserved, nothing destructive clicked.
            compose.onNodeWithText("当前连接").performClick()
            compose.onNodeWithText("打开文件").assertIsDisplayed()
            compose.onNodeWithText("使用配对码").assertIsDisplayed()
            compose.onNodeWithText("刷新设备状态").assertIsDisplayed()
            compose.onNodeWithText("解除配对").assertIsDisplayed()
            compose.onNodeWithContentDescription("关闭").performClick()
            compose.onNodeWithText("设备管理").assertIsDisplayed()
            // Custom server entry from management page navigates (no config written by navigation).
            compose.onNodeWithText("自定义服务器").performScrollTo().performClick()
            compose.onNodeWithText("自定义服务器").assertIsDisplayed()
            compose.onNodeWithContentDescription("返回同步").performClick()
            compose.onNodeWithText("设备管理").assertDoesNotExist()
            // Back returns to overview; global settings gear is reachable.
            compose.onNodeWithContentDescription("设置").assertIsDisplayed().performClick()
            assertTrue(settingsOpened)
            compose.onNodeWithText("立即同步").performScrollTo().assertIsDisplayed()
            assertEquals(id, state.value.spaceId)
        } finally {
            compose.runOnUiThread { model.viewModelScope.cancel() }
            app.getSharedPreferences("peer-auto-receive", 0).edit().remove(id).commit()
            NativeGraft.call(File(app.filesDir, "spaces/$id").path, "close")
            File(app.filesDir, "spaces/$id").deleteRecursively()
        }
    }

    @Test
    fun unpairedAndServerOnlyStatesKeepReachableEntries() {
        val app = compose.activity.application
        val id = "sync-approved-empty-${UUID.randomUUID()}"
        val state = mutableStateOf(
            AppState(
                tab = MainTab.Sync, spaceName = "我的资料库", spaceId = id,
                graft = GraftState(true, false, remoteUrl = "https://sync.example.com/personal"),
            ),
        )
        lateinit var model: EidosModel
        try {
            compose.runOnUiThread {
                model = EidosModel(app, SpaceRepository(app, id))
                compose.activity.setContent {
                    MaterialTheme(colorScheme = eidosColorScheme()) {
                        TestPage(state.value, model)
                    }
                }
            }
            // Initial pairing entry remains on the root page.
            compose.onNodeWithText("扫码连接空间").assertIsDisplayed()
            compose.onNodeWithText("扫描配对二维码").assertIsDisplayed()
            compose.onNodeWithText("使用配对码").performScrollTo().assertIsDisplayed()
            // Server-only connected state is still discoverable without the removed card.
            compose.onNodeWithText("服务器单独已连接 · sync.example.com", substring = true).performScrollTo().assertIsDisplayed()
            compose.onNodeWithText("自定义服务器").performScrollTo().assertIsDisplayed()
            capture(app, "unpaired-server")
            compose.onNodeWithText("自定义服务器").performScrollTo().performClick()
            compose.onNodeWithText("服务器地址").assertIsDisplayed()
            compose.onNodeWithContentDescription("返回同步").performClick()
            compose.onNodeWithText("扫码连接空间").assertIsDisplayed()
        } finally {
            compose.runOnUiThread { model.viewModelScope.cancel() }
            NativeGraft.call(File(app.filesDir, "spaces/$id").path, "close")
            File(app.filesDir, "spaces/$id").deleteRecursively()
        }
    }

    @Test
    fun offlinePeerStateStaysOnOverviewAndDevicePage() {
        val app = compose.activity.application
        val id = "sync-approved-offline-${UUID.randomUUID()}"
        val fingerprint = "air"
        val local = PeerLocalSpace(id, "我的资料库", fingerprint, "personal", System.currentTimeMillis())
        val state = mutableStateOf(
            AppState(
                tab = MainTab.Sync, spaceName = "我的资料库", spaceId = id,
                graft = GraftState(true, true, syncStatus = "needs_merge"),
                peerDevices = listOf(PeerDevice(fingerprint, "MacBook Pro")),
                peerAvailability = mapOf(fingerprint to PeerAvailability(false)),
                peerLocalSpaces = listOf(local),
            ),
        )
        lateinit var model: EidosModel
        try {
            compose.runOnUiThread {
                model = EidosModel(app, SpaceRepository(app, id))
                compose.activity.setContent {
                    MaterialTheme(colorScheme = eidosColorScheme()) {
                        TestPage(state.value, model)
                    }
                }
            }
            // Offline: reconnect affordance instead of 立即同步; no duplicate title/card.
            // Server needs_merge handling stays on the custom-server page (检查并合并), untouched.
            compose.onNodeWithText("等待重新连接").assertIsDisplayed()
            compose.onNodeWithText("有本地修改，等待同步").assertIsDisplayed()
            compose.onNodeWithText("重新连接").assertIsDisplayed()
            compose.onNodeWithText("立即同步").assertDoesNotExist()
            compose.onNodeWithText("离线").assertIsDisplayed()
            // Device management is still reachable while offline (shows 离线).
            compose.onNodeWithText("MacBook Pro").performClick()
            compose.onNodeWithText("设备管理").assertIsDisplayed()
            compose.onNodeWithText("离线").assertIsDisplayed()
            compose.onNodeWithContentDescription("返回同步").performClick()
            compose.onNodeWithText("等待重新连接").assertIsDisplayed()
        } finally {
            compose.runOnUiThread { model.viewModelScope.cancel() }
            app.getSharedPreferences("peer-auto-receive", 0).edit().remove(id).commit()
            NativeGraft.call(File(app.filesDir, "spaces/$id").path, "close")
            File(app.filesDir, "spaces/$id").deleteRecursively()
        }
    }
}
