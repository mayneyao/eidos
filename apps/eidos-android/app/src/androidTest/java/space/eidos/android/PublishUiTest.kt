package space.eidos.android

import androidx.activity.compose.setContent
import androidx.compose.material3.MaterialTheme
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import java.io.File
import java.util.UUID
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test

/**
 * Eidos Publish is temporarily removed from the mobile UI. The dormant
 * implementation (PublishScreen, PublicationStore, SpaceRepository.publishFile)
 * is kept, but no entry point may reach it.
 */
class PublishUiTest {
    @get:Rule val compose = createAndroidComposeRule<MainActivity>()

    @Test
    fun publishIsNotReachableFromFileMenus() {
        val application = compose.activity.application
        val id = "publish-ui-${UUID.randomUUID()}"
        val repository = SpaceRepository(application, id)
        try {
            val path = runBlocking { repository.create("", "Publish menu note", "markdown") }
            val file = runBlocking { repository.file(path) }
            compose.runOnUiThread {
                compose.activity.setContent {
                    MaterialTheme(colorScheme = eidosColorScheme()) {
                        FileRow(
                            file,
                            true,
                            {},
                            {},
                            false,
                            {},
                            {},
                            PluginOpenWithRegistry(emptyList()),
                            { _, _ -> },
                            rename = {},
                        )
                    }
                }
            }
            compose.onNodeWithText("Publish menu note").performTouchInput { longClick() }
            compose.onNodeWithText("发布").assertDoesNotExist()
            compose.onNodeWithText("发布网页").assertDoesNotExist()
            compose.onNodeWithText("导出").performScrollTo().assertIsDisplayed()
            compose.onNodeWithContentDescription("关闭").performClick()
        } finally {
            NativeGraft.call(File(application.filesDir, "spaces/$id").path, "close")
            File(application.filesDir, "spaces/$id").deleteRecursively()
        }
    }

    @Test
    fun bindingsDoNotCrossAccountBoundaries() {
        val context = compose.activity
        val space = "publication-store-${UUID.randomUUID()}"
        val alice = PublicationStore(context, space, "alice")
        val bob = PublicationStore(context, space, "bob")
        val binding =
            PublicationBinding(
                "note",
                "alice-publication",
                "https://fixture.eidos.ink/note",
                "private",
                true,
            )
        alice.save("note.md", binding)
        assertEquals(binding, alice.load("note.md"))
        assertEquals(null, bob.load("note.md"))
        context.getSharedPreferences("publications-$space", 0).edit().clear().commit()
    }
}
