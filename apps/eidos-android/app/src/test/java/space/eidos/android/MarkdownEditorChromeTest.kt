package space.eidos.android

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class MarkdownEditorChromeTest {
    private fun file(name: String) = SpaceFile("notes/$name", name, false, 0, 1)

    @Test
    fun displayNameDropsMarkdownSuffixOnly() {
        assertEquals("南京散步路线", markdownDisplayName(file("南京散步路线.md")))
        assertEquals("weekly", markdownDisplayName(file("weekly.markdown")))
        assertEquals("Weekly", markdownDisplayName(file("Weekly.MD")))
        assertEquals("a.md.notes", markdownDisplayName(file("a.md.notes.md")))
    }

    @Test
    fun saveStatesAreTheClosedSetTheWebSideReports() {
        assertEquals(setOf("idle", "saving", "saved", "error"), MARKDOWN_SAVE_STATES)
        assertTrue("editing" !in MARKDOWN_SAVE_STATES)
    }
}
