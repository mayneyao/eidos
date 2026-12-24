package space.eidos.android

import java.io.File
import java.net.UnknownHostException
import java.nio.file.Files
import org.junit.Assert.*
import org.junit.Test

class PluginMarketCatalogTest {
    private fun tempDir(): File = Files.createTempDirectory("market-catalog").toFile()

    private fun resolver(
        cacheFile: File,
        limit: Int = MarketCatalogResolver.REGISTRY_LIMIT,
        writeCache: (File, ByteArray) -> Unit = { file, bytes -> file.writeBytes(bytes) },
    ) =
        MarketCatalogResolver<String>(
            cacheFile = cacheFile,
            limit = limit,
            parse = { bytes ->
                val text = String(bytes, Charsets.UTF_8)
                require(text != "bad" && text != "not-json") { "invalid catalog" }
                if (text.isEmpty()) emptyList() else text.split(",")
            },
            writeCache = writeCache,
        )

    @Test
    fun coldStartHttp404FallsBackToBundledCatalog() {
        val resolver = resolver(File(tempDir(), "cache.json"))
        val result =
            resolver.resolve(
                fetch = { throw HttpStatusException(404) },
                bundled = { "canvas,journals".toByteArray() },
            )
        assertEquals(MarketCatalogSource.BUNDLED, result.source)
        assertEquals(listOf("canvas", "journals"), result.plugins)
        assertEquals(MarketFailureKind.UNAVAILABLE, result.failure?.kind)
        assertEquals(404, result.failure?.httpStatus)
    }

    @Test
    fun coldStartHttp404WithoutBundledIsUnavailable() {
        val resolver = resolver(File(tempDir(), "cache.json"))
        val result = resolver.resolve(fetch = { throw HttpStatusException(404) })
        assertEquals(MarketCatalogSource.UNAVAILABLE, result.source)
        assertTrue(result.plugins.isEmpty())
        assertEquals(404, result.failure?.httpStatus)
    }

    @Test
    fun networkSuccessCachesAtomicallyAndLaterOutageUsesCache() {
        val cacheFile = File(tempDir(), "cache.json")
        val resolver = resolver(cacheFile)
        var bundledConsulted = false
        val online =
            resolver.resolve(
                fetch = { "canvas,chart".toByteArray() },
                bundled = {
                    bundledConsulted = true
                    "bundled".toByteArray()
                },
            )
        assertEquals(MarketCatalogSource.NETWORK, online.source)
        assertEquals(listOf("canvas", "chart"), online.plugins)
        assertFalse(bundledConsulted)
        assertEquals("canvas,chart", cacheFile.readText())

        val recovered =
            resolver.resolve(
                fetch = { throw HttpStatusException(404) },
                bundled = {
                    bundledConsulted = true
                    "bundled".toByteArray()
                },
            )
        assertEquals(MarketCatalogSource.CACHE, recovered.source)
        assertEquals(listOf("canvas", "chart"), recovered.plugins)
        assertFalse(bundledConsulted)
    }

    @Test
    fun invalidNetworkPayloadNeverOverwritesLastGoodCache() {
        val cacheFile = File(tempDir(), "cache.json").apply { writeText("canvas,chart") }
        val resolver = resolver(cacheFile)
        val result =
            resolver.resolve(fetch = { "bad".toByteArray() }, bundled = { "bundled".toByteArray() })
        assertEquals(MarketCatalogSource.CACHE, result.source)
        assertEquals(listOf("canvas", "chart"), result.plugins)
        assertEquals(MarketFailureKind.INVALID, result.failure?.kind)
        assertEquals("canvas,chart", cacheFile.readText())
    }

    @Test
    fun corruptCacheIsIgnoredAndBundledUsed() {
        val cacheFile = File(tempDir(), "cache.json").apply { writeText("not-json") }
        val resolver = resolver(cacheFile)
        val result =
            resolver.resolve(
                fetch = { throw UnknownHostException("offline") },
                bundled = { "bundled".toByteArray() },
            )
        assertEquals(MarketCatalogSource.BUNDLED, result.source)
        assertEquals(MarketFailureKind.OFFLINE, result.failure?.kind)
    }

    @Test
    fun legitimateEmptyNetworkCatalogDoesNotFallBack() {
        val cacheFile = File(tempDir(), "cache.json").apply { writeText("stale") }
        var bundledConsulted = false
        val result =
            resolver(cacheFile).resolve(
                fetch = { ByteArray(0) },
                bundled = {
                    bundledConsulted = true
                    "bundled".toByteArray()
                },
            )
        assertEquals(MarketCatalogSource.EMPTY_NETWORK, result.source)
        assertTrue(result.plugins.isEmpty())
        assertNull(result.failure)
        assertFalse(bundledConsulted)
    }

    @Test
    fun failedCacheWriteDoesNotFailValidatedNetworkResult() {
        val resolver =
            resolver(
                File(tempDir(), "cache.json"),
                writeCache = { _, _ -> error("disk full") },
            )
        val result = resolver.resolve(fetch = { "canvas".toByteArray() })
        assertEquals(MarketCatalogSource.NETWORK, result.source)
        assertEquals(listOf("canvas"), result.plugins)
    }

    @Test
    fun invalidBundledCatalogIsUnavailableNotEmptySuccess() {
        val resolver = resolver(File(tempDir(), "cache.json"))
        val result =
            resolver.resolve(fetch = { throw HttpStatusException(500) }, bundled = { "bad".toByteArray() })
        assertEquals(MarketCatalogSource.UNAVAILABLE, result.source)
        assertTrue(result.plugins.isEmpty())
    }

    @Test
    fun failureClassificationDistinguishesHttpOfflineAndInvalid() {
        assertEquals(MarketFailureKind.UNAVAILABLE, marketFailure(HttpStatusException(404)).kind)
        assertEquals(404, marketFailure(HttpStatusException(404)).httpStatus)
        assertEquals(MarketFailureKind.OFFLINE, marketFailure(UnknownHostException("x")).kind)
        assertEquals(
            MarketFailureKind.INVALID,
            marketFailure(InvalidMarketCatalogException(IllegalArgumentException("x"))).kind,
        )
        assertEquals(
            MarketFailureKind.INVALID,
            marketFailure(IllegalArgumentException("bad catalog")).kind,
        )
        val legacy = marketFailure(IllegalStateException("插件下载失败：HTTP 503"))
        assertEquals(MarketFailureKind.UNAVAILABLE, legacy.kind)
        assertEquals(503, legacy.httpStatus)
    }

    @Test
    fun failureMessagesMentionRetryAndLocalManagement() {
        for (failure in
            listOf(
                MarketFailure(MarketFailureKind.UNAVAILABLE, 404),
                MarketFailure(MarketFailureKind.OFFLINE),
                MarketFailure(MarketFailureKind.INVALID),
            )) {
            assertTrue(failure.message.contains("重试"))
            assertTrue(failure.message.contains("本地导入"))
        }
        assertTrue(MarketFailure(MarketFailureKind.UNAVAILABLE, 404).message.contains("404"))
    }
}
