package space.eidos.android

import androidx.activity.compose.setContent
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.lifecycle.viewModelScope
import java.io.File
import java.util.UUID
import kotlinx.coroutines.cancel
import kotlinx.coroutines.runBlocking
import org.junit.Rule
import org.junit.Test

class SyncUiTest {
    @get:Rule val compose = createAndroidComposeRule<MainActivity>()

    @Test
    fun lanOnboardingDoesNotExposeAccountCloudOrPublish() {
        val id = "lan-ui-${UUID.randomUUID()}"
        val application = compose.activity.application
        val repository = SpaceRepository(application, id)
        lateinit var model: EidosModel
        runBlocking { repository.create("", "Local note", "markdown") }
        fun startPairing() {
            val state = model.state.value
            val linked = state.peerLocalSpaces.firstOrNull { it.id == state.spaceId }
            val computer = state.peerDevices.firstOrNull { it.fingerprint == linked?.fingerprint }
            if (computer != null) {
                compose.onNodeWithText(computer.name).performClick()
                // Approved design: device row -> 设备管理 page -> current-device sheet.
                compose.onNodeWithText("当前连接").performClick()
            } else compose.onNodeWithContentDescription("选择设备").performClick()
            compose.onNodeWithText("连接新设备").performClick()
        }
        try {
            compose.runOnUiThread {
                model = EidosModel(application, repository)
                compose.activity.setContent { EidosApp(model) }
            }
            compose.waitUntil(15_000) { !model.state.value.busy }
            compose.onNode(hasText("同步") and hasClickAction()).performClick()
            if (model.state.value.peerDevices.isNotEmpty()) {
                startPairing()
            }
            compose.onNodeWithText("扫描配对二维码").performScrollTo().assertIsEnabled()
            if (model.state.value.peerDevices.isEmpty()) {
                compose.onNodeWithText("扫码连接空间").assertIsDisplayed()
                val manual = compose.onNodeWithText("使用配对码").assertIsDisplayed()
                val bounds = manual.fetchSemanticsNode().boundsInRoot
                val fullHeight = manual.fetchSemanticsNode().size.height
                org.junit.Assert.assertEquals(fullHeight.toFloat(), bounds.height, 1f)
                compose.waitForIdle()
                val instrumentation = androidx.test.platform.app.InstrumentationRegistry.getInstrumentation()
                val bitmap = instrumentation.uiAutomation.takeScreenshot()
                File(application.getExternalFilesDir(null), "pair.png").outputStream().use {
                    bitmap.compress(android.graphics.Bitmap.CompressFormat.PNG, 100, it)
                }
                bitmap.recycle()
                compose.onNodeWithContentDescription("返回").performClick()
                compose.onNode(hasText("资料") and hasClickAction()).assertIsSelected()
                compose.onNode(hasText("同步") and hasClickAction()).performClick()
            }
            compose.onNodeWithContentDescription("账号与登录").assertDoesNotExist()
            compose.onNodeWithText("云端 Space").assertDoesNotExist()
            compose.onNodeWithText("使用配对码").performScrollTo().performClick()
            compose.onNodeWithText("配对码").performTextInput("unfinished-pairing")
            compose.onNodeWithContentDescription("返回同步").performClick()
            compose.onNode(hasText("资料") and hasClickAction()).performClick()
            compose.onNode(hasText("同步") and hasClickAction()).performClick()
            if (model.state.value.peerDevices.isNotEmpty()) {
                startPairing()
            }
            compose.onNodeWithText("使用配对码").performScrollTo().performClick()
            compose.onNodeWithText("unfinished-pairing").performScrollTo().assertExists()
            compose.onNodeWithText("同步设置").assertDoesNotExist()
        } finally {
            compose.runOnUiThread { model.viewModelScope.cancel() }
            runBlocking { repository.close() }
            File(application.filesDir, "spaces/$id").deleteRecursively()
        }
    }
}
