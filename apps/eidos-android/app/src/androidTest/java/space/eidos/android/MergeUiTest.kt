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
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Assume
import org.junit.Rule
import org.junit.Test

class MergeUiTest {
    @get:Rule val compose = createAndroidComposeRule<MainActivity>()

    @Test fun previewsResumesAndChoosesRemoteVersion() = exercise(false)

    @Test fun abortRestoresLocalVersion() = exercise(true)

    @Test fun keepsBothWithoutReplacingExistingNote() = exercise(false, true)

    @Test fun explicitCopySurvivesAbort() = exercise(true, true)

    private fun exercise(abort: Boolean, both: Boolean = false) {
        val base = InstrumentationRegistry.getArguments().getString("graftRemoteUrl")
        Assume.assumeNotNull(base)
        val context = compose.activity.application
        val id = "merge-ui-${UUID.randomUUID()}"
        val repository = SpaceRepository(context, id)
        val peer = File(context.cacheDir, "$id-peer").apply { mkdirs() }
        val url = "$base/android/$id"
        var model: EidosModel? = null
        try {
            runBlocking {
                repository.create("", "南京散步路线", "markdown")
                if (both) repository.create("", "南京散步路线 (远端副本)", "markdown")
                repository.connectRemote(url, "ephemeral-test-token")
                repository.syncRemote(true)
                NativeGraft.call(
                    peer.path,
                    "clone",
                    JSONObject().put("url", "graft+$url").put("token", "ephemeral-test-token"),
                )
                File(peer, "南京散步路线.md").writeText("从五台山出发，途经山外书店。")
                NativeGraft.call(peer.path, "checkpoint")
                NativeGraft.call(peer.path, "push")
                repository.saveText(repository.readText("南京散步路线.md").copy(text = "从先锋书店出发，沿广州路向西走。"))
            }
            fun mount() {
                compose.runOnUiThread {
                    compose.activity.setContent {}
                    model?.viewModelScope?.cancel()
                    model = EidosModel(context, SpaceRepository(context, id))
                    val current = model!!
                    compose.activity.setContent { androidx.compose.runtime.key(current) { EidosApp(current) } }
                }
                compose.waitUntil(15_000) {
                    model?.state?.value?.busy == false && model?.state?.value?.spaceId == id
                }
            }
            mount()
            compose.onNodeWithText("同步").performClick()
            compose.waitUntil(15_000) {
                model?.state?.value?.busy == false && model?.state?.value?.graft != null
            }
            compose.onNodeWithText("自定义服务器").performScrollTo().performClick()
            if (model!!.state.value.graft?.syncStatus != "needs_merge") {
                compose.onNodeWithText("立即同步").performScrollTo().performClick()
                compose.waitUntil(30000) { !model!!.state.value.busy && model!!.state.value.graft?.syncStatus == "needs_merge" }
            }
            compose.onNodeWithText("检查并合并").performScrollTo().performClick()
            compose.waitUntil(30_000) {
                model?.state?.value?.mergeReview != null && model?.state?.value?.busy == false
            }
            assertEquals(1, model!!.state.value.mergeReview!!.unresolved)
            // Normal sync must defer without checkpointing an active merge.
            assertEquals("needs_merge", runBlocking { repository.syncRemote() })
            mount()
            assertNull(model!!.state.value.error)
            assertNotNull(model!!.state.value.mergeReview)
            compose.waitUntil(15_000) {
                model?.state?.value?.mergeComparison != null && model?.state?.value?.busy == false
            }
            compose.onNodeWithText("处理冲突").assertIsDisplayed()
            if (abort && !both) {
                compose.onNodeWithContentDescription("中止合并").performClick()
                compose.onNodeWithText("确认中止").performClick()
            } else {
                compose.onNodeWithText("从先锋书店出发，沿广州路向西走。").assertIsDisplayed()
                compose.onNodeWithText("从五台山出发，途经山外书店。").assertIsDisplayed()
                val option = if (both) "保留两份" else "远端"
                compose.onNodeWithText(option).performClick().assertIsSelected()
                compose.waitForIdle()
                android.os.SystemClock.sleep(450)
                val screenshot =
                    InstrumentationRegistry.getInstrumentation().uiAutomation.takeScreenshot()
                File(context.getExternalFilesDir(null), if (both) "merge-both.png" else "merge-review.png").outputStream().use {
                    screenshot.compress(android.graphics.Bitmap.CompressFormat.PNG, 100, it)
                }
                screenshot.recycle()
                compose.onNodeWithText("确认选择").performClick()
                compose.onAllNodesWithText("确认选择").onLast().performClick()
                compose.waitUntil(15_000) {
                    assertNull(model!!.state.value.error)
                    model?.state?.value?.mergeReview?.unresolved == 0 &&
                        model?.state?.value?.busy == false
                }
                if (abort) {
                    compose.onNodeWithContentDescription("中止合并").performClick()
                    compose.onNodeWithText("确认中止").performClick()
                } else compose.onNodeWithText("保存合并").performClick()
            }
            compose.waitUntil(15_000) {
                assertNull(model!!.state.value.error)
                model?.state?.value?.mergeReview == null && model?.state?.value?.busy == false
            }
            assertEquals(
                if (abort || both) "从先锋书店出发，沿广州路向西走。" else "从五台山出发，途经山外书店。",
                runBlocking { repository.readText("南京散步路线.md").text },
            )
            assertNull(runBlocking { repository.mergeReview() })
            if (both) {
                assertEquals("从五台山出发，途经山外书店。",
                    runBlocking { repository.readText("南京散步路线 (远端副本 2).md").text })
            }
            if (!abort) {
                assertEquals("pending", runBlocking { repository.graftStatus().syncStatus })
                assertEquals("synced", runBlocking { repository.syncRemote() })
                if (both) {
                    NativeGraft.call(peer.path, "configureRemote",
                        JSONObject().put("url", "graft+$url").put("token", "ephemeral-test-token"))
                    NativeGraft.call(peer.path, "fetch")
                    NativeGraft.call(peer.path, "fastForward")
                    assertEquals("从先锋书店出发，沿广州路向西走。", File(peer, "南京散步路线.md").readText())
                    assertEquals("从五台山出发，途经山外书店。", File(peer, "南京散步路线 (远端副本 2).md").readText())
                    assertEquals("", File(peer, "南京散步路线 (远端副本).md").readText())
                }
            }
        } finally {
            compose.runOnUiThread { model?.viewModelScope?.cancel() }
            runBlocking { repository.close() }
            NativeGraft.call(peer.path, "close")
            SyncProfileStore(context, id).clear()
            File(context.filesDir, "spaces/$id").deleteRecursively()
            peer.deleteRecursively()
        }
    }
}
