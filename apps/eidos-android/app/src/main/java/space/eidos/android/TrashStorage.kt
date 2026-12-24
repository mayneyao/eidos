package space.eidos.android

import java.io.File
import java.nio.file.Files
import java.util.UUID

public data class TrashEntry(
    val id: String,
    val path: String,
    val deletedAt: Long,
    val directory: Boolean,
    val unsynced: Boolean? = null,
)

/**
 * File-level unsynced evidence only. [changedPaths] are paths Graft reports as
 * staged, unstaged or conflicted; [diagnosticPaths] are paths Graft could not
 * analyze. A diagnostic, an incomplete changed-path list or an indeterminate
 * space state (ahead of remote, merge in progress, no remote) yields null
 * rather than a guess. Space-level dirty alone is never used here.
 */
internal fun trashUnsyncedEvidence(
    path: String,
    directory: Boolean,
    changedPaths: Set<String>,
    diagnosticPaths: Set<String>,
    listsComplete: Boolean,
    indeterminate: Boolean,
): Boolean? {
    fun related(candidate: String): Boolean =
        candidate == path ||
            path.startsWith("$candidate/") ||
            (directory && candidate.startsWith("$path/"))
    if (diagnosticPaths.any(::related)) return null
    if (changedPaths.any(::related)) return true
    if (!listsComplete || indeterminate) return null
    return false
}

/**
 * Per-Space recycle bin stored outside the synchronized Space under
 * `trash-$spaceId/<id>/` with `payload` plus `path` (legacy format) and a
 * `meta` file (path, deletedAt, directory, optional unsynced). Entries are
 * listed only when metadata and payload both exist, so a crash between
 * writing metadata and moving the payload never surfaces a phantom entry,
 * and a crash after the move never loses the entry. Nothing is overwritten,
 * no symlink is followed, and nothing is cleaned up automatically.
 */
class TrashStorage(
    private val root: File,
    private val trashRoot: File,
    private val nowMs: () -> Long = { System.currentTimeMillis() },
) {
    init {
        require(!Files.isSymbolicLink(trashRoot.toPath())) { tr("回收站项目不可用") }
        check(root.isDirectory || root.mkdirs()) { tr("无法创建 Space") }
    }

    fun trash(relative: String, unsynced: Boolean? = null): TrashEntry {
        require(relative.isNotBlank()) { tr("不能删除 Space 根目录") }
        val parts = validComponents(relative)
        var candidate = root
        parts.forEach { part ->
            candidate = File(candidate, part)
            require(!Files.isSymbolicLink(candidate.toPath())) { tr("不能删除符号链接") }
        }
        val source = candidate.canonicalFile
        require(source.toPath().startsWith(root.canonicalFile.toPath())) { tr("路径超出 Space") }
        require(source != root.canonicalFile && (source.isFile || source.isDirectory)) {
            tr("文件暂时不可用")
        }
        require(!treeHasSymlink(source)) { tr("不能删除符号链接") }
        val directory = source.isDirectory
        if (!directory && relative.endsWith(".eidos", true)) {
            // Never separate a database from a live write-ahead log or hot journal.
            check(listOf("-wal", "-journal").none { File(source.path + it).length() > 0 }) {
                tr("请先关闭编辑器")
            }
        }
        val deletedAt = nowMs()
        check(trashRoot.isDirectory || trashRoot.mkdirs()) { tr("无法创建回收目录") }
        val id = UUID.randomUUID().toString()
        val folder = File(trashRoot, id)
        check(folder.mkdir()) { tr("无法创建回收目录") }
        try {
            File(folder, "path").writeText(relative)
            val meta = buildString {
                append("path=").append(relative).append('\n')
                append("deletedAt=").append(deletedAt).append('\n')
                append("directory=").append(directory).append('\n')
                if (unsynced != null) append("unsynced=").append(unsynced).append('\n')
            }
            File(folder, "meta").writeText(meta)
            moveNoReplace(source, File(folder, "payload"))
        } catch (error: Exception) {
            if (!File(folder, "payload").exists()) runCatching { deleteTreeNoFollow(folder) }
            throw error
        }
        return TrashEntry(id, relative, deletedAt, directory, unsynced)
    }

    fun entries(): List<TrashEntry> {
        if (!trashRoot.isDirectory) return emptyList()
        val result = mutableListOf<TrashEntry>()
        trashRoot.listFiles().orEmpty().forEach { folder ->
            entryFromFolder(folder)?.let(result::add)
        }
        return result.sortedWith(
            compareByDescending<TrashEntry> { it.deletedAt }.thenBy { it.id }
        )
    }

    /**
     * Move the payload back to its original relative path, recreating missing
     * parent folders. Returns the actual relative path restored, or null when
     * the original position is occupied and [keepBoth] is false (the entry is
     * kept untouched). With [keepBoth] a non-overwriting alternate name is
     * chosen: `日记（恢复）.eidos`, then `日记（恢复 2）.eidos`, and so on.
     */
    fun alternativeName(entry: TrashEntry): String =
        alternateParts(validComponents(entry.path), entry).last()

    fun restore(id: String, keepBoth: Boolean): String? {
        require(ID_PATTERN.matches(id)) { tr("无效的回收站标识") }
        val folder = File(trashRoot, id)
        require(folder.isDirectory && !Files.isSymbolicLink(folder.toPath())) {
            tr("回收站项目不存在")
        }
        val entry = entryFromFolder(folder)
            ?: throw IllegalArgumentException(tr("回收站项目不可用"))
        val payload = File(folder, "payload")
        require(!treeHasSymlink(payload)) { tr("恢复路径包含符号链接") }
        val parts = validComponents(entry.path)
        var parent = root
        for (part in parts.dropLast(1)) {
            parent = File(parent, part)
            require(!Files.isSymbolicLink(parent.toPath())) { tr("恢复路径包含符号链接") }
        }
        val targetParts =
            when {
                !occupied(parts, entry) -> parts
                !keepBoth -> return null
                else -> alternateParts(parts, entry)
            }
        var directory = root
        targetParts.dropLast(1).forEach { part ->
            val next = File(directory, part)
            when {
                Files.isSymbolicLink(next.toPath()) ->
                    throw IllegalArgumentException(tr("恢复路径包含符号链接"))
                next.isDirectory -> Unit
                next.exists() -> throw IllegalStateException(tr("无法恢复到原位置，请重试"))
                else -> check(next.mkdir()) { tr("无法恢复到原位置，请重试") }
            }
            directory = next
        }
        val target = File(directory, targetParts.last())
        check(!occupied(targetParts, entry)) { tr("名称已存在") }
        moveNoReplace(payload, target)
        // The payload is safely back in the Space; a cleanup failure only
        // leaves an entry whose missing payload is filtered out by entries().
        runCatching { deleteTreeNoFollow(folder) }
        return targetParts.joinToString("/")
    }

    /** Permanently delete one entry. Symlinks inside are removed as links. */
    fun delete(id: String) {
        require(ID_PATTERN.matches(id)) { tr("无效的回收站标识") }
        val folder = File(trashRoot, id)
        require(folder.exists() || Files.isSymbolicLink(folder.toPath())) {
            tr("回收站项目不存在")
        }
        require(folder.isDirectory && !Files.isSymbolicLink(folder.toPath())) {
            tr("回收站项目不可用")
        }
        deleteTreeNoFollow(folder)
    }

    /**
     * Permanently delete exactly the User-confirmed set [expectedIds]. Any
     * malformed id, a symlinked trash root, or a listed set that no longer
     * matches [expectedIds] (an entry was added, removed or became
     * unlistable since confirmation) rejects the whole operation before
     * anything is deleted, with one unified message. Only folders named by
     * the validated listed entries are passed to [delete], in listed order,
     * so the trash root itself is never recursively removed, unknown or
     * corrupt folders are left untouched, and a failure part-way through
     * propagates with earlier deletions already applied.
     */
    fun empty(expectedIds: Set<String>) {
        require(expectedIds.all { ID_PATTERN.matches(it) }) {
            tr("回收站内容已变化，请重新确认")
        }
        require(!Files.isSymbolicLink(trashRoot.toPath())) {
            tr("回收站内容已变化，请重新确认")
        }
        val current = entries()
        require(current.map { it.id }.toSet() == expectedIds) {
            tr("回收站内容已变化，请重新确认")
        }
        current.forEach { delete(it.id) }
    }

    private fun payloadFile(id: String): File = File(File(trashRoot, id), "payload")

    fun payloadContainsEidos(id: String): Boolean {
        if (!ID_PATTERN.matches(id)) return false
        val payload = payloadFile(id)
        if (payload.isFile) return entryFromFolder(payload.parentFile!!)?.path?.endsWith(".eidos", true) == true
        if (!payload.isDirectory) return false
        var found = false
        Files.walk(payload.toPath()).use { paths ->
            found = paths.anyMatch {
                Files.isRegularFile(it) && it.toFile().extension.equals("eidos", true)
            }
        }
        return found
    }

    private fun entryFromFolder(folder: File): TrashEntry? {
        if (!ID_PATTERN.matches(folder.name) || !folder.isDirectory ||
            Files.isSymbolicLink(folder.toPath())
        ) {
            return null
        }
        val payload = File(folder, "payload")
        if (!payload.exists() || Files.isSymbolicLink(payload.toPath()) ||
            !(payload.isFile || payload.isDirectory)
        ) {
            return null
        }
        val meta = parseMeta(File(folder, "meta"))
        val path =
            meta?.get("path")?.takeIf { it.isNotBlank() }
                ?: readLegacyPath(File(folder, "path"))
                ?: return null
        try {
            validComponents(path)
        } catch (_: IllegalArgumentException) {
            return null
        }
        val deletedAt = meta?.get("deletedAt")?.toLongOrNull() ?: folder.lastModified()
        val unsynced =
            when (meta?.get("unsynced")) {
                "true" -> true
                "false" -> false
                else -> null
            }
        return TrashEntry(folder.name, path, deletedAt, payload.isDirectory, unsynced)
    }

    private fun parseMeta(file: File): Map<String, String>? {
        if (!file.isFile || Files.isSymbolicLink(file.toPath())) return null
        val values = mutableMapOf<String, String>()
        runCatching {
            file.readLines().forEach { line ->
                val separator = line.indexOf('=')
                if (separator > 0) values[line.substring(0, separator)] = line.substring(separator + 1)
            }
        }
        return values.takeIf { it.containsKey("path") }
    }

    private fun readLegacyPath(file: File): String? {
        if (!file.isFile || Files.isSymbolicLink(file.toPath())) return null
        return runCatching { file.readText() }.getOrNull()?.takeIf { it.isNotBlank() }
    }

    private fun occupied(parts: List<String>, entry: TrashEntry): Boolean {
        val target = File(root, parts.joinToString("/"))
        if (target.exists() || Files.isSymbolicLink(target.toPath())) return true
        // A restored .eidos without its one-time sidecars free could be
        // corrupted by stale -wal/-shm/-journal files, so treat those as
        // occupied too.
        if (!entry.directory && entry.path.endsWith(".eidos", true)) {
            return EIDOS_SIDECARS.any { suffix ->
                val sidecar = File(target.path + suffix)
                sidecar.exists() || Files.isSymbolicLink(sidecar.toPath())
            }
        }
        return false
    }

    private fun alternateParts(parts: List<String>, entry: TrashEntry): List<String> {
        val name = parts.last()
        val dot = if (entry.directory) -1 else name.lastIndexOf('.')
        val stem = if (dot > 0) name.substring(0, dot) else name
        val extension = if (dot > 0) name.substring(dot) else ""
        for (index in 1..999) {
            val suffix = if (index == 1) "（恢复）" else "（恢复 $index）"
            val candidate = parts.dropLast(1) + (stem + suffix + extension)
            if (!occupied(candidate, entry)) return candidate
        }
        throw IllegalStateException(tr("名称已存在"))
    }

    private fun validComponents(path: String): List<String> {
        require(
            path.isNotBlank() && !File(path).isAbsolute && !path.contains('\\') &&
                path.split('/').none { it.isEmpty() || it == "." || it == ".." }
        ) {
            tr("需要 Space 内的相对路径")
        }
        val parts = path.split('/')
        require(parts.none { it.startsWith('.') || it.any { character -> character.code < 32 } }) {
            tr("不能访问内部文件")
        }
        return parts
    }

    private fun treeHasSymlink(file: File): Boolean {
        if (Files.isSymbolicLink(file.toPath())) return true
        if (!file.isDirectory) return false
        var found = false
        Files.walk(file.toPath()).use { paths ->
            found = paths.anyMatch { Files.isSymbolicLink(it) }
        }
        return found
    }

    private fun moveNoReplace(source: File, target: File) {
        // ATOMIC_MOVE may silently replace an existing destination.
        Files.move(source.toPath(), target.toPath())
    }

    /** Delete without following symlinks: links are removed as links. */
    private fun deleteTreeNoFollow(file: File) {
        if (Files.isSymbolicLink(file.toPath()) || file.isFile) {
            Files.deleteIfExists(file.toPath())
            return
        }
        if (!file.exists()) return
        Files.walk(file.toPath()).use { paths ->
            paths.sorted(Comparator.reverseOrder()).forEach { Files.deleteIfExists(it) }
        }
    }

    companion object {
        private val ID_PATTERN =
            Regex("^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$")
        private val EIDOS_SIDECARS = listOf("-wal", "-shm", "-journal")
    }
}
