package space.eidos.android

import android.content.Context
import android.net.Uri
import android.util.AtomicFile
import android.util.LruCache
import java.io.File
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withContext
import org.json.JSONObject

data class MarketPlugin(
    val id: String,
    val name: String,
    val description: String,
    val version: String,
    val url: String,
    val hash: String,
    val category: String = "",
    val icon: JSONObject? = null,
) {
    internal val packageKey get() = "$id@$version:$hash"
    internal val releaseKey get() = "$packageKey:$url"
}

data class PreparedPlugin(
    val json: String,
    val manifest: JSONObject,
    val revision: String,
    val origin: String = tr("本地文件（未通过市场校验）"),
)

/** Inline progress for one marketplace package; fractions only come from real byte counts. */
sealed interface PluginInstallProgress {
    data object Downloading : PluginInstallProgress
    data class Download(val bytesReceived: Long, val totalBytes: Long?) : PluginInstallProgress {
        val fraction: Float?
            get() = totalBytes?.takeIf { it > 0 }?.let { (bytesReceived.toFloat() / it).coerceIn(0f, 1f) }
    }
    data object Verifying : PluginInstallProgress
    data object Installing : PluginInstallProgress
}

data class InstalledPlugin(val manifest: JSONObject, val revision: String, val enabled: Boolean) {
    val id
        get() = manifest.getString("id")
}

data class PluginNavigationPage(
    val pluginId: String,
    val viewId: String,
    val title: String,
    val revision: String,
    val iconPaths: List<String> = emptyList(),
) {
    val key
        get() = "$pluginId/$viewId"
}

class PluginMarketStore internal constructor(
    private val context: Context,
    storageName: String,
    private val bundledRegistry: () -> ByteArray? = { null },
    private val downloadWithProgress:
        (String, Int, (bytesReceived: Long, totalBytes: Long?) -> Unit) -> ByteArray,
) {
    constructor(context: Context, storageName: String = "plugin-market") :
        this(context, storageName, downloadWithProgress = { url, limit, onProgress ->
            val preview = "plugins.mobile-v1.registry.json"
            if (url == PluginMarketTransport.registryUrl && context.assets.list("editor")?.contains(preview) == true) {
                context.assets.open("editor/$preview").use {
                    PluginMarketTransport.bounded(it, limit, onProgress = onProgress)
                }
            } else PluginMarketTransport.download(url, limit, onProgress)
        }, bundledRegistry = {
            // Explicit preview is served from the editor bundle above and remains the only
            // asset override; the fallback registry ships as a plain bundled asset instead.
            kotlin.runCatching {
                    context.assets.open(BUNDLED_REGISTRY_ASSET).use {
                        PluginMarketTransport.bounded(it, MarketCatalogResolver.REGISTRY_LIMIT)
                    }
                }
                .getOrNull()
        })

    companion object {
        private val mutationLock = Any()
        const val BUNDLED_REGISTRY_ASSET = "plugins.mobile-v1.registry.json"
        private val marketArchives = object : LruCache<String, ByteArray>(16 * 1024 * 1024) {
            override fun sizeOf(key: String, value: ByteArray) = value.size
        }
    }

    private val preferences = context.getSharedPreferences(storageName, Context.MODE_PRIVATE)
    private val directory = File(context.filesDir, "$storageName-packages")
    private val catalogCacheFile = File(context.filesDir, "plugin-market-catalog.json")
    private val catalogResolver =
        MarketCatalogResolver<MarketPlugin>(catalogCacheFile, parse = { bytes -> parseMarket(bytes) })
    fun watch(changed: () -> Unit): () -> Unit {
        val listener =
            android.content.SharedPreferences.OnSharedPreferenceChangeListener { _, _ -> changed() }
        preferences.registerOnSharedPreferenceChangeListener(listener)
        return { preferences.unregisterOnSharedPreferenceChangeListener(listener) }
    }

    fun authorized(space: String, view: PluginFileView): Boolean =
        view.revision == null ||
            installed(space).any {
                it.enabled && it.id == view.id.substringBefore('/') && it.revision == view.revision
            }

    /**
     * Network first, then the last validated catalog cached on disk, then the bundled registry.
     * Status comes along so the UI can say which source is on screen instead of one generic error.
     */
    internal suspend fun marketCatalog(): MarketCatalogResult<MarketPlugin> =
        withContext(Dispatchers.IO) {
            catalogResolver.resolve(
                fetch = {
                    downloadWithProgress(PluginMarketTransport.registryUrl, MarketCatalogResolver.REGISTRY_LIMIT) { _, _ -> }
                },
                bundled = bundledRegistry,
            )
        }

    internal suspend fun market(): List<MarketPlugin> = marketCatalog().plugins

    private fun parseMarket(bytes: ByteArray): List<MarketPlugin> {
        val root = JSONObject(String(bytes, Charsets.UTF_8))
        require(root.getInt("schemaVersion") == 1) { tr("不支持的插件市场目录") }
        val items = root.getJSONArray("plugins")
        require(items.length() <= 1000)
        val ids = mutableSetOf<String>()
        return (0 until items.length()).map { index ->
            val p = items.getJSONObject(index)
            val id = p.getString("id")
            val version = p.getString("version")
            val repo = p.getString("repo")
            val tag = p.getString("tag")
            val asset = p.getString("asset")
            val hash = p.getString("sha256")
            require(id.matches(Regex("[a-z][a-z0-9.-]{1,127}")) && ids.add(id))
            require(version.matches(Regex("\\d+\\.\\d+\\.\\d+(?:-[a-zA-Z0-9.-]+)?")))
            require(
                repo.matches(Regex("[A-Za-z0-9][A-Za-z0-9_.-]*/[A-Za-z0-9][A-Za-z0-9_.-]*"))
            )
            require(tag.matches(Regex("[a-zA-Z0-9][a-zA-Z0-9._-]*")))
            require(asset == "$id-$version.eidos-plugin" && hash.matches(Regex("[a-f0-9]{64}")))
            preferences.edit().putString("readme-repo:$id", repo).apply()
            val localization = p.optJSONObject("localization")
            val messages = localization?.optJSONObject("messages")
            val localized = messages?.optJSONObject(AppLanguage.localeTag())
                ?: messages?.optJSONObject(AppLanguage.locale())
            fun display(key: String): String {
                val token = localization?.optString(key)?.removeSurrounding("%").orEmpty()
                return localized?.optString(token)?.takeIf { it.isNotBlank() } ?: p.getString(key)
            }
            MarketPlugin(
                id,
                display("name").take(128),
                display("description").take(1024),
                version,
                "https://github.com/$repo/releases/download/$tag/$asset",
                hash,
                p.optString("category").take(64),
                p.optJSONObject("icon"),
            )
        }
    }

    internal suspend fun marketEntry(id: String): MarketPlugin =
        market().firstOrNull { it.id == id } ?: error(tr("无效市场条目"))

    suspend fun readme(id: String): JSONObject? =
        withContext(Dispatchers.IO) {
            require(id.matches(Regex("[a-z][a-z0-9.-]{1,127}")))
            val cached = preferences.getString("readme:$id", null)?.let { JSONObject(it) }
            if (
                cached != null &&
                    System.currentTimeMillis() - cached.optLong("fetchedAt") < 86_400_000
            ) {
                return@withContext cached.put("cached", true)
            }
            try {
                if (!preferences.contains("readme-repo:$id")) market()
                val repo = preferences.getString("readme-repo:$id", null) ?: return@withContext null
                var failure: Exception? = null
                for (branch in listOf("main", "master")) {
                    try {
                        val base = "https://raw.githubusercontent.com/$repo/$branch/"
                        val markdown =
                            String(
                                PluginMarketTransport.download(base + "README.md", 1024 * 1024),
                                Charsets.UTF_8,
                            )
                        val result =
                            JSONObject()
                                .put("markdown", markdown)
                                .put("baseUrl", base)
                                .put("fetchedAt", System.currentTimeMillis())
                        preferences.edit().putString("readme:$id", result.toString()).apply()
                        return@withContext result
                    } catch (error: Exception) {
                        failure = error
                    }
                }
                throw failure ?: IllegalStateException(tr("说明加载失败"))
            } catch (error: Exception) {
                if (error is kotlinx.coroutines.CancellationException) throw error
                cached?.put("cached", true) ?: throw error
            }
        }

    private suspend fun marketArchive(
        entry: MarketPlugin,
        onProgress: (PluginInstallProgress) -> Unit,
    ): ByteArray =
        withContext(Dispatchers.IO) {
            marketArchives.get(entry.releaseKey) ?: run {
                onProgress(PluginInstallProgress.Downloading)
                downloadWithProgress(entry.url, PluginMarketTransport.packageLimit) { received, total ->
                    onProgress(PluginInstallProgress.Download(received, total))
                }.also { bytes ->
                    onProgress(PluginInstallProgress.Verifying)
                    require(PluginMarketTransport.hash(bytes) == entry.hash) { tr("插件校验和与市场目录不一致") }
                    marketArchives.put(entry.releaseKey, bytes)
                }
            }
        }

    suspend fun prepare(
        entry: MarketPlugin,
        onProgress: (PluginInstallProgress) -> Unit = {},
    ): PreparedPlugin {
        val bytes = marketArchive(entry, onProgress)
        onProgress(PluginInstallProgress.Verifying)
        return prepareMarketArchive(entry, bytes)
    }

    private suspend fun prepareMarketArchive(entry: MarketPlugin, bytes: ByteArray): PreparedPlugin {
        val prepared = prepareBytes(bytes)
        require(
            prepared.manifest.getString("id") == entry.id &&
                prepared.manifest.getString("version") == entry.version
        ) {
            tr("插件身份与目录不一致")
        }
        return prepared.copy(origin = tr("插件市场（SHA-256 已匹配）\n{0}", entry.url))
    }

    suspend fun prepare(uri: Uri): PreparedPlugin {
        val bytes =
            withContext(Dispatchers.IO) {
                context.contentResolver.openInputStream(uri)?.use {
                    PluginMarketTransport.bounded(it, PluginMarketTransport.packageLimit)
                } ?: error(tr("无法读取插件包"))
            }
        return prepareBytes(bytes)
    }

    private suspend fun prepareBytes(bytes: ByteArray): PreparedPlugin {
        val json = withContext(Dispatchers.IO) { PluginMarketTransport.unpack(bytes) }
        val manifest = PluginPackageValidation.validate(context, json)
        return PreparedPlugin(
            json,
            manifest,
            PluginMarketTransport.hash(json.toByteArray(Charsets.UTF_8)),
        )
    }

    private fun records() = JSONObject(preferences.getString("installed", "{}")!!)

    private fun fileDefaults(space: String) =
        JSONObject(preferences.getString("file-open-defaults:$space", "{}")!!)

    private fun defaultFileViews(prepared: PreparedPlugin): Map<String, String> =
        manifestFileViews(prepared.manifest, prepared.revision)
            .flatMap { view -> view.extensions.map { extension -> extension to view.id } }
            .filter { (extension, _) -> extension != ".eidos" }
            .groupBy({ it.first }, { it.second })
            .mapNotNull { (extension, ids) -> ids.singleOrNull()?.let { extension to it } }
            .toMap()

    fun installDefaultExtensions(prepared: PreparedPlugin): List<String> =
        if (records().has(prepared.manifest.getString("id"))) emptyList()
        else defaultFileViews(prepared).keys.sorted()

    fun defaultFor(space: String, file: SpaceFile): PluginFileView? {
        val extension = fileOpenExtension(file) ?: return null
        if (!fileDefaults(space).has(extension)) return null
        return registry(space).defaultFor(file)
    }

    suspend fun clearFileDefault(space: String, file: SpaceFile) = withContext(Dispatchers.IO) {
        synchronized(mutationLock) {
            val extension = fileOpenExtension(file) ?: return@synchronized
            val defaults = fileDefaults(space)
            if (defaults.remove(extension) == null) return@synchronized
            check(preferences.edit().putString("file-open-defaults:$space", defaults.toString()).commit())
        }
    }

    fun installed(space: String): List<InstalledPlugin> {
        val records = records()
        return records
            .keys()
            .asSequence()
            .map { id ->
                val record = records.getJSONObject(id)
                val revision = record.getString("revision")
                InstalledPlugin(
                    record.getJSONObject("manifest"),
                    revision,
                    record.getJSONObject("manifest").optString("kind") != "theme" &&
                        preferences.getString("enabled:$space:$id", null) == revision,
                )
            }
            .toList()
    }

    fun navigationPages(space: String): List<PluginNavigationPage> =
        installed(space)
            .filter { it.enabled }
            .flatMap { plugin ->
                val views = plugin.manifest.optJSONArray("views") ?: org.json.JSONArray()
                val placements = plugin.manifest.optJSONArray("placements") ?: org.json.JSONArray()
                (0 until placements.length()).mapNotNull { index ->
                    val placement = placements.getJSONObject(index)
                    if (placement.optString("location") != "navigation") return@mapNotNull null
                    val view =
                        (0 until views.length()).map(views::getJSONObject).find {
                            it.optString("id") == placement.optString("view") &&
                                it.optString("kind") == "page"
                        } ?: return@mapNotNull null
                    val paths = view.optJSONObject("icon")?.optJSONArray("paths")
                        ?: plugin.manifest.optJSONObject("icon")?.optJSONArray("paths")
                    PluginNavigationPage(
                        plugin.id,
                        view.getString("id"),
                        view.getString("title"),
                        plugin.revision,
                        if (paths == null) emptyList() else List(minOf(16, paths.length())) { paths.optString(it) },
                    )
                }
            }
            .distinctBy { it.key }
            .sortedBy { it.key }

    // Callers pass the Space captured before preparation, after permission review.
    suspend fun install(
        prepared: PreparedPlugin,
        enableInSpace: String? = null,
        makeDefault: Boolean = false,
        onProgress: (PluginInstallProgress) -> Unit = {},
    ) =
        withContext(Dispatchers.IO) {
            onProgress(PluginInstallProgress.Installing)
            val operation = currentCoroutineContext()
            synchronized(mutationLock) {
                operation.ensureActive()
                check(directory.isDirectory || directory.mkdirs())
                val file = AtomicFile(File(directory, "${prepared.revision}.json"))
                val stream = file.startWrite()
                try {
                    stream.write(prepared.json.toByteArray(Charsets.UTF_8))
                    file.finishWrite(stream)
                } catch (error: Exception) {
                    file.failWrite(stream)
                    throw error
                }
                val id = prepared.manifest.getString("id")
                val records = records()
                val updated = mutableMapOf<String, String>()
                if (enableInSpace != null && prepared.manifest.optString("kind") != "theme") {
                    updated["enabled:$enableInSpace:$id"] = prepared.revision
                    if (makeDefault && !records.has(id)) {
                        val handlers = defaultFileViews(prepared)
                        if (handlers.isNotEmpty()) {
                            val defaults = fileDefaults(enableInSpace)
                            handlers.forEach { (extension, viewId) -> defaults.put(extension, viewId) }
                            updated["file-open-defaults:$enableInSpace"] = defaults.toString()
                        }
                    }
                }
                updated["installed"] = records.put(
                    id,
                    JSONObject().put("revision", prepared.revision).put("manifest", prepared.manifest),
                ).toString()
                operation.ensureActive()
                val previous = updated.keys.associateWith { preferences.getString(it, null) }
                val edit = preferences.edit()
                updated.forEach { (key, value) -> edit.putString(key, value) }
                if (!edit.commit()) {
                    val rollback = preferences.edit()
                    previous.forEach { (key, value) -> rollback.putString(key, value) }
                    rollback.apply()
                    error(tr("无法保存插件安装信息"))
                }
                prunePackages()
            }
        }

    fun setEnabled(space: String, plugin: InstalledPlugin, enabled: Boolean) =
        synchronized(mutationLock) {
            require(!enabled || plugin.manifest.optString("kind") != "theme") { tr("移动端不支持插件主题") }
            require(records().getJSONObject(plugin.id).getString("revision") == plugin.revision) {
                tr("插件版本已变更，请刷新")
            }
            check(
                preferences
                    .edit()
                    .putString(
                        "enabled:$space:${plugin.id}",
                        if (enabled) plugin.revision else null,
                    )
                    .commit()
            )
        }

    fun uninstall(id: String) =
        synchronized(mutationLock) {
            val records = records().apply { remove(id) }
            val edit = preferences.edit().putString("installed", records.toString())
            preferences.all.forEach { (key, value) ->
                if (key.startsWith("enabled:") && key.endsWith(":$id")) edit.remove(key)
                if (key.startsWith("file-open-defaults:") && value is String) {
                    val defaults = JSONObject(value)
                    val matching = defaults.keys().asSequence().filter {
                        defaults.getString(it).substringBefore('/') == id
                    }.toList()
                    if (matching.isNotEmpty()) {
                        matching.forEach(defaults::remove)
                        edit.putString(key, defaults.toString())
                    }
                }
            }
            check(edit.commit())
            prunePackages()
        }

    private fun prunePackages() {
        val current = records()
        val retained =
            current
                .keys()
                .asSequence()
                .map { "${current.getJSONObject(it).getString("revision")}.json" }
                .toSet()
        directory
            .listFiles()
            ?.filter { it.name.matches(Regex("[a-f0-9]{64}\\.json")) && it.name !in retained }
            ?.forEach { it.delete() }
    }

    fun registry(space: String): PluginOpenWithRegistry {
        val installed = installed(space)
        val overridden = installed.map { it.id }.toSet()
        val bundled =
            PluginOpenWithRegistry.bundled(context.assets).allViews().filter {
                it.id.substringBefore('/') !in overridden
            }
        val defaults = fileDefaults(space)
        return PluginOpenWithRegistry(
            bundled + installed.filter { it.enabled }.flatMap {
                manifestFileViews(it.manifest, it.revision)
            },
            defaults.keys().asSequence().associateWith(defaults::getString),
        )
    }

    suspend fun program(space: String, id: String): JSONObject =
        withContext(Dispatchers.IO) {
            val plugin = installed(space).single { it.id == id && it.enabled }
            val bytes =
                File(directory, "${plugin.revision}.json").inputStream().use {
                    PluginMarketTransport.bounded(it, PluginMarketTransport.packageLimit)
                }
            require(PluginMarketTransport.hash(bytes) == plugin.revision) { tr("插件校验失败，请重新安装") }
            JSONObject(String(bytes, Charsets.UTF_8))
        }

    suspend fun source(space: String, view: PluginFileView): String? =
        withContext(Dispatchers.IO) {
            val revision = view.revision ?: return@withContext null
            require(
                installed(space).any {
                    it.enabled && it.id == view.id.substringBefore('/') && it.revision == revision
                }
            ) {
                tr("插件未在当前 Space 启用")
            }
            val bytes =
                File(directory, "$revision.json").inputStream().use {
                    PluginMarketTransport.bounded(it, PluginMarketTransport.packageLimit)
                }
            require(PluginMarketTransport.hash(bytes) == revision) { tr("插件文件校验失败，请重新安装") }
            JSONObject(String(bytes, Charsets.UTF_8))
                .getJSONObject("modules")
                .getString(checkNotNull(view.entry))
        }
}
