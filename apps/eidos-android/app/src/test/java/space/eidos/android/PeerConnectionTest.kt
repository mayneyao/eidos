package space.eidos.android

import java.io.BufferedReader
import java.io.File
import java.io.FileInputStream
import java.io.InputStream
import java.io.InputStreamReader
import java.io.OutputStream
import java.net.ConnectException
import java.net.InetAddress
import java.net.URL
import java.nio.file.Files
import java.security.KeyStore
import java.security.MessageDigest
import java.security.Principal
import java.security.cert.Certificate
import java.security.cert.X509Certificate
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger
import javax.net.ssl.HttpsURLConnection
import javax.net.ssl.KeyManagerFactory
import javax.net.ssl.SSLContext
import javax.net.ssl.SSLServerSocket
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.async
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotSame
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

private class FakeHttpsURLConnection(url: String) : HttpsURLConnection(URL(url)) {
    val disconnected = AtomicBoolean(false)

    override fun disconnect() {
        disconnected.set(true)
    }

    override fun usingProxy(): Boolean = false

    override fun connect() {}

    override fun getCipherSuite(): String = ""

    override fun getLocalCertificates(): Array<Certificate>? = null

    override fun getServerCertificates(): Array<Certificate> = emptyArray()

    override fun getPeerPrincipal(): Principal? = null

    override fun getLocalPrincipal(): Principal? = null

    override fun getInputStream(): InputStream = InputStream.nullInputStream()

    override fun getOutputStream(): OutputStream = OutputStream.nullOutputStream()
}

class PeerConnectionTest {
    private val fingerprint = "a".repeat(64)
    private val url = "https://192.168.1.42:8443"

    @Test
    fun pooledConnectionsShareTlsObjectsButNotInstances() {
        val first = PeerConnection.pooled(url, fingerprint, "token-1", "Desktop")
        val second = PeerConnection.pooled(url, fingerprint, "token-1", "Desktop")
        assertNotSame(first, second)
        assertSame(first.socketFactory, second.socketFactory)
        assertSame(first.hostnameVerifier, second.hostnameVerifier)
    }

    @Test
    fun normalCompletionDoesNotDisconnectOverlappingRequests() = runBlocking {
        val connA = PeerConnection.pooled(url, fingerprint, "token-1", "Desktop")
        val connB = PeerConnection.pooled(url, fingerprint, "token-1", "Desktop")
        val reqA = FakeHttpsURLConnection("$url/spaces")
        val reqB = FakeHttpsURLConnection("$url/sync")

        val bStarted = CompletableDeferred<Unit>()
        val finishB = CompletableDeferred<Unit>()

        val jobB = async {
            connB.cancellable {
                connB.registerRequest(reqB)
                bStarted.complete(Unit)
                finishB.await()
                connB.unregisterRequest(reqB)
            }
        }
        withTimeout(2_000) { bStarted.await() }

        // Normal completion of connA's cancellable block must never disconnect reqA or reqB.
        connA.cancellable {
            connA.registerRequest(reqA)
        }
        assertFalse(reqA.disconnected.get())
        assertFalse(reqB.disconnected.get())

        finishB.complete(Unit)
        withTimeout(2_000) { jobB.await() }
        assertFalse(reqB.disconnected.get())
    }

    @Test
    fun cancellationDisconnectsOnlyCancelledOperation() = runBlocking {
        val connA = PeerConnection.pooled(url, fingerprint, "token-1", "Desktop")
        val connB = PeerConnection.pooled(url, fingerprint, "token-1", "Desktop")
        val reqA = FakeHttpsURLConnection("$url/sync")
        val reqB = FakeHttpsURLConnection("$url/spaces")

        val aStarted = CompletableDeferred<Unit>()
        val finishA = CompletableDeferred<Unit>()
        val bStarted = CompletableDeferred<Unit>()
        val finishB = CompletableDeferred<Unit>()

        val jobA = async {
            connA.cancellable {
                connA.registerRequest(reqA)
                aStarted.complete(Unit)
                finishA.await()
            }
        }
        val jobB = async {
            connB.cancellable {
                connB.registerRequest(reqB)
                bStarted.complete(Unit)
                finishB.await()
                connB.unregisterRequest(reqB)
            }
        }

        withTimeout(2_000) {
            aStarted.await()
            bStarted.await()
        }

        jobA.cancelAndJoin()
        assertTrue(reqA.disconnected.get())
        assertFalse(reqB.disconnected.get())

        finishB.complete(Unit)
        withTimeout(2_000) { jobB.await() }
        assertFalse(reqB.disconnected.get())
    }

    @Test
    fun cachedEndpointRetriesOnTransportFailure() = runBlocking {
        val initial = PeerConnection.pooled(url, fingerprint, "token-1", "Desktop")
        val fresh = PeerConnection.pooled("https://50.0.1.20:8443", fingerprint, "token-1", "Desktop")
        val invalidated = AtomicInteger(0)
        val reconnected = AtomicInteger(0)
        val attempts = AtomicInteger(0)

        val (used, outcome) =
            withCachedPeerEndpointRetry(
                usedCache = true,
                initial = initial,
                invalidate = { invalidated.incrementAndGet() },
                reconnect = {
                    reconnected.incrementAndGet()
                    fresh
                },
            ) { conn ->
                if (attempts.incrementAndGet() == 1) {
                    throw PeerEndpointUnreachableException(ConnectException("Connection refused"))
                }
                conn.url
            }

        assertEquals(1, invalidated.get())
        assertEquals(1, reconnected.get())
        assertEquals(2, attempts.get())
        assertSame(fresh, used)
        assertEquals("https://50.0.1.20:8443", outcome)
    }

    @Test
    fun cachedEndpointDoesNotRetryBusinessConflictOrCancellation() = runBlocking {
        val initial = PeerConnection.pooled(url, fingerprint, "token-1", "Desktop")
        val invalidated = AtomicInteger(0)
        val reconnected = AtomicInteger(0)
        val attempts = AtomicInteger(0)

        val conflictError =
            runCatching {
                    withCachedPeerEndpointRetry(
                        usedCache = true,
                        initial = initial,
                        invalidate = { invalidated.incrementAndGet() },
                        reconnect = {
                            reconnected.incrementAndGet()
                            initial
                        },
                    ) {
                        attempts.incrementAndGet()
                        error("双方版本已保留。请到电脑的「同步」处理冲突，完成后回到手机点击「同步」。")
                    }
                }
                .exceptionOrNull()

        assertTrue(conflictError is IllegalStateException)
        assertTrue(conflictError!!.message!!.contains("处理冲突"))
        assertEquals(0, invalidated.get())
        assertEquals(0, reconnected.get())
        assertEquals(1, attempts.get())

        val cancellationError =
            runCatching {
                    withCachedPeerEndpointRetry(
                        usedCache = true,
                        initial = initial,
                        invalidate = { invalidated.incrementAndGet() },
                        reconnect = {
                            reconnected.incrementAndGet()
                            initial
                        },
                    ) {
                        attempts.incrementAndGet()
                        throw CancellationException("stopped")
                    }
                }
                .exceptionOrNull()

        assertTrue(cancellationError is CancellationException)
        assertEquals(0, invalidated.get())
        assertEquals(0, reconnected.get())
        assertEquals(2, attempts.get())
    }

    private data class LoopbackHttpsRequest(
        val method: String,
        val path: String,
        val headers: Map<String, String>,
    )

    private data class LoopbackHttpsResponse(
        val status: Int,
        val reason: String,
        val body: String,
        val contentType: String = "text/plain; charset=utf-8",
    )

    private class LoopbackHttpsServer(
        private val handler: (LoopbackHttpsRequest) -> LoopbackHttpsResponse,
    ) : AutoCloseable {
        private val tempDir: File = Files.createTempDirectory("peer-https-test").toFile()
        val fingerprint: String
        private val serverSocket: SSLServerSocket
        private val executor = Executors.newCachedThreadPool()
        val requests = CopyOnWriteArrayList<LoopbackHttpsRequest>()

        val url: String
            get() = "https://127.0.0.1:${serverSocket.localPort}"

        init {
            val keystoreFile = File(tempDir, "peer.p12")
            val keytool = File(System.getProperty("java.home"), "bin/keytool").path
            val process =
                ProcessBuilder(
                        keytool,
                        "-genkeypair",
                        "-alias",
                        "peer",
                        "-keyalg",
                        "RSA",
                        "-keysize",
                        "2048",
                        "-validity",
                        "1",
                        "-storetype",
                        "PKCS12",
                        "-keystore",
                        keystoreFile.path,
                        "-storepass",
                        "changeit",
                        "-keypass",
                        "changeit",
                        "-dname",
                        "CN=127.0.0.1",
                    )
                    .redirectErrorStream(true)
                    .start()
            val output = process.inputStream.bufferedReader().readText()
            check(process.waitFor() == 0) { "keytool failed: $output" }

            val keyStore = KeyStore.getInstance("PKCS12")
            FileInputStream(keystoreFile).use { keyStore.load(it, "changeit".toCharArray()) }
            val cert = keyStore.getCertificate("peer") as X509Certificate
            fingerprint =
                MessageDigest.getInstance("SHA-256")
                    .digest(cert.encoded)
                    .joinToString("") { "%02x".format(it) }

            val kmf = KeyManagerFactory.getInstance(KeyManagerFactory.getDefaultAlgorithm())
            kmf.init(keyStore, "changeit".toCharArray())
            val sslContext = SSLContext.getInstance("TLS")
            sslContext.init(kmf.keyManagers, null, null)

            serverSocket =
                sslContext.serverSocketFactory.createServerSocket(
                    0,
                    8,
                    InetAddress.getByName("127.0.0.1"),
                ) as SSLServerSocket

            executor.execute {
                while (!serverSocket.isClosed) {
                    val socket =
                        try {
                            serverSocket.accept()
                        } catch (_: Exception) {
                            break
                        }
                    executor.execute {
                        socket.use { client ->
                            runCatching {
                                val reader = BufferedReader(InputStreamReader(client.getInputStream(), Charsets.US_ASCII))
                                val requestLine = reader.readLine() ?: return@runCatching
                                val parts = requestLine.split(" ")
                                val method = parts.getOrElse(0) { "GET" }
                                val path = parts.getOrElse(1) { "/" }
                                val headers = mutableMapOf<String, String>()
                                while (true) {
                                    val line = reader.readLine() ?: break
                                    if (line.isEmpty()) break
                                    val colon = line.indexOf(':')
                                    if (colon > 0) {
                                        headers[line.substring(0, colon).trim().lowercase()] =
                                            line.substring(colon + 1).trim()
                                    }
                                }
                                val req = LoopbackHttpsRequest(method, path, headers)
                                requests.add(req)
                                val resp = handler(req)
                                val bodyBytes = resp.body.toByteArray(Charsets.UTF_8)
                                val responseHead =
                                    "HTTP/1.1 ${resp.status} ${resp.reason}\r\n" +
                                        "Content-Type: ${resp.contentType}\r\n" +
                                        "Content-Length: ${bodyBytes.size}\r\n" +
                                        "Connection: close\r\n\r\n"
                                client.getOutputStream().apply {
                                    write(responseHead.toByteArray(Charsets.US_ASCII))
                                    write(bodyBytes)
                                    flush()
                                }
                            }
                        }
                    }
                }
            }
        }

        override fun close() {
            runCatching { serverSocket.close() }
            executor.shutdownNow()
            tempDir.deleteRecursively()
        }
    }

    @Test
    fun readIncomingMainRefOverLoopbackHttpsHandles200And404And401AndOversize() {
        val validHead = "e".repeat(64)
        var mode = "valid"
        LoopbackHttpsServer { req ->
            assertEquals("GET", req.method)
            assertEquals("/peer/incoming/raw/refs/heads/main", req.path)
            assertEquals("Bearer dev-token", req.headers["authorization"])
            assertEquals("1", req.headers["graft-protocol"])
            when (mode) {
                "valid" -> LoopbackHttpsResponse(200, "OK", "$validHead\n")
                "missing" -> LoopbackHttpsResponse(404, "Not Found", "")
                "unauthorized" ->
                    LoopbackHttpsResponse(401, "Unauthorized", "{\"error\":\"Device is not authorized\"}")
                else -> LoopbackHttpsResponse(200, "OK", "a".repeat(200))
            }
        }.use { server ->
            val conn = PeerConnection.pooled(server.url, server.fingerprint, "dev-token", "Desktop")

            assertEquals(validHead, conn.readIncomingMainRef(timeoutMillis = 5_000))

            mode = "missing"
            assertNull(conn.readIncomingMainRef(timeoutMillis = 5_000))

            mode = "oversize"
            assertNull(conn.readIncomingMainRef(timeoutMillis = 5_000))

            mode = "unauthorized"
            val authError =
                assertThrows(IllegalStateException::class.java) {
                    conn.readIncomingMainRef(timeoutMillis = 5_000)
                }
            assertEquals("Device is not authorized", authError.message)
            val classified = classifyPeerError(authError)
            assertTrue(isPeerUnauthorizedError(classified))
        }
    }

    @Test
    fun simulatedLite045BareFalseVsDetailedSeedProbeRequestCounts() {
        val existingHead = "f".repeat(64)
        var refExists = true
        LoopbackHttpsServer {
            if (refExists) LoopbackHttpsResponse(200, "OK", "$existingHead\n")
            else LoopbackHttpsResponse(404, "Not Found", "")
        }.use { server ->
            val conn = PeerConnection.pooled(server.url, server.fingerprint, "dev-token", "Desktop")

            // Simulated Lite 0.45: cycle 1 seeds cleanly (0 probes), cycles 2..4 return bare {seeded:false}
            // and trigger exactly 1 read-only GET probe per cycle (total 3 GETs).
            assertEquals(
                PeerSeedDecision.Proceed,
                peerSeedDecision(seeded = true, alreadySeededFlag = false, seedReason = null) {
                    conn.readIncomingMainRef(timeoutMillis = 5_000)
                },
            )
            repeat(3) {
                assertEquals(
                    PeerSeedDecision.Proceed,
                    peerSeedDecision(seeded = false, alreadySeededFlag = false, seedReason = null) {
                        conn.readIncomingMainRef(timeoutMillis = 5_000)
                    },
                )
            }
            assertEquals(3, server.requests.size)

            // Detailed Lite response: already_seeded across 4 cycles produces 0 additional GET probes.
            val beforeDetailed = server.requests.size
            repeat(4) {
                assertEquals(
                    PeerSeedDecision.Proceed,
                    peerSeedDecision(seeded = false, alreadySeededFlag = true, seedReason = "already_seeded") {
                        conn.readIncomingMainRef(timeoutMillis = 5_000)
                    },
                )
            }
            assertEquals(beforeDetailed, server.requests.size)

            // Simulated Lite 0.45 bare {seeded:false} with 404 incoming ref refuses without blind push.
            refExists = false
            assertEquals(
                PeerSeedDecision.Refused(null),
                peerSeedDecision(seeded = false, alreadySeededFlag = false, seedReason = null) {
                    conn.readIncomingMainRef(timeoutMillis = 5_000)
                },
            )
            assertEquals(beforeDetailed + 1, server.requests.size)
        }
    }

    @Test
    fun resolvePeerCandidatesDistinguishesRevokedSpaceClosedAndOffline() = runBlocking {
        val conn = PeerConnection.pooled(url, fingerprint, "token-1", "Desktop")
        val verified = VerifiedPeer(conn, listOf(PeerSpace("s1", "Notes", url, fingerprint)))

        // 1. Pinned-TLS 401 is surfaced as unauthorized (not swallowed as generic offline).
        val revokedError =
            runCatching {
                    resolvePeerCandidates(
                        listOf(
                            { PeerCandidateOutcome.Unreachable },
                            { PeerCandidateOutcome.Unauthorized(IllegalStateException("Device is not authorized")) },
                        )
                    )
                }
                .exceptionOrNull()
        assertNotNull(revokedError)
        assertTrue(isPeerUnauthorizedError(revokedError!!))
        assertTrue(revokedError.message!!.contains("尚未授权"))

        // 2. Verified /spaces without requested Space is surfaced as Space closed (not generic offline).
        val closedError =
            runCatching {
                    resolvePeerCandidates(
                        listOf(
                            { PeerCandidateOutcome.Unreachable },
                            { PeerCandidateOutcome.SpaceNotOffered },
                        )
                    )
                }
                .exceptionOrNull()
        assertNotNull(closedError)
        assertTrue(isPeerSpaceClosedError(closedError!!))
        assertTrue(closedError.message!!.contains("已关闭"))

        // 3. All unreachable yields offline message.
        val offlineError =
            runCatching {
                    resolvePeerCandidates(
                        listOf(
                            { PeerCandidateOutcome.Unreachable },
                            { PeerCandidateOutcome.Unreachable },
                        )
                    )
                }
                .exceptionOrNull()
        assertNotNull(offlineError)
        assertFalse(isPeerUnauthorizedError(offlineError!!))
        assertFalse(isPeerSpaceClosedError(offlineError))
        assertTrue(offlineError.message!!.contains("未找到已配对电脑"))

        // 4. A matching candidate still wins even when another candidate returned SpaceNotOffered or Unreachable.
        val matched =
            resolvePeerCandidates(
                listOf(
                    { PeerCandidateOutcome.Unreachable },
                    { PeerCandidateOutcome.SpaceNotOffered },
                    { PeerCandidateOutcome.Matched(verified) },
                )
            )
        assertSame(verified, matched)
    }

    @Test
    fun tunnelTracksReceivedAndSentBytesAcrossInterruptedDownloadRetry() {
        val fullPayload = "EIDOS-DATA-".repeat(2048) // ~22 KiB
        val partialPayload = fullPayload.substring(0, 4096)
        val attempt = AtomicInteger(0)

        LoopbackHttpsServer { req ->
            assertEquals("GET", req.method)
            assertEquals("/peer/space/segments/pack-1", req.path)
            if (attempt.incrementAndGet() == 1) {
                LoopbackHttpsResponse(200, "OK", partialPayload)
            } else {
                LoopbackHttpsResponse(200, "OK", fullPayload)
            }
        }.use { server ->
            val conn = PeerConnection.pooled(server.url, server.fingerprint, "dev-token", "Desktop")

            fun fetchOverTunnel(): Pair<Long, Long> {
                conn.tunnel().use { tunnel ->
                    val port = java.net.URI(tunnel.remoteUrl.replace("graft+http://", "http://")).port
                    java.net.Socket("127.0.0.1", port).use { socket ->
                        socket.soTimeout = 5_000
                        val req =
                            "GET /peer/space/segments/pack-1 HTTP/1.1\r\n" +
                                "Host: 127.0.0.1:$port\r\n" +
                                "Connection: close\r\n\r\n"
                        socket.getOutputStream().write(req.toByteArray(Charsets.US_ASCII))
                        socket.getOutputStream().flush()
                        socket.getInputStream().readBytes()
                    }
                    // Wait briefly for relay threads to finalize byte counters.
                    val deadline = System.currentTimeMillis() + 1_000L
                    while (tunnel.receivedBytes == 0L && System.currentTimeMillis() < deadline) {
                        Thread.sleep(10)
                    }
                    return tunnel.receivedBytes to tunnel.sentBytes
                }
            }

            val (attempt1Rx, attempt1Tx) = fetchOverTunnel()
            assertTrue("Attempt 1 should record partial received bytes", attempt1Rx >= partialPayload.length)
            assertTrue("Attempt 1 should record sent request bytes", attempt1Tx > 0L)

            val (attempt2Rx, attempt2Tx) = fetchOverTunnel()
            assertTrue("Attempt 2 should record full received bytes", attempt2Rx >= fullPayload.length)
            assertTrue("Attempt 2 received bytes should exceed partial Attempt 1", attempt2Rx > attempt1Rx)
            assertTrue("Attempt 2 should record sent request bytes", attempt2Tx > 0L)
        }
    }

    @Test
    fun loopbackPinnedTls413ClassifiesWithSentBytesAndRecordsPayloadTooLarge() {
        LoopbackHttpsServer { req ->
            assertEquals("PUT", req.method)
            assertEquals("/peer/incoming/objects/oversize", req.path)
            LoopbackHttpsResponse(
                413,
                "Payload Too Large",
                "{\"error\":\"Peer object exceeds 256 MiB\"}",
                "application/json",
            )
        }.use { server ->
            val conn = PeerConnection.pooled(server.url, server.fingerprint, "dev-token", "Desktop")
            val body = "x".repeat(8192)
            var responseStatusLine = ""
            var sentBytes = 0L

            conn.tunnel().use { tunnel ->
                val port = java.net.URI(tunnel.remoteUrl.replace("graft+http://", "http://")).port
                java.net.Socket("127.0.0.1", port).use { socket ->
                    socket.soTimeout = 5_000
                    val req =
                        "PUT /peer/incoming/objects/oversize HTTP/1.1\r\n" +
                            "Host: 127.0.0.1:$port\r\n" +
                            "Content-Length: ${body.length}\r\n" +
                            "Connection: close\r\n\r\n" +
                            body
                    socket.getOutputStream().write(req.toByteArray(Charsets.US_ASCII))
                    socket.getOutputStream().flush()
                    val responseText = socket.getInputStream().bufferedReader().readText()
                    responseStatusLine = responseText.lineSequence().firstOrNull().orEmpty()
                }
                val deadline = System.currentTimeMillis() + 1_000L
                while (tunnel.sentBytes < body.length && System.currentTimeMillis() < deadline) {
                    Thread.sleep(10)
                }
                sentBytes = tunnel.sentBytes
            }

            assertTrue("Expected HTTP 413 response, got: $responseStatusLine", responseStatusLine.contains("413"))
            assertTrue("Tunnel should record uploaded bytes", sentBytes >= body.length)

            val classified = classifyPeerError(IllegalStateException("413 Request too large"), sentBytes)
            assertTrue(classified.message!!.contains("256 MiB"))
            assertTrue(classified.message!!.contains("KiB") || classified.message!!.contains("MiB"))
            assertTrue(classified.message!!.contains("本机文件已保留"))

            val status =
                recordPeerSyncFailure(
                    recordPeerSyncSuccess(PeerSpaceSyncStatus(), nowMillis = 1_000L),
                    classified,
                    nowMillis = 2_000L,
                    isAutoReceive = false,
                )
            assertEquals(PeerSpaceSyncState.NEEDS_ATTENTION, status.state)
            assertEquals(PeerAttentionReason.PAYLOAD_TOO_LARGE, status.attentionReason)
            assertEquals(1_000L, status.lastSuccessAt)
        }
    }

    @Test
    fun loopbackPinnedTlsNeedsReviewThenResolvedReadyLoop() {
        var resolved = false
        LoopbackHttpsServer { req ->
            assertEquals("POST", req.method)
            assertEquals("/sync", req.path)
            if (!resolved) {
                LoopbackHttpsResponse(
                    200,
                    "OK",
                    "{\"state\":\"needs_review\",\"protocol\":2,\"space\":\"s1\",\"spaceName\":\"Team Notes\",\"device\":\"Pixel\"}",
                    "application/json",
                )
            } else {
                LoopbackHttpsResponse(
                    200,
                    "OK",
                    "{\"state\":\"ready\",\"protocol\":2,\"head\":\"${"a".repeat(64)}\"}",
                    "application/json",
                )
            }
        }.use { server ->
            val conn = PeerConnection.pooled(server.url, server.fingerprint, "dev-token", "MacBook Pro")

            fun postSync(): String {
                val http = java.net.URI(server.url + "/sync").toURL().openConnection() as HttpsURLConnection
                http.sslSocketFactory = conn.socketFactory
                http.hostnameVerifier = conn.hostnameVerifier
                http.requestMethod = "POST"
                http.doOutput = true
                http.setRequestProperty("Authorization", "Bearer dev-token")
                http.setRequestProperty("Content-Type", "application/json")
                try {
                    http.outputStream.use { it.write("{\"incoming\":true}".toByteArray()) }
                    assertEquals(200, http.responseCode)
                    return http.inputStream.bufferedReader().use { it.readText() }
                } finally {
                    http.disconnect()
                }
            }

            // Round 1: desktop returns needs_review with spaceName -> correlated conflict message & DIVERGED status.
            val reviewBody = postSync()
            assertTrue(reviewBody.contains("\"state\":\"needs_review\""))
            assertTrue(reviewBody.contains("\"spaceName\":\"Team Notes\""))
            val conflictMessage = peerConflictReviewMessage(conn.name, "Team Notes")
            assertTrue(conflictMessage.contains("MacBook Pro"))
            assertTrue(conflictMessage.contains("Team Notes"))
            assertTrue(conflictMessage.contains("处理冲突"))

            val diverged =
                recordPeerSyncFailure(
                    recordPeerSyncSuccess(PeerSpaceSyncStatus(), nowMillis = 1_000L),
                    IllegalStateException(conflictMessage),
                    nowMillis = 2_000L,
                    isAutoReceive = false,
                )
            assertEquals(PeerSpaceSyncState.NEEDS_ATTENTION, diverged.state)
            assertEquals(PeerAttentionReason.DIVERGED, diverged.attentionReason)
            assertFalse(diverged.shouldAttemptAutoReceive(10_000L))

            // Round 2: after desktop resolves merge, /sync returns ready -> status recovers to SYNCED.
            resolved = true
            val readyBody = postSync()
            assertTrue(readyBody.contains("\"state\":\"ready\""))
            val recovered = recordPeerSyncSuccess(diverged, nowMillis = 3_000L)
            assertEquals(PeerSpaceSyncState.SYNCED, recovered.state)
            assertNull(recovered.attentionReason)
            assertTrue(recovered.shouldAttemptAutoReceive(3_001L))
        }
    }

    private fun assertNotNull(value: Any?) {
        assertTrue("Expected non-null value", value != null)
    }
}
