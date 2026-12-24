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
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test

class SyncDesignTest {
    @get:Rule val compose = createAndroidComposeRule<MainActivity>()

    @Test
    fun currentSpaceStatusAndTransferAreScopedToThePairedSpace() {
        val app = compose.activity.application
        val id = "sync-screen-${UUID.randomUUID()}"
        val local = PeerLocalSpace(id, "旅行计划", "air", "trip", System.currentTimeMillis())
        val available = PeerAvailability(true, setOf("trip"))
        val screen = mutableStateOf(AppState(
            tab = MainTab.Sync, spaceName = local.name, spaceId = id,
            graft = GraftState(true, false), peerDevices = listOf(PeerDevice("air", "MacBook Pro")),
            peerAvailability = mapOf("air" to available), peerLocalSpaces = listOf(local),
        ))
        lateinit var model: EidosModel
        fun capture(name: String) {
            compose.waitForIdle()
            val automation = androidx.test.platform.app.InstrumentationRegistry.getInstrumentation().uiAutomation
            val bitmap = checkNotNull(automation.takeScreenshot())
            File(app.cacheDir, "sync-$name.png").outputStream().use {
                bitmap.compress(android.graphics.Bitmap.CompressFormat.PNG, 100, it)
            }
            bitmap.recycle()
        }
        try {
            compose.runOnUiThread {
                model = EidosModel(app, SpaceRepository(app, id))
                compose.activity.setContent { EidosLocalizedApp(model, screen.value) {} }
            }
            compose.onNodeWithText("上次同步成功").assertIsDisplayed()
            compose.onNodeWithText("立即同步").assertIsEnabled()
            compose.onNodeWithText("自动接收更新").assertIsOn()
            compose.onNodeWithText("连接其他空间").assertDoesNotExist()
            compose.onNodeWithText("自定义服务器").assertDoesNotExist()
            compose.onNodeWithText("上次同步 · 刚刚").assertIsDisplayed()
            capture("online")
            compose.onNodeWithContentDescription("选择设备").assertDoesNotExist()
            compose.onNodeWithContentDescription("设备操作").assertDoesNotExist()
            compose.onNodeWithText("MacBook Pro").performClick()
            compose.onNodeWithText("设备管理").assertIsDisplayed()
            compose.onNodeWithText("扫码连接电脑").assertIsDisplayed()
            compose.onNodeWithText("自定义服务器").performScrollTo().assertIsDisplayed()
            compose.onNodeWithText("当前连接").performClick()
            compose.onNodeWithText("在线 · 可以同步").assertIsDisplayed()
            compose.onNodeWithText("打开文件").assertIsEnabled()
            compose.onNodeWithText("使用配对码").assertIsEnabled()
            compose.onNodeWithText("解除配对").assertIsEnabled()
            capture("details")
            compose.onNodeWithContentDescription("关闭").performClick()
            compose.onNodeWithContentDescription("返回同步").performClick()
            compose.onNodeWithText("自动接收更新").performClick()
            compose.waitUntil(10000) { !SpaceCatalog(app).autoReceive(id) }
            assertEquals(true, SpaceCatalog(app).autoReceive("other-$id"))
            compose.runOnIdle {
                screen.value = screen.value.copy(
                    peerLocalSpaces = listOf(local.copy(autoReceive = false)),
                    peerAvailability = mapOf("air" to PeerAvailability(false)),
                )
            }
            compose.onNodeWithText("自动接收更新").assertIsOff()
            compose.onNodeWithText("等待重新连接").assertIsDisplayed()
            compose.onNodeWithText("立即同步").assertDoesNotExist()
            compose.onNodeWithText("重新连接").assertIsEnabled()
            compose.mainClock.advanceTimeBy(600)
            // Wait for the native press ripple to finish before capturing the resting state.
            android.os.SystemClock.sleep(400)
            capture("offline")
            compose.runOnIdle { screen.value = screen.value.copy(graft = GraftState(true, true)) }
            compose.onNodeWithText("等待重新连接").assertIsDisplayed()
            compose.onNodeWithText("有本地修改，等待同步").assertIsDisplayed()
            compose.onNodeWithText("上次同步成功").assertDoesNotExist()
            capture("offline-dirty")
            compose.runOnIdle {
                screen.value = screen.value.copy(
                    spaceId = "personal", spaceName = "我的空间", peerLocalSpaces = emptyList(),
                    pendingPeerSpace = PeerSpace("trip", local.name, "https://example.invalid", "air"),
                )
            }
            compose.onNodeWithText("来自 MacBook Pro").assertIsDisplayed()
            compose.onNodeWithText("连接并打开").assertIsEnabled()
            compose.onNodeWithText("重新扫描").assertIsDisplayed()
            compose.onNodeWithText("选择设备").assertDoesNotExist()
            capture("preview")
            compose.runOnIdle {
                screen.value = screen.value.copy(
                    peerAvailability = mapOf("air" to available), peerBusy = true, pendingPeerSpace = null,
                    spaceId = "personal", spaceName = "我的空间", peerLocalSpaces = emptyList(),
                    peerProgress = PeerSyncProgress(spaceName = local.name, stage = "下载数据",
                        fingerprint = "air", remoteId = "trip", downloadPlanned = true,
                        downloadBytes = 84_000_000L, downloadTotal = 126_000_000L),
                )
            }
            compose.onNodeWithText("停止同步").assertIsDisplayed()
            compose.onNodeWithText("正在接收资料 · 请保持电脑在线").assertIsDisplayed()
            compose.onNodeWithText("上次同步成功").assertDoesNotExist()
            compose.onNodeWithText("67%").assertIsDisplayed()
            compose.onNodeWithText("已接收 ", substring = true).assertIsDisplayed()
            compose.onNodeWithContentDescription("返回").assertIsEnabled()
            compose.onNodeWithText("接收资料").assertIsDisplayed()
            compose.onNodeWithText("保存到手机").assertIsDisplayed()
            compose.onAllNodesWithContentDescription("已完成").assertCountEquals(1)
            compose.onNodeWithText("MacBook Pro").assertIsDisplayed()
            compose.onNodeWithText("我的空间").assertDoesNotExist()
            val cancelTop = compose.onNodeWithText("停止同步").fetchSemanticsNode().boundsInRoot.top
            capture("receiving")
            compose.runOnIdle {
                screen.value = screen.value.copy(peerProgress = screen.value.peerProgress!!.copy(stage = "写入文件", downloadBytes = 126_000_000L))
            }
            compose.onNodeWithText("写入文件").assertIsDisplayed()
            compose.onNodeWithText("67%").assertDoesNotExist()
            compose.onNodeWithText("已接收 126", substring = true).assertIsDisplayed()
            compose.onAllNodesWithContentDescription("已完成").assertCountEquals(2)
            assertEquals(cancelTop, compose.onNodeWithText("停止同步").fetchSemanticsNode().boundsInRoot.top, 1f)
            capture("writing")
            compose.runOnIdle {
                screen.value = screen.value.copy(peerLocalSpaces = listOf(local))
            }
            compose.onNodeWithText("保存到手机").assertDoesNotExist()
            compose.onNodeWithText("停止同步").assertIsDisplayed()
            compose.runOnIdle {
                screen.value = AppState(tab = MainTab.Sync, spaceName = "我的空间", spaceId = "personal")
            }
            capture("pair")
            compose.onNodeWithText("使用配对码").performClick()
            compose.onNodeWithText("连接电脑").assertIsNotEnabled()
            capture("manual")
            compose.onNodeWithText("配对码").performTextInput("demo-code")
            compose.onNodeWithText("连接电脑").assertIsEnabled().assertIsDisplayed()
            capture("manual-keyboard")
            compose.runOnIdle {
                screen.value = screen.value.copy(
                    peerBusy = true, peerWaitingComputer = "MacBook Pro",
                    peerMessage = tr("请到「{0}」的 Eidos Lite 配对弹窗点击「接受」。若未看到弹窗，请点击系统通知，或打开「设置 → 设备」。", "MacBook Pro"),
                )
            }
            compose.onNodeWithText("等待电脑授权").assertIsDisplayed()
            compose.onNodeWithText("取消配对").assertIsEnabled()
            compose.onNodeWithText("demo-code").assertDoesNotExist()
            capture("approval")
        } finally {
            compose.runOnUiThread { model.viewModelScope.cancel() }
            app.getSharedPreferences("peer-auto-receive", 0).edit().remove(id).commit()
            NativeGraft.call(File(app.filesDir, "spaces/$id").path, "close")
            File(app.filesDir, "spaces/$id").deleteRecursively()
        }
    }

    @Test
    fun peerProgressShowsBytesAndKeepsValidationSeparateFromCompletion() {
        val application = compose.activity.application
        val id = "peer-progress-${UUID.randomUUID()}"
        lateinit var model: EidosModel
        val base = PeerSyncProgress(spaceName = "个人知识库", fingerprint = "air", remoteId = "shared")
        val state = mutableStateOf(AppState(spaceId = id, peerBusy = true,
            peerDevices = listOf(PeerDevice("air", "MacBook Air")),
            peerSpaces = listOf(PeerSpace("shared", "个人知识库", "https://127.0.0.1:1", "air")),
            peerAvailability = mapOf("air" to PeerAvailability(true, setOf("shared"))), peerProgress = base))
        fun capture(name: String) {
            compose.onRoot().captureToImage().asAndroidBitmap().let { bitmap ->
                File(application.cacheDir, "peer-progress-$name.png").outputStream().use {
                    bitmap.compress(android.graphics.Bitmap.CompressFormat.PNG, 100, it)
                }
            }
        }
        try {
            compose.runOnUiThread {
                model = EidosModel(application, SpaceRepository(application, id))
                compose.activity.setContent { MaterialTheme(colorScheme = eidosColorScheme()) { SyncScreen(state.value, model) } }
            }
            compose.onNodeWithText(base.stage).assertIsDisplayed()
            capture("connecting")
            compose.runOnIdle { state.value = state.value.copy(peerProgress = base.copy(stage = "获取清单")) }
            compose.onNodeWithText("正在计算本次下载总量").assertIsDisplayed()
            capture("manifest")
            compose.runOnIdle { state.value = state.value.copy(peerProgress = base.copy(stage = "下载数据", downloadBytes = 1048576, downloadTotal = 4194304, downloadPlanned = true)) }
            compose.onNodeWithText("25%", substring = true).assertIsDisplayed()
            compose.onNodeWithText("停止同步").assertIsDisplayed()
            capture("transfer")
            compose.runOnIdle { state.value = state.value.copy(peerProgress = base.copy(stage = "写入文件", downloadBytes = 4194304, downloadTotal = 4194304, downloadPlanned = true)) }
            compose.onNodeWithText("写入文件").assertIsDisplayed()
            compose.onNodeWithText("100%", substring = true).assertDoesNotExist()
            compose.onNodeWithText("正在计算本次下载总量").assertDoesNotExist()
            capture("materialize")
            compose.runOnIdle { state.value = state.value.copy(peerProgress = base.copy(stage = "正在完成下载", downloadBytes = 4194304, downloadTotal = 4194304)) }
            compose.onNodeWithText("正在完成下载").assertIsDisplayed()
            compose.onNodeWithText("100%", substring = true).assertDoesNotExist()
            capture("validation")
            compose.runOnIdle { state.value = state.value.copy(peerBusy = false, peerProgress = base.copy(stage = "同步未完成", error = "data.eidos 数据校验未通过，请重试。", finishedAt = 1)) }
            compose.onNodeWithText("data.eidos 数据校验未通过，请重试。").assertIsDisplayed()
            capture("failure")
            compose.runOnIdle { state.value = state.value.copy(
                peerLocalSpaces = listOf(PeerLocalSpace(id, "个人知识库", "air", "shared", System.currentTimeMillis(), listOf("files.eidos"))),
                peerProgress = base.copy(stage = "同步完成", finishedAt = 1, warning = "files.eidos 已保留，需要电脑端支持的功能，暂无法在本机打开。")) }
            compose.onNodeWithText("同步完成").assertIsDisplayed()
            compose.onNodeWithText("files.eidos 已保留", substring = true).assertIsDisplayed()
            compose.onNodeWithText("停止同步").assertDoesNotExist()
            capture("completed")
            compose.runOnIdle { state.value = state.value.copy(peerProgress = null) }
            compose.onNodeWithText("files.eidos 已保留", substring = true).assertIsDisplayed()
            capture("persistent-warning")
        } finally {
            compose.runOnUiThread { model.viewModelScope.cancel() }
            NativeGraft.call(File(application.filesDir, "spaces/$id").path, "close")
            File(application.filesDir, "spaces/$id").deleteRecursively()
        }
    }

    @Test
    fun pairingRemainsReachableWithLargeTextInLandscape() {
        val application = compose.activity.application
        val id = "sync-large-text-${UUID.randomUUID()}"
        lateinit var model: EidosModel
        var initialized = false
        val orientation = compose.activity.requestedOrientation
        try {
            compose.runOnUiThread {
                compose.activity.requestedOrientation = android.content.pm.ActivityInfo.SCREEN_ORIENTATION_LANDSCAPE
            }
            compose.waitUntil(10000) { compose.activity.resources.configuration.orientation == android.content.res.Configuration.ORIENTATION_LANDSCAPE }
            compose.runOnUiThread {
                model = EidosModel(application, SpaceRepository(application, id))
                initialized = true
                compose.activity.setContent {
                    val density = androidx.compose.ui.platform.LocalDensity.current
                    androidx.compose.runtime.CompositionLocalProvider(
                        androidx.compose.ui.platform.LocalDensity provides androidx.compose.ui.unit.Density(density.density, fontScale = 2f)
                    ) { MaterialTheme(colorScheme = eidosColorScheme()) { SyncScreen(AppState(spaceId = id), model) } }
                }
            }
            compose.onNodeWithText("扫描配对二维码").performScrollTo().assertIsDisplayed().assertIsEnabled()
            compose.onNodeWithText("使用配对码").performScrollTo().performClick()
            compose.onNodeWithText("配对码").performScrollTo().assertIsDisplayed()
            compose.onRoot().captureToImage().asAndroidBitmap().let { bitmap ->
                File(application.cacheDir, "sync-large-text-landscape.png").outputStream().use {
                    bitmap.compress(android.graphics.Bitmap.CompressFormat.PNG, 100, it)
                }
            }
        } finally {
            compose.runOnUiThread { if (initialized) model.viewModelScope.cancel(); compose.activity.requestedOrientation = orientation }
            NativeGraft.call(File(application.filesDir, "spaces/$id").path, "close")
            File(application.filesDir, "spaces/$id").deleteRecursively()
        }
    }

    @Test
    fun downloadProgressKeepsTheFollowingActionInPlace() {
        val progress = mutableStateOf<DownloadProgress?>(null)
        compose.activity.setContent {
            MaterialTheme {
                androidx.compose.foundation.layout.Column {
                    DownloadProgressView(progress.value)
                    androidx.compose.material3.Text("下载到本机")
                }
            }
        }
        val before = compose.onNodeWithText("下载到本机").fetchSemanticsNode().boundsInRoot
        compose.runOnIdle { progress.value = DownloadProgress("测试", "正在下载并写入文件", 1048576) }
        compose.onNodeWithText("正在下载并写入文件").assertIsDisplayed()
        compose.onNodeWithText("已接收", substring = true).assertIsDisplayed()
        assertEquals(before, compose.onNodeWithText("下载到本机").fetchSemanticsNode().boundsInRoot)
        compose.runOnIdle { progress.value = null }
        compose.onNodeWithText("已接收", substring = true).assertDoesNotExist()
        assertEquals(before, compose.onNodeWithText("下载到本机").fetchSemanticsNode().boundsInRoot)
    }

    @Test
    fun deviceSelectionScopesSpacesAndRetainsOfflineCopies() {
        val application = compose.activity.application
        val id = "sync-design-${UUID.randomUUID()}"
        lateinit var model: EidosModel
        val state = mutableStateOf(AppState(spaceId = id, graft = GraftState(true, false),
            peerProgress = PeerSyncProgress(spaceName = "旧 Space", error = "Space is closed", finishedAt = 1)))
        try {
            compose.runOnUiThread {
                model = EidosModel(application, SpaceRepository(application, id))
                compose.activity.setContent { MaterialTheme(colorScheme = eidosColorScheme()) { SyncScreen(state.value, model) } }
            }
            compose.onNodeWithText("扫码连接空间").assertIsDisplayed()
            compose.onNodeWithText("旧 Space").assertDoesNotExist()
            compose.onNodeWithText("Space is closed").assertDoesNotExist()
            compose.onNodeWithText("本地版本").assertDoesNotExist()
            compose.onNodeWithText("扫描配对二维码").performScrollTo().assertIsEnabled()
            compose.runOnIdle {
                state.value = state.value.copy(
                    peerDevices = listOf(PeerDevice("air", "MacBook Air"), PeerDevice("mini", "Mac mini")),
                    peerAvailability = mapOf("air" to PeerAvailability(true, setOf("shared", "work")), "mini" to PeerAvailability(true, setOf("shared"))),
                    peerSpaces = listOf(PeerSpace("shared", "个人知识库", "https://127.0.0.1:1", "air"),
                        PeerSpace("work", "工作笔记", "https://127.0.0.1:1", "air"),
                        PeerSpace("shared", "另一台电脑的资料", "https://127.0.0.1:2", "mini")),
                    peerLocalSpaces = listOf(PeerLocalSpace(id, "个人知识库", "air", "shared", System.currentTimeMillis()))
                )
            }
            compose.onNodeWithText("MacBook Air").assertIsDisplayed()
            compose.onNodeWithText("空间同步").assertDoesNotExist()
            compose.onNodeWithText("立即同步").assertIsEnabled()
            compose.onNodeWithText("连接其他空间").assertDoesNotExist()
            compose.onNodeWithText("工作笔记").assertDoesNotExist()
            compose.onNodeWithText("MacBook Air").performClick()
            compose.onNodeWithText("设备管理").assertIsDisplayed()
            compose.onNodeWithText("当前连接").performClick()
            compose.onNodeWithText("选择设备").assertIsEnabled()
            compose.onNodeWithText("这台电脑的 Spaces").performClick()
            compose.onNodeWithText("工作笔记").assertIsDisplayed()
            compose.onNodeWithText("另一台电脑的资料").assertDoesNotExist()
            compose.onNodeWithText("下载").assertIsEnabled()
            compose.onNodeWithText("扫描配对二维码").assertDoesNotExist()
            val shortList = state.value.peerSpaces
            compose.runOnIdle {
                state.value = state.value.copy(peerSpaces = shortList + (1..20).map { PeerSpace("extra-$it", "资料 $it", "https://127.0.0.1:1", "air") })
            }
            compose.onNodeWithText("资料 20").performScrollTo().assertIsDisplayed()
            compose.onNodeWithText("MacBook Air").assertIsDisplayed()
            compose.runOnIdle { state.value = state.value.copy(peerSpaces = shortList,
                peerProgress = PeerSyncProgress(spaceName = "个人知识库", fingerprint = "air", remoteId = "shared", error = "Space is closed", finishedAt = 1)) }
            compose.onNodeWithText("个人知识库").performScrollTo()
            compose.onNodeWithText("电脑已关闭此 Space。请重新打开并开启设备同步，再重试。").assertIsDisplayed()
            compose.onNodeWithText("Space is closed").assertDoesNotExist()
            compose.onRoot().captureToImage().asAndroidBitmap().let { bitmap ->
                File(application.cacheDir, "sync-device-spaces.png").outputStream().use { bitmap.compress(android.graphics.Bitmap.CompressFormat.PNG, 100, it) }
            }
            compose.onNodeWithText("MacBook Air").performClick()
            compose.onNodeWithText("选择设备").assertIsDisplayed()
            compose.onNode(hasText("MacBook Air") and isSelected()).assertIsDisplayed()
            // (choosing sheet opened from the non-focused device header)
            compose.onNodeWithText("Mac mini").performClick()
            compose.waitForIdle()
            compose.onNodeWithText("另一台电脑的资料").assertIsDisplayed()
            compose.onNodeWithText("电脑已关闭此 Space。请重新打开并开启设备同步，再重试。").assertDoesNotExist()
            compose.onNodeWithText("个人知识库").assertDoesNotExist()
            compose.onNodeWithText("工作笔记").assertDoesNotExist()
            compose.onNodeWithText("Mac mini").performClick()
            compose.onNodeWithText("MacBook Air").performClick()
            compose.waitForIdle()
            compose.runOnIdle { state.value = state.value.copy(peerAvailability = mapOf("air" to PeerAvailability(false))) }
            compose.onNodeWithText("空间同步").assertDoesNotExist()
            compose.onNodeWithText("立即同步").assertDoesNotExist()
            compose.onNodeWithText("重新连接").assertIsEnabled()
            compose.onNodeWithText("MacBook Air").performClick()
            compose.onNodeWithText("设备管理").assertIsDisplayed()
            compose.onNodeWithText("当前连接").performClick()
            compose.onNodeWithText("这台电脑的 Spaces").performClick()
            compose.onNodeWithText("下载").assertIsNotEnabled()
            compose.onNodeWithText("管理此设备").assertDoesNotExist()
            compose.onNodeWithText("解除配对").assertDoesNotExist()
            compose.onNodeWithContentDescription("设备操作").performClick()
            compose.onNodeWithText("刷新设备状态").assertIsEnabled()
            compose.onNodeWithText("解除配对").performClick()
            compose.onNodeWithText("解除与「MacBook Air」的配对？").assertIsDisplayed()
            compose.onNodeWithText("取消").performClick()
            compose.onNodeWithText("个人知识库").assertIsDisplayed()
            compose.onNodeWithContentDescription("个人知识库 操作").performClick()
            compose.onNodeWithText("本地版本").assertIsDisplayed()
            androidx.test.platform.app.InstrumentationRegistry.getInstrumentation().uiAutomation.performGlobalAction(android.accessibilityservice.AccessibilityService.GLOBAL_ACTION_BACK)
            compose.waitUntil(5000) { compose.onAllNodesWithText("本地版本").fetchSemanticsNodes().isEmpty() }
            compose.onNodeWithText("MacBook Air").performClick()
            compose.onNodeWithText("连接新设备").performClick()
            compose.onAllNodes(hasText("电脑已关闭此 Space。请重新打开并开启设备同步，再重试。") and hasAnyAncestor(isDialog())).assertCountEquals(0)
            compose.onNodeWithText("使用配对码").performClick()
            compose.onNodeWithText("输入配对码").assertIsDisplayed()
            compose.onNode(isDialog()).captureToImage().asAndroidBitmap().let { bitmap ->
                File(application.cacheDir, "sync-pairing-clean.png").outputStream().use { bitmap.compress(android.graphics.Bitmap.CompressFormat.PNG, 100, it) }
            }
        } finally {
            compose.runOnUiThread { model.viewModelScope.cancel() }
            NativeGraft.call(File(application.filesDir, "spaces/$id").path, "close")
            File(application.filesDir, "spaces/$id").deleteRecursively()
        }
    }
}
