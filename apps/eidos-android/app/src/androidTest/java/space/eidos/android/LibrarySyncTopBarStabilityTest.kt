package space.eidos.android

import androidx.activity.compose.setContent
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.lifecycle.viewModelScope
import java.io.File
import java.util.UUID
import kotlinx.coroutines.cancel
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test

/**
 * Regression: the global settings gear must not jump when switching between the
 * library (资料) and sync (同步) tabs. The library renders it inside the Scaffold
 * TopAppBar while the sync landing is inside the content area, so both layouts must
 * place the button at exactly the same bounds.
 */
class LibrarySyncTopBarStabilityTest {
    @get:Rule val compose = createAndroidComposeRule<MainActivity>()

    private fun gearBounds(): Rect? =
        compose.onAllNodesWithTag("global-settings-button")
            .fetchSemanticsNodes()
            .firstOrNull()
            ?.boundsInRoot

    private fun awaitGear(reference: Rect) {
        var last: Rect? = null
        repeat(200) {
            compose.waitForIdle()
            last = gearBounds()
            if (last == reference) return
            android.os.SystemClock.sleep(50)
        }
        assertEquals(reference, last)
    }

    /** Sample the gear through the transition; any intermediate frame must already match. */
    private fun sampleTransition(reference: Rect) {
        repeat(30) {
            val bounds = gearBounds()
            assertEquals(reference, bounds)
            android.os.SystemClock.sleep(20)
            compose.waitForIdle()
        }
        awaitGear(reference)
    }

    private fun clickTab(label: String) {
        compose.onNode(hasText(label) and hasAnyAncestor(hasTestTag("library-navigation")))
            .assertIsDisplayed()
            .performClick()
    }

    @Test fun globalSettingsButtonKeepsBoundsAcrossLibraryAndSyncTabs(): Unit = runBlocking {
        val app = compose.activity.application
        val id = "topbar-stability-${UUID.randomUUID()}"
        val repository = SpaceRepository(app, id)
        lateinit var model: EidosModel
        try {
            compose.runOnUiThread {
                model = EidosModel(app, repository)
                compose.activity.setContent { EidosApp(model) }
            }
            compose.waitUntil(15000) {
                !model.state.value.busy && model.state.value.tab == MainTab.Files &&
                    model.state.value.folder.isEmpty()
            }
            compose.waitForIdle()
            val reference = gearBounds()
            assertNotNull(reference)
            val bounds = checkNotNull(reference)
            android.util.Log.i("TopBarBounds", "Reference: $bounds")
            assertTrue(bounds.width > 0f && bounds.height > 0f)

            // 资料 -> 同步 (sampled through the switch), then settle.
            clickTab(tr("同步"))
            sampleTransition(bounds)
            compose.waitUntil(15000) { model.state.value.tab == MainTab.Sync }
            awaitGear(bounds)

            // 同步 -> 资料.
            clickTab(tr("资料"))
            sampleTransition(bounds)
            compose.waitUntil(15000) { model.state.value.tab == MainTab.Files }
            awaitGear(bounds)

            // One more round trip to catch one-shot relayouts on re-entry.
            clickTab(tr("同步"))
            sampleTransition(bounds)
            compose.waitUntil(15000) { model.state.value.tab == MainTab.Sync }
            awaitGear(bounds)
            clickTab(tr("资料"))
            sampleTransition(bounds)
            compose.waitUntil(15000) { model.state.value.tab == MainTab.Files && !model.state.value.busy }
            awaitGear(bounds)
        } finally {
            compose.runOnUiThread { compose.activity.setContent {}; model.viewModelScope.cancel() }
            repository.close()
            app.deleteSharedPreferences("space-$id")
            File(app.filesDir, "spaces/$id").deleteRecursively()
        }
    }
}
