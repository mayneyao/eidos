package space.eidos.android

import android.content.Context
import java.util.UUID
import org.json.JSONArray
import org.json.JSONObject

data class LocalSpace(val id: String, val name: String)

data class PeerLocalSpace(
    val id: String,
    val name: String,
    val fingerprint: String,
    val remoteId: String,
    val lastSynced: Long?,
    val unsupportedFiles: List<String> = emptyList(),
    val autoReceive: Boolean = true,
    val syncStatus: PeerSpaceSyncStatus = PeerSpaceSyncStatus(),
)

internal fun filterPendingPeerDownloadKeys(keys: Set<String>, fingerprint: String): Set<String> {
    val prefix = "$fingerprint:"
    return keys.filterTo(mutableSetOf()) { it.startsWith(prefix) }
}

internal fun spaceNameError(name: String, spaces: List<LocalSpace>): String? {
    val clean = name.trim()
    return when {
        clean.isEmpty() || clean.length > 80 || clean.any { it.code < 32 } ->
            tr("请输入 1–80 个字符的 Space 名称")
        spaces.any { it.name.equals(clean, true) } -> tr("Space 名称已存在")
        else -> null
    }
}

class SpaceCatalog(context: Context) {
    private val preferences = context.getSharedPreferences("space-catalog", Context.MODE_PRIVATE)
    private val peerSpaces = context.getSharedPreferences("peer-spaces", Context.MODE_PRIVATE)
    private val receiveSettings = context.getSharedPreferences("peer-auto-receive", Context.MODE_PRIVATE)
    private val peerTimes = context.getSharedPreferences("peer-sync-times", Context.MODE_PRIVATE)
    private val peerDownloads = context.getSharedPreferences("peer-downloads", Context.MODE_PRIVATE)
    private val peerWarnings = context.getSharedPreferences("peer-download-warnings", Context.MODE_PRIVATE)
    private val peerSyncStatuses = PeerSpaceSyncStatusStore(context)

    fun peerLocalSpaces(): List<PeerLocalSpace> =
        synchronized(lock) {
            val local = spaces().associateBy { it.id }
            peerSpaces.all.mapNotNull { (key, value) ->
                val space = local[value] ?: return@mapNotNull null
                val separator = key.indexOf(':')
                if (separator < 0) return@mapNotNull null
                PeerLocalSpace(
                    space.id,
                    space.name,
                    key.substring(0, separator),
                    key.substring(separator + 1),
                    peerTimes.getLong(space.id, 0).takeIf { it > 0 },
                    downloadWarnings(space.id),
                    autoReceive(space.id),
                    peerSyncStatuses.get(space.id),
                )
            }
        }

    internal fun autoReceive(id: String) = receiveSettings.getBoolean(id, true)

    internal fun setAutoReceive(id: String, enabled: Boolean) = synchronized(lock) {
        check(receiveSettings.edit().putBoolean(id, enabled).commit()) { tr("无法保存自动同步设置") }
    }

    fun recordPeerSync(id: String) {
        check(peerTimes.edit().putLong(id, System.currentTimeMillis()).commit()) { tr("无法保存同步时间") }
    }

    internal fun recordDownloadWarnings(id: String, files: List<String>) {
        check(peerWarnings.edit().putString(id, JSONArray(files).toString()).commit()) { tr("无法保存文件兼容性提示") }
    }

    internal fun downloadWarnings(id: String): List<String> {
        val files = JSONArray(peerWarnings.getString(id, "[]"))
        return (0 until files.length()).map { files.getString(it) }
    }

    internal fun peerRemoteSpace(fingerprint: String, localId: String): String? =
        synchronized(lock) {
            peerSpaces.all.entries
                .firstOrNull { it.key.startsWith("$fingerprint:") && it.value == localId }
                ?.key
                ?.removePrefix("$fingerprint:")
        }

    internal fun getOrCreatePeerSpace(
        fingerprint: String,
        remoteSpace: String,
        deviceName: String,
    ): LocalSpace =
        synchronized(lock) {
            // Names are presentation only. Never attach a different repository to an existing name.
            val key = "$fingerprint:$remoteSpace"
            val all = spaces()
            val existingId = peerSpaces.getString(key, null)
            all.firstOrNull { it.id == existingId }
                ?.let {
                    return@synchronized it
                }
            peerDownloads.getString(key, null)?.let {
                val saved = JSONObject(it)
                return@synchronized LocalSpace(saved.getString("id"), saved.getString("name"))
            }
            val device = deviceName.filter { it.code >= 32 }.trim().ifEmpty { tr("电脑") }
            val base = device.take(70)
            var name = base
            var number = 2
            val pendingNames = peerDownloads.all.values.map { JSONObject(it as String).getString("name") }
            while (all.any { it.name.equals(name, true) } || pendingNames.any { it.equals(name, true) }) {
                val suffix = " ($number)"
                name = base.take(80 - suffix.length) + suffix
                number++
            }
            val space = prepare(name)
            check(peerDownloads.edit().putString(key, JSONObject().put("id", space.id).put("name", space.name).toString()).commit()) { tr("无法保存下载进度") }
            space
        }

    internal fun completePeerSpace(fingerprint: String, remoteSpace: String, space: LocalSpace) = synchronized(lock) {
        if (spaces().none { it.id == space.id }) register(space)
        val key = "$fingerprint:$remoteSpace"
        check(peerSpaces.edit().putString(key, space.id).commit()) { tr("无法保存设备 Space 关联") }
        check(peerDownloads.edit().remove(key).commit()) { tr("无法完成 Space 导入") }
    }

    internal fun pendingPeerDownloads(fingerprint: String): List<LocalSpace> =
        synchronized(lock) {
            val entries = peerDownloads.all
            val keys = filterPendingPeerDownloadKeys(entries.keys, fingerprint)
            keys.mapNotNull { key ->
                val raw = entries[key] as? String ?: return@mapNotNull null
                runCatching {
                    val saved = JSONObject(raw)
                    LocalSpace(saved.getString("id"), saved.getString("name"))
                }.getOrNull()
            }
        }

    internal fun discardPendingPeerDownloads(fingerprint: String): List<String> =
        synchronized(lock) {
            val entries = peerDownloads.all
            val keys = filterPendingPeerDownloadKeys(entries.keys, fingerprint)
            if (keys.isEmpty()) return@synchronized emptyList()
            val ids =
                keys.mapNotNull { key ->
                    (entries[key] as? String)?.let {
                        runCatching { JSONObject(it).getString("id") }.getOrNull()
                    }
                }
            val editor = peerDownloads.edit()
            keys.forEach { editor.remove(it) }
            check(editor.commit()) { tr("无法清理未完成的下载") }
            ids
        }

    fun spaces(): List<LocalSpace> =
        synchronized(lock) {
            val saved = JSONArray(preferences.getString("spaces", "[]"))
            (if (preferences.getBoolean("personal-deleted", false)) emptyList() else listOf(LocalSpace("personal", tr("个人 Space")))) +
                (0 until saved.length()).map { index ->
                    val entry = saved.getJSONObject(index)
                    LocalSpace(entry.getString("id"), entry.getString("name"))
                }
        }

    fun activeId(): String =
        synchronized(lock) {
            preferences.getString("active", "personal").takeIf { id ->
                spaces().any { it.id == id }
            } ?: spaces().first().id
        }

    fun select(id: String) =
        synchronized(lock) {
            require(spaces().any { it.id == id }) { tr("Space 已不存在") }
            check(preferences.edit().putString("active", id).commit()) { tr("无法保存 Space 选择") }
        }

    internal fun removeLocal(id: String) = synchronized(lock) {
        val remaining = spaces().filter { it.id != id }
        require(remaining.isNotEmpty()) { tr("请先创建或选择另一个 Space") }
        val editor = preferences.edit().putString("spaces", JSONArray(remaining.filter { it.id != "personal" }.map { JSONObject().put("id", it.id).put("name", it.name) }).toString())
        if (id == "personal") editor.putBoolean("personal-deleted", true)
        if (activeId() == id) editor.putString("active", remaining.first().id)
        check(editor.commit()) { tr("无法保存 Space 列表") }
        val links = peerSpaces.edit()
        peerSpaces.all.filterValues { it == id }.keys.forEach { links.remove(it) }
        check(links.commit()) { tr("无法清理同步关联") }
        check(receiveSettings.edit().remove(id).commit()) { tr("无法清理同步记录") }
        check(peerTimes.edit().remove(id).commit()) { tr("无法清理同步记录") }
        check(peerWarnings.edit().remove(id).commit()) { tr("无法清理文件兼容性提示") }
        peerSyncStatuses.remove(id)
    }

    fun prepare(name: String): LocalSpace =
        synchronized(lock) {
            val clean = name.trim()
            spaceNameError(clean, spaces())?.let { throw IllegalArgumentException(it) }
            LocalSpace("space-${UUID.randomUUID()}", clean)
        }

    fun create(name: String): LocalSpace = synchronized(lock) { register(prepare(name)) }

    fun register(space: LocalSpace): LocalSpace =
        synchronized(lock) {
            require(space.id.matches(Regex("space-[0-9a-f-]{36}"))) { tr("无效的 Space 标识") }
            require(spaces().none { it.id == space.id || it.name.equals(space.name, true) }) {
                tr("Space 已存在")
            }
            val all = spaces().filter { it.id != "personal" } + space
            check(
                preferences
                    .edit()
                    .putString(
                        "spaces",
                        JSONArray(all.map { JSONObject().put("id", it.id).put("name", it.name) })
                            .toString(),
                    )
                    .commit()
            ) {
                tr("无法保存 Space")
            }
            space
        }

    private companion object {
        val lock = Any()
    }
}
