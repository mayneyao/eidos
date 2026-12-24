package space.eidos.android

import android.view.WindowManager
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
import org.junit.Assume
import org.junit.Rule
import org.junit.Test

/**
 * Empty-trash confirmation against UUID-isolated local Space fixtures. Nothing
 * touches a real Space, a real screen lock, or real credentials: every file is
 * created under `spaces/<uuid>` and removed in `finally`, and the device
 * credential prompt is exercised only through the system's own result
 * contract. Screenshots land in `cacheDir/empty-trash-*.png`.
 *
 * Fail-closed expectations, mirroring the local-Space deletion flow:
 * cancelling the confirmation, having no screen lock set, cancelling or
 * failing the system credential prompt, or receiving a stale result must
 * never delete anything.
 */
class EmptyTrashTest {
    @get:Rule val compose = createAndroidComposeRule<MainActivity>()

    private fun EidosModel.awaitIdle() =
        compose.waitUntil(20_000) { !state.value.busy && !state.value.peerBusy }

    private fun capture(app: android.app.Application, name: String) {
        compose.waitForIdle()
        android.os.SystemClock.sleep(400)
        val bitmap = checkNotNull(
            InstrumentationRegistry.getInstrumentation().uiAutomation.takeScreenshot()
        ) { "screenshot unavailable for $name" }
        val file = File(app.cacheDir, "empty-trash-$name.png")
        try {
            file.outputStream().use { bitmap.compress(android.graphics.Bitmap.CompressFormat.PNG, 100, it) }
        } finally {
            bitmap.recycle()
        }
        assertTrue("screenshot $name missing", file.exists() && file.length() > 0)
    }

    private class Fixture(
        val app: android.app.Application,
        val id: String,
        val repository: SpaceRepository,
        var model: EidosModel? = null,
    ) {
        val root: File get() = File(app.filesDir, "spaces/$id")
        val trashRoot: File get() = File(app.filesDir, "trash-$id")

        fun trashPayloads(): List<File> =
            if (trashRoot.isDirectory) trashRoot.walkTopDown().filter { it.name == "payload" }.toList() else emptyList()

        suspend fun close() {
            repository.close()
            root.deleteRecursively()
            trashRoot.deleteRecursively()
            File(app.filesDir, "drafts-$id").deleteRecursively()
            File(app.filesDir, "staging/$id").deleteRecursively()
            app.deleteSharedPreferences("space-$id")
        }
    }

    private suspend fun fixture(names: List<String>): Fixture {
        val app = compose.activity.application
        val id = "empty-trash-${UUID.randomUUID()}"
        val repository = SpaceRepository(app, id)
        val fixture = Fixture(app, id, repository)
        names.forEach { name ->
            val path = repository.create("", name, "markdown")
            fixture.repository.trash(path)
        }
        return fixture
    }

    private fun Fixture.launchModel() {
        compose.runOnUiThread {
            compose.activity.window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
            val instance = EidosModel(app, repository)
            model = instance
            compose.activity.setContent { EidosApp(instance) }
        }
        model!!.awaitIdle()
    }

    private suspend fun Fixture.teardown() {
        compose.runOnUiThread {
            compose.activity.setContent {}
            model?.viewModelScope?.cancel()
        }
        close()
    }

    /** Open Settings → Trash and wait until the fixture entries are listed. */
    private fun openTrash(expected: Int) {
        compose.onNodeWithContentDescription(tr("设置")).performClick()
        compose.onNodeWithText(tr("回收站")).performScrollTo().performClick()
        compose.waitUntil(15_000) {
            compose.onAllNodesWithTag("trash-list").fetchSemanticsNodes().isNotEmpty() ||
                compose.onAllNodesWithText(tr("回收站是空的")).fetchSemanticsNodes().isNotEmpty()
        }
        if (expected > 0) {
            compose.waitUntil(15_000) {
                compose.onAllNodesWithTag("trash-empty-entry").fetchSemanticsNodes().isNotEmpty()
            }
        }
    }

    private fun openEmptyConfirm() {
        compose.onNodeWithTag("trash-empty-entry").performClick()
        compose.onNodeWithTag("trash-empty-title").assertIsDisplayed()
        compose.onNodeWithText(tr("验证身份并清空")).assertExists()
    }

    /** System credential prompt back/cancel: dismisses it without authenticating. */
    private fun cancelCredentialPrompt() {
        val device = InstrumentationRegistry.getInstrumentation().uiAutomation
        val deadline = System.currentTimeMillis() + 15_000
        while (System.currentTimeMillis() < deadline) {
            val root = runCatching { device.rootInActiveWindow }.getOrNull()
            if (root?.packageName?.toString() in setOf("com.android.settings", "com.android.systemui", "com.google.android.settings")) {
                InstrumentationRegistry.getInstrumentation().sendKeyDownUpSync(
                    android.view.KeyEvent.KEYCODE_BACK
                )
                return
            }
            android.os.SystemClock.sleep(200)
        }
        fail("system credential prompt never appeared")
    }

    @Test fun emptyStateHasNoEmptyEntry(): Unit = runBlocking {
        val fixture = fixture(emptyList())
        try {
            fixture.launchModel()
            openTrash(expected = 0)
            compose.onNodeWithText(tr("回收站是空的")).assertIsDisplayed()
            compose.onNodeWithTag("trash-empty-entry").assertDoesNotExist()
            capture(fixture.app, "empty-state")
        } finally {
            fixture.teardown()
        }
    }

    @Test fun cancellingConfirmationKeepsEveryEntry(): Unit = runBlocking {
        val fixture = fixture(listOf("待清空甲", "待清空乙"))
        try {
            fixture.launchModel()
            openTrash(expected = 2)
            compose.onNodeWithTag("trash-empty-entry").assertIsDisplayed()
            capture(fixture.app, "list")
            openEmptyConfirm()
            capture(fixture.app, "confirm")
            compose.onNodeWithTag("trash-empty-cancel").performClick()
            compose.waitForIdle()
            compose.onNodeWithTag("trash-empty-entry").assertIsDisplayed()
            assertEquals(2, fixture.trashPayloads().size)
            assertEquals(2, fixture.model!!.state.value.trashEntries.size)
        } finally {
            fixture.teardown()
        }
    }

    @Test fun noScreenLockNeverEmptiesTrash(): Unit = runBlocking {
        val fixture = fixture(listOf("无锁保留"))
        try {
            val keyguard = compose.activity.getSystemService(android.app.KeyguardManager::class.java)
            Assume.assumeFalse("device has a secure screen lock; skipping insecure-device case", keyguard.isDeviceSecure)
            fixture.launchModel()
            openTrash(expected = 1)
            openEmptyConfirm()
            compose.onNodeWithText(tr("验证身份并清空")).performClick()
            compose.onNodeWithText(tr("请先在手机系统设置中设置锁屏密码，再清空回收站")).assertExists()
            capture(fixture.app, "no-lock")
            assertEquals(1, fixture.trashPayloads().size)
            compose.onNodeWithText(tr("知道了")).performClick()
            fixture.model!!.awaitIdle()
            assertEquals(1, fixture.trashPayloads().size)
            assertEquals(1, fixture.model!!.state.value.trashEntries.size)
        } finally {
            fixture.teardown()
        }
    }

    @Test fun cancellingCredentialPromptKeepsEveryEntry(): Unit = runBlocking {
        val fixture = fixture(listOf("取消验证保留"))
        try {
            val keyguard = compose.activity.getSystemService(android.app.KeyguardManager::class.java)
            Assume.assumeTrue("device has no secure screen lock; cannot show the credential prompt", keyguard.isDeviceSecure)
            fixture.launchModel()
            openTrash(expected = 1)
            openEmptyConfirm()
            compose.onNodeWithText(tr("验证身份并清空")).performClick()
            cancelCredentialPrompt()
            compose.waitUntil(15_000) {
                compose.onAllNodesWithTag("trash-empty-title").fetchSemanticsNodes().isNotEmpty()
            }
            fixture.model!!.awaitIdle()
            assertEquals(1, fixture.trashPayloads().size)
            assertEquals(1, fixture.model!!.state.value.trashEntries.size)
        } finally {
            fixture.teardown()
        }
    }

    /** With a secure test emulator, exercise the full Android prompt using
     * -e confirmEmptyOnEmulator true and confirm outside the test process.
     * Ordinary runs exercise the model with the same snapshot. */
    @Test fun verifiedEmptyRemovesOnlyTemporarySpaceTrash(): Unit = runBlocking {
        val fixture = fixture(listOf("将被清空甲", "将被清空乙"))
        val bystanderId = "empty-trash-keep-${UUID.randomUUID()}"
        val bystander = SpaceRepository(fixture.app, bystanderId)
        try {
            val bystanderPath = bystander.create("", "旁观保留", "markdown")
            bystander.trash(bystanderPath)

            val state = fixture.repository.trashEntries()
            assertEquals(2, state.size)
            fixture.launchModel()
            val model = fixture.model!!
            openTrash(expected = 2)
            openEmptyConfirm()
            if (InstrumentationRegistry.getArguments().getString("confirmEmptyOnEmulator") == "true") {
                check(android.os.Build.MODEL.contains("sdk_gphone"))
                compose.onNodeWithText(tr("验证身份并清空")).performClick()
                compose.waitUntil(60_000) { model.state.value.trashEntries.isEmpty() }
            } else {
                compose.runOnUiThread { model.emptyTrashAfterUnlock(fixture.id, state.map { it.id }.toSet()) }
            }
            model.awaitIdle()
            compose.waitUntil(15_000) { model.state.value.trashEntries.isEmpty() }
            compose.onNodeWithText(tr("回收站是空的")).assertIsDisplayed()
            compose.onNodeWithTag("trash-empty-entry").assertDoesNotExist()
            capture(fixture.app, "emptied")
            assertTrue("fixture payloads remain", fixture.trashPayloads().isEmpty())
            assertEquals(1, bystander.trashEntries().size)
        } finally {
            try { bystander.close() } catch (_: Exception) { }
            File(fixture.app.filesDir, "spaces/$bystanderId").deleteRecursively()
            File(fixture.app.filesDir, "trash-$bystanderId").deleteRecursively()
            File(fixture.app.filesDir, "drafts-$bystanderId").deleteRecursively()
            File(fixture.app.filesDir, "staging/$bystanderId").deleteRecursively()
            fixture.app.deleteSharedPreferences("space-$bystanderId")
            fixture.teardown()
        }
    }
}
