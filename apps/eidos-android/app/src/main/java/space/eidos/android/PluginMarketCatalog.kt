package space.eidos.android

import android.util.AtomicFile
import java.io.File
import java.io.IOException
import java.net.ConnectException
import java.net.SocketTimeoutException
import java.net.UnknownHostException
import javax.net.ssl.SSLException
import kotlinx.coroutines.CancellationException

/** How a market catalog was obtained. [UNAVAILABLE] means no source produced a catalog. */
enum class MarketCatalogSource {
    NETWORK,
    EMPTY_NETWORK,
    CACHE,
    BUNDLED,
    UNAVAILABLE,
}

enum class MarketFailureKind {
    /** Registry endpoint answered with an HTTP error (for example 404) or could not be read. */
    UNAVAILABLE,
    /** No usable connection to the registry endpoint. */
    OFFLINE,
    /** Registry answered, but the payload did not validate as a market catalog. */
    INVALID,
}

data class MarketFailure(val kind: MarketFailureKind, val httpStatus: Int? = null) {
    val message: String
        get() =
            when (kind) {
                MarketFailureKind.UNAVAILABLE ->
                    if (httpStatus != null)
                        tr(
                            "插件市场目录不可用（HTTP {0}）。请重试，或继续管理已安装和本地导入插件。",
                            httpStatus,
                        )
                    else tr("插件市场暂时不可用。请重试，或继续管理已安装和本地导入插件。")
                MarketFailureKind.OFFLINE ->
                    tr("无法连接插件市场，请检查网络后重试。仍可管理已安装和本地导入插件。")
                MarketFailureKind.INVALID ->
                    tr("插件市场目录无效，已忽略这次结果。请重试，或继续管理已安装和本地导入插件。")
            }
}

data class MarketCatalogResult<T>(
    val plugins: List<T>,
    val source: MarketCatalogSource,
    val failure: MarketFailure? = null,
)

internal fun marketFailure(error: Throwable): MarketFailure {
    var cause: Throwable? = error
    while (cause != null) {
        when (cause) {
            is HttpStatusException -> return MarketFailure(MarketFailureKind.UNAVAILABLE, cause.status)
            is InvalidMarketCatalogException -> return MarketFailure(MarketFailureKind.INVALID)
            is IllegalArgumentException -> return MarketFailure(MarketFailureKind.INVALID)
            is UnknownHostException,
            is SocketTimeoutException,
            is ConnectException,
            is SSLException -> return MarketFailure(MarketFailureKind.OFFLINE)
            else -> Unit
        }
        cause = cause.cause
    }
    Regex("HTTP (\\d{3})").find(error.message.orEmpty())?.let { match ->
        return MarketFailure(MarketFailureKind.UNAVAILABLE, match.groupValues[1].toInt())
    }
    if (error is IOException) return MarketFailure(MarketFailureKind.OFFLINE)
    return MarketFailure(MarketFailureKind.UNAVAILABLE)
}

/** Marker for payloads rejected by catalog validation, kept distinct from transport failures. */
internal class InvalidMarketCatalogException(cause: Throwable) : IllegalStateException(cause)

/**
 * Resolves the plugin market catalog in order: network, then the last validated catalog cached on
 * disk, then the registry bundled with the app. A payload only reaches the cache after [parse]
 * accepts it, and cache writes are atomic so an interrupted write cannot replace the last good
 * catalog. An empty catalog from the network is a legitimate result and never falls back.
 */
internal class MarketCatalogResolver<T>(
    private val cacheFile: File,
    private val limit: Int = REGISTRY_LIMIT,
    private val parse: (ByteArray) -> List<T>,
    private val writeCache: (File, ByteArray) -> Unit = { file, bytes ->
        val atomic = AtomicFile(file)
        val stream = atomic.startWrite()
        try {
            stream.write(bytes)
            atomic.finishWrite(stream)
        } catch (error: Exception) {
            atomic.failWrite(stream)
            throw error
        }
    },
) {
    fun resolve(fetch: () -> ByteArray, bundled: () -> ByteArray? = { null }): MarketCatalogResult<T> {
        val failure =
            try {
                val bytes = fetch()
                val plugins =
                    try {
                        parse(bytes)
                    } catch (error: CancellationException) {
                        throw error
                    } catch (error: Exception) {
                        throw InvalidMarketCatalogException(error)
                    }
                try {
                    writeCache(cacheFile, bytes)
                } catch (error: CancellationException) {
                    throw error
                } catch (_: Exception) {
                    // The validated network result is already usable; a failed cache write
                    // must not turn a successful refresh into an error.
                }
                return MarketCatalogResult(
                    plugins,
                    if (plugins.isEmpty()) MarketCatalogSource.EMPTY_NETWORK else MarketCatalogSource.NETWORK,
                )
            } catch (error: CancellationException) {
                throw error
            } catch (error: Exception) {
                marketFailure(error)
            }
        readCache()?.let { plugins ->
            return MarketCatalogResult(plugins, MarketCatalogSource.CACHE, failure)
        }
        val bundledBytes =
            try {
                bundled()
            } catch (error: CancellationException) {
                throw error
            } catch (_: Exception) {
                null
            }
        if (bundledBytes != null) {
            val plugins =
                try {
                    parse(bundledBytes)
                } catch (error: CancellationException) {
                    throw error
                } catch (_: Exception) {
                    null
                }
            if (plugins != null) {
                return MarketCatalogResult(plugins, MarketCatalogSource.BUNDLED, failure)
            }
        }
        return MarketCatalogResult(emptyList(), MarketCatalogSource.UNAVAILABLE, failure)
    }

    private fun readCache(): List<T>? {
        if (!cacheFile.isFile) return null
        val bytes =
            try {
                cacheFile.inputStream().use { PluginMarketTransport.bounded(it, limit) }
            } catch (error: CancellationException) {
                throw error
            } catch (_: Exception) {
                return null
            }
        return try {
            parse(bytes)
        } catch (error: CancellationException) {
            throw error
        } catch (_: Exception) {
            null
        }
    }

    companion object {
        const val REGISTRY_LIMIT = 2 * 1024 * 1024
    }
}
