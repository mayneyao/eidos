package space.eidos.android

import java.io.File
import java.nio.file.Files
import java.util.UUID
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class TrashStorageTest {
    @get:Rule val temporary = TemporaryFolder()

    private fun fixture(now: Long = 1_700_000_000_000L): Triple<File, File, TrashStorage> {
        val root = temporary.newFolder("space-${UUID.randomUUID()}")
        val trashRoot = temporary.newFolder("trash-${UUID.randomUUID()}")
        return Triple(root, trashRoot, TrashStorage(root, trashRoot) { now })
    }

    private fun legacyEntry(root: File, trashRoot: File, path: String, content: String): String {
        val id = UUID.randomUUID().toString()
        val folder = File(trashRoot, id).apply { check(mkdir()) }
        File(folder, "path").writeText(path)
        File(folder, "payload").writeText(content)
        return id
    }

    @Test
    fun trashesFileWithMetadataAndRestoresItAfterRestart() {
        val (root, trashRoot, storage) = fixture()
        File(root, "note.md").writeText("hello")
        val entry = storage.trash("note.md", unsynced = true)
        assertFalse(File(root, "note.md").exists())
        val folder = File(trashRoot, entry.id)
        assertEquals("note.md", File(folder, "path").readText())
        assertEquals("hello", File(folder, "payload").readText())
        assertTrue(File(folder, "meta").readText().contains("unsynced=true"))
        // A fresh storage instance (process restart) sees the same entry.
        val restored = TrashStorage(root, trashRoot)
        assertEquals(listOf(entry.copy(unsynced = true)), restored.entries())
        assertEquals("note.md", restored.restore(entry.id, keepBoth = false))
        assertEquals("hello", File(root, "note.md").readText())
        assertTrue(restored.entries().isEmpty())
        assertFalse(folder.exists())
    }

    @Test
    fun readsLegacyPathPayloadEntries() {
        val (root, trashRoot, storage) = fixture()
        File(root, "current.md").writeText("current")
        val id = legacyEntry(root, trashRoot, "deleted/old.md", "old bytes")
        val entries = storage.entries()
        assertEquals(1, entries.size)
        val entry = entries.single()
        assertEquals(id, entry.id)
        assertEquals("deleted/old.md", entry.path)
        assertFalse(entry.directory)
        assertNull(entry.unsynced)
        assertTrue(entry.deletedAt > 0)
        // Offline undo works for legacy entries and recreates the folder.
        assertEquals("deleted/old.md", storage.restore(id, keepBoth = false))
        assertEquals("old bytes", File(root, "deleted/old.md").readText())
    }

    @Test
    fun trashesNonEmptyFolderRecursively() {
        val (root, trashRoot, storage) = fixture()
        File(root, "folder/sub").mkdirs()
        File(root, "folder/a.md").writeText("a")
        File(root, "folder/sub/b.eidos").writeBytes(byteArrayOf(1, 2, 3))
        val entry = storage.trash("folder")
        assertTrue(entry.directory)
        assertFalse(File(root, "folder").exists())
        assertEquals(listOf(entry), storage.entries())
        assertEquals("folder", storage.restore(entry.id, keepBoth = false))
        assertEquals("a", File(root, "folder/a.md").readText())
        assertArrayEquals(byteArrayOf(1, 2, 3), File(root, "folder/sub/b.eidos").readBytes())
    }

    @Test
    fun restoreConflictNullWithoutKeepBothAndKeepsBothWithIt() {
        val (root, trashRoot, storage) = fixture()
        File(root, "日记.eidos").writeText("trashed")
        val entry = storage.trash("日记.eidos")
        File(root, "日记.eidos").writeText("current")
        assertNull(storage.restore(entry.id, keepBoth = false))
        // Entry and both versions survive the refused restore.
        assertEquals(listOf(entry), storage.entries())
        assertEquals("current", File(root, "日记.eidos").readText())
        assertEquals("日记（恢复）.eidos", storage.restore(entry.id, keepBoth = true))
        assertEquals("current", File(root, "日记.eidos").readText())
        assertEquals("trashed", File(root, "日记（恢复）.eidos").readText())
        assertTrue(storage.entries().isEmpty())
    }

    @Test
    fun keepBothAddsSerialNumberWhenRecoveryNameIsOccupied() {
        val (root, _, storage) = fixture()
        File(root, "日记.eidos").writeText("trashed")
        val entry = storage.trash("日记.eidos")
        File(root, "日记.eidos").writeText("current")
        File(root, "日记（恢复）.eidos").writeText("first copy")
        assertEquals("日记（恢复 2）.eidos", storage.restore(entry.id, keepBoth = true))
        assertEquals("trashed", File(root, "日记（恢复 2）.eidos").readText())
        assertEquals("first copy", File(root, "日记（恢复）.eidos").readText())
    }

    @Test
    fun restoreRecreatesMissingParentsButKeepsBothFolderContents() {
        val (root, _, storage) = fixture()
        File(root, "a/b").mkdirs()
        File(root, "a/b/folder").mkdir()
        File(root, "a/b/folder/note.md").writeText("nested")
        val entry = storage.trash("a/b/folder")
        File(root, "a").deleteRecursively()
        assertEquals("a/b/folder", storage.restore(entry.id, keepBoth = false))
        assertEquals("nested", File(root, "a/b/folder/note.md").readText())

        val second = storage.trash("a/b/folder")
        File(root, "a/b").mkdirs()
        File(root, "a/b/folder").mkdir()
        File(root, "a/b/folder/other.md").writeText("other")
        assertEquals("a/b/folder（恢复）", storage.restore(second.id, keepBoth = true))
        assertEquals("nested", File(root, "a/b/folder（恢复）/note.md").readText())
        assertEquals("other", File(root, "a/b/folder/other.md").readText())
    }

    @Test
    fun deleteTrashRemovesExactlyOneEntry() {
        val (root, trashRoot, storage) = fixture()
        File(root, "one.md").writeText("one")
        File(root, "two.md").writeText("two")
        val one = storage.trash("one.md")
        val two = storage.trash("two.md")
        storage.delete(one.id)
        assertEquals(listOf(two), storage.entries())
        assertFalse(File(trashRoot, one.id).exists())
        assertEquals("two", File(File(trashRoot, two.id), "payload").readText())
        assertThrows(IllegalArgumentException::class.java) { storage.delete(one.id) }
        assertEquals("two.md", storage.restore(two.id, keepBoth = false))
    }

    @Test
    fun rejectsTraversalHiddenAndBlankPathsWithoutTouchingFiles() {
        val (root, trashRoot, storage) = fixture()
        File(root, "safe.md").writeText("safe")
        File(root, ".graft").mkdir()
        val outside = temporary.newFolder("outside")
        listOf("", " ", "../outside.md", "a/../../outside.md", "/tmp/x.md", "a\\b.md", ".graft/x", "a/./b.md", "a//b.md")
            .forEach { path ->
                assertThrows("path=$path", IllegalArgumentException::class.java) {
                    storage.trash(path)
                }
            }
        assertEquals("safe", File(root, "safe.md").readText())
        assertTrue(storage.entries().isEmpty())
        assertTrue((trashRoot.listFiles().orEmpty()).isEmpty())
        assertFalse(File(outside, "outside.md").exists())
    }

    @Test
    fun rejectsSymlinkFileParentAndNestedSymlink() {
        val (root, _, storage) = fixture()
        File(root, "real.md").writeText("real")
        File(root, "folder").mkdir()
        File(root, "folder/note.md").writeText("note")
        Files.createSymbolicLink(File(root, "link.md").toPath(), File(root, "real.md").toPath())
        assertThrows(IllegalArgumentException::class.java) { storage.trash("link.md") }
        assertThrows(IllegalArgumentException::class.java) { storage.trash("link.md/note.md") }
        Files.createSymbolicLink(File(root, "folder/loop").toPath(), File(root, "real.md").toPath())
        assertThrows(IllegalArgumentException::class.java) { storage.trash("folder") }
        assertEquals("real", File(root, "real.md").readText())
        assertEquals("note", File(root, "folder/note.md").readText())
        assertTrue(storage.entries().isEmpty())
    }

    @Test
    fun rejectsMaliciousIdsPathsAndSymlinkedParentsOnRestoreAndDelete() {
        val (root, trashRoot, storage) = fixture()
        File(root, "safe.md").writeText("safe")
        listOf("../x", "..", "a/b", "", "not-a-uuid", "${UUID.randomUUID()}/payload")
            .forEach { id ->
                assertThrows("id=$id", IllegalArgumentException::class.java) {
                    storage.restore(id, keepBoth = false)
                }
                assertThrows("id=$id", IllegalArgumentException::class.java) { storage.delete(id) }
            }
        // Malicious stored path: never listed, never restored.
        legacyEntry(root, trashRoot, "../escape.md", "escape")
        assertTrue(storage.entries().isEmpty())
        // Symlinked parent inside the Space blocks restoration.
        val entry = storage.trash("safe.md")
        val outside = temporary.newFolder("outside-dir")
        Files.createSymbolicLink(File(root, "blocked").toPath(), outside.toPath())
        val id = UUID.randomUUID().toString()
        File(trashRoot, id).mkdir()
        File(File(trashRoot, id), "path").writeText("blocked/note.md")
        File(File(trashRoot, id), "payload").writeText("blocked")
        assertThrows(IllegalArgumentException::class.java) { storage.restore(id, keepBoth = false) }
        assertFalse(File(outside, "note.md").exists())
        assertEquals("safe.md", storage.restore(entry.id, keepBoth = false))
        // Symlinked trash entry folder is neither listed nor followed on delete.
        val linkId = UUID.randomUUID().toString()
        Files.createSymbolicLink(File(trashRoot, linkId).toPath(), outside.toPath())
        assertTrue(storage.entries().none { it.id == linkId })
        assertThrows(IllegalArgumentException::class.java) { storage.delete(linkId) }
        assertTrue(outside.exists())
    }

    @Test
    fun deleteDoesNotFollowSymlinkInsideTrashedFolder() {
        val (root, trashRoot, storage) = fixture()
        val keep = File(root, "keep.md")
        keep.writeText("keep")
        File(root, "folder").mkdir()
        File(root, "folder/note.md").writeText("note")
        val entry = storage.trash("folder")
        Files.createSymbolicLink(
            File(File(File(trashRoot, entry.id), "payload"), "escape").toPath(),
            keep.toPath(),
        )
        storage.delete(entry.id)
        assertEquals("keep", keep.readText())
        assertTrue(storage.entries().isEmpty())
    }

    @Test
    fun incompleteLegacyEntryWithoutPayloadIsNotListed() {
        val (root, trashRoot, storage) = fixture()
        val id = UUID.randomUUID().toString()
        File(trashRoot, id).mkdir()
        File(File(trashRoot, id), "path").writeText("ghost.md")
        assertTrue(storage.entries().isEmpty())
        assertThrows(IllegalArgumentException::class.java) { storage.restore(id, keepBoth = false) }
        assertTrue(File(trashRoot, id).exists())
    }

    @Test
    fun unsyncedEvidenceUsesOnlyProvableFileLevelState() {
        assertEquals(
            true,
            trashUnsyncedEvidence("a/b.md", false, setOf("a/b.md"), emptySet(), true, false),
        )
        assertEquals(
            true,
            trashUnsyncedEvidence("a/b/c.md", false, setOf("a"), emptySet(), true, false),
        )
        assertEquals(
            true,
            trashUnsyncedEvidence("folder/note.md", true, setOf("folder/note.md"), emptySet(), false, true),
        )
        assertEquals(
            false,
            trashUnsyncedEvidence("a/b.md", false, setOf("other.md"), emptySet(), true, false),
        )
        // Incomplete lists or an indeterminate space state prove nothing.
        assertNull(trashUnsyncedEvidence("a/b.md", false, emptySet(), emptySet(), false, false))
        assertNull(trashUnsyncedEvidence("a/b.md", false, emptySet(), emptySet(), true, true))
        // A Graft diagnostic on the path is indeterminate, never synced.
        assertNull(
            trashUnsyncedEvidence("a/b.md", false, emptySet(), setOf("a/b.md"), true, false),
        )
        // A folder with any changed descendant is unsynced; unrelated changes are not.
        assertEquals(
            true,
            trashUnsyncedEvidence("folder", true, setOf("folder/sub/note.md"), emptySet(), true, false),
        )
        assertEquals(
            false,
            trashUnsyncedEvidence("folder", true, setOf("folder-other/note.md"), emptySet(), true, false),
        )
    }

    private fun assertChangedRejected(block: () -> Unit) {
        val error = assertThrows(IllegalArgumentException::class.java) { block() }
        assertEquals(tr("回收站内容已变化，请重新确认"), error.message)
    }

    @Test
    fun emptyDeletesExactlyConfirmedEntriesAndKeepsTrashRootAndVisibleFiles() {
        val (root, trashRoot, storage) = fixture()
        File(root, "visible.md").writeText("visible")
        File(root, "one.md").writeText("one")
        File(root, "folder").mkdir()
        File(root, "folder/two.md").writeText("two")
        val one = storage.trash("one.md")
        val folder = storage.trash("folder")
        storage.empty(setOf(one.id, folder.id))
        assertTrue(storage.entries().isEmpty())
        assertFalse(File(trashRoot, one.id).exists())
        assertFalse(File(trashRoot, folder.id).exists())
        // The trash root itself is never removed, and visible files survive.
        assertTrue(trashRoot.isDirectory)
        assertEquals("visible", File(root, "visible.md").readText())
        // Emptying an already empty trash against an empty confirmed set is a no-op.
        storage.empty(emptySet())
        assertTrue(trashRoot.isDirectory)
    }

    @Test
    fun emptyLeavesUnknownAndCorruptFoldersUntouched() {
        val (root, trashRoot, storage) = fixture()
        File(root, "one.md").writeText("one")
        val one = storage.trash("one.md")
        // Unknown folder, incomplete entry without payload, and an entry
        // whose stored path escapes the Space are not listed entries.
        val unknown = File(trashRoot, "not-an-entry").apply { mkdir() }
        File(unknown, "keep.txt").writeText("keep")
        val incompleteId = UUID.randomUUID().toString()
        val incomplete = File(trashRoot, incompleteId).apply { mkdir() }
        File(incomplete, "path").writeText("ghost.md")
        val corruptId = legacyEntry(root, trashRoot, "../escape.md", "escape")
        storage.empty(setOf(one.id))
        assertFalse(File(trashRoot, one.id).exists())
        assertEquals("keep", File(unknown, "keep.txt").readText())
        assertEquals("ghost.md", File(incomplete, "path").readText())
        assertEquals("escape", File(File(trashRoot, corruptId), "payload").readText())
    }

    @Test
    fun emptyIsIsolatedToItsOwnSpace() {
        val (rootA, trashRootA, storageA) = fixture()
        val (rootB, trashRootB, storageB) = fixture()
        File(rootA, "a.md").writeText("a")
        File(rootB, "b.md").writeText("b")
        File(rootB, "b-visible.md").writeText("b visible")
        val a = storageA.trash("a.md")
        val b = storageB.trash("b.md")
        // Another Space's ids are not this Space's confirmed set.
        assertChangedRejected { storageA.empty(setOf(b.id)) }
        assertEquals(listOf(a), storageA.entries())
        assertEquals(listOf(b), storageB.entries())
        storageA.empty(setOf(a.id))
        assertTrue(storageA.entries().isEmpty())
        assertFalse(File(trashRootA, a.id).exists())
        assertEquals(listOf(b), storageB.entries())
        assertEquals("b", File(File(trashRootB, b.id), "payload").readText())
        assertEquals("b visible", File(rootB, "b-visible.md").readText())
    }

    @Test
    fun emptyRejectsWhenListedSetChangedSinceConfirmation() {
        val (root, trashRoot, storage) = fixture()
        File(root, "one.md").writeText("one")
        File(root, "two.md").writeText("two")
        File(root, "three.md").writeText("three")
        val one = storage.trash("one.md")
        val two = storage.trash("two.md")
        val confirmed = setOf(one.id, two.id)
        // An entry added after confirmation must survive and block the empty.
        val three = storage.trash("three.md")
        assertChangedRejected { storage.empty(confirmed) }
        assertEquals(setOf(one.id, two.id, three.id), storage.entries().map { it.id }.toSet())
        assertEquals("three", File(File(trashRoot, three.id), "payload").readText())
        // A set naming a since-removed entry, and an empty set over a
        // non-empty trash, are likewise rejected without deleting anything.
        assertChangedRejected { storage.empty(confirmed + UUID.randomUUID().toString()) }
        assertChangedRejected { storage.empty(emptySet()) }
        assertEquals(3, storage.entries().size)
        // The now-current complete set can still be emptied.
        storage.empty(storage.entries().map { it.id }.toSet())
        assertTrue(storage.entries().isEmpty())
    }

    @Test
    fun emptyRejectsMalformedIdsWithoutDeletingAnything() {
        val (root, trashRoot, storage) = fixture()
        File(root, "one.md").writeText("one")
        val one = storage.trash("one.md")
        listOf(
            "../x",
            "..",
            "",
            " ",
            "a/b",
            "not-a-uuid",
            "${UUID.randomUUID()}/payload",
            "${UUID.randomUUID()}\\payload",
        ).forEach { bad ->
            assertChangedRejected { storage.empty(setOf(bad)) }
            assertChangedRejected { storage.empty(setOf(one.id, bad)) }
        }
        assertEquals(listOf(one), storage.entries())
        assertEquals("one", File(File(trashRoot, one.id), "payload").readText())
    }

    @Test
    fun emptyDoesNotFollowSymlinkedEntryFolderOrPayloadLink() {
        val (root, trashRoot, storage) = fixture()
        val keep = File(root, "keep.md").apply { writeText("keep") }
        File(root, "folder").mkdir()
        File(root, "folder/note.md").writeText("note")
        val entry = storage.trash("folder")
        // A symlink inside the payload is removed as a link, never followed.
        Files.createSymbolicLink(
            File(File(File(trashRoot, entry.id), "payload"), "escape").toPath(),
            keep.toPath(),
        )
        storage.empty(setOf(entry.id))
        assertEquals("keep", keep.readText())
        assertTrue(storage.entries().isEmpty())

        // A symlinked entry folder is not a listed entry: naming it rejects
        // the whole empty and the link target is left alone.
        val target = temporary.newFolder("link-target")
        File(target, "payload").writeText("untouched")
        val linkId = UUID.randomUUID().toString()
        Files.createSymbolicLink(File(trashRoot, linkId).toPath(), target.toPath())
        assertChangedRejected { storage.empty(setOf(linkId)) }
        assertEquals("untouched", File(target, "payload").readText())
        assertTrue(Files.isSymbolicLink(File(trashRoot, linkId).toPath()))
    }

    @Test
    fun emptyRejectsSymlinkedTrashRootWithoutTouchingEitherTree() {
        val (root, trashRoot, storage) = fixture()
        File(root, "one.md").writeText("one")
        val one = storage.trash("one.md")
        val backup = File(temporary.root, "trash-backup")
        check(trashRoot.renameTo(backup))
        // The victim tree holds an entry-shaped folder with the same id; it
        // must not be listed or deleted through the swapped-in root link.
        val victim = temporary.newFolder("victim-trash")
        val victimEntry = File(victim, one.id).apply { mkdir() }
        File(victimEntry, "path").writeText("one.md")
        File(victimEntry, "payload").writeText("victim")
        Files.createSymbolicLink(trashRoot.toPath(), victim.toPath())
        assertChangedRejected { storage.empty(setOf(one.id)) }
        assertEquals("victim", File(victimEntry, "payload").readText())
        assertEquals("one", File(File(backup, one.id), "payload").readText())
    }

    @Test
    fun emptyPropagatesPartialFailureAndKeepsBlockedEntry() {
        val (root, trashRoot, storage) = fixture()
        File(root, "blocked.md").writeText("blocked")
        File(root, "other.md").writeText("other")
        val blocked = storage.trash("blocked.md")
        val other = storage.trash("other.md")
        val blockedFolder = File(trashRoot, blocked.id)
        // Deleting children requires write permission on the entry folder,
        // so this entry cannot be removed; the failure must propagate.
        check(blockedFolder.setWritable(false))
        try {
            assertThrows(java.io.IOException::class.java) {
                storage.empty(setOf(blocked.id, other.id))
            }
        } finally {
            check(blockedFolder.setWritable(true))
        }
        // The blocked entry survives intact; the other may or may not have
        // been deleted first depending on listed order.
        assertEquals("blocked", File(blockedFolder, "payload").readText())
        assertTrue(storage.entries().any { it.id == blocked.id })
        // With write access restored the remaining entries can be emptied.
        storage.empty(storage.entries().map { it.id }.toSet())
        assertTrue(storage.entries().isEmpty())
    }
}
