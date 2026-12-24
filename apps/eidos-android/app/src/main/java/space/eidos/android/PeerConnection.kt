package space.eidos.android

import android.content.Context
import android.util.Base64
import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket
import java.net.URI
import java.security.MessageDigest
import java.security.SecureRandom
import java.security.cert.X509Certificate
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import javax.net.ssl.*
import org.json.JSONObject
import kotlinx.coroutines.*

internal class PeerEndpointUnreachableException(cause: Throwable) :
    java.io.IOException(cause.message, cause)

internal fun isRetryablePeerEndpointError(error: Throwable): Boolean =
    error !is CancellationException && error is java.io.IOException

internal suspend fun <T> withCachedPeerEndpointRetry(
    usedCache: Boolean,
    initial: PeerConnection,
    invalidate: () -> Unit,
    reconnect: suspend () -> PeerConnection,
    block: suspend (PeerConnection) -> T,
): Pair<PeerConnection, T> {
    try {
        return initial to block(initial)
    } catch (error: Exception) {
        if (!usedCache || !isRetryablePeerEndpointError(error)) throw error
        invalidate()
        val refreshed = reconnect()
        return refreshed to block(refreshed)
    }
}

internal data class PeerInvitation(
    val url: String,
    val fingerprint: String,
    val ticket: String,
    val space: String,
    val name: String,
    val urls: List<String> = listOf(url),
    val openSpace: Boolean = false,
) {
    fun target(available: List<PeerSpace>): PeerSpace? =
        if (!openSpace) null
        else checkNotNull(available.singleOrNull { it.fingerprint == fingerprint && it.id == space }) {
            tr("电脑尚未开放此 Space。请在电脑打开此 Space 并开启设备同步后，再扫一次「在手机上打开」二维码。")
        }

    companion object {
        fun parse(code: String): PeerInvitation {
            require(code.length <= 8192) { tr("配对码过长") }
            require(code.trim().startsWith("eidos-peer:")) { tr("请输入电脑显示的设备配对码") }
            val value =
                JSONObject(
                    String(
                        Base64.decode(
                            code.trim().removePrefix("eidos-peer:"),
                            Base64.URL_SAFE or Base64.NO_WRAP,
                        ),
                        Charsets.UTF_8,
                    )
                )
            require(value.getInt("version") == 1) { tr("不支持此配对版本") }
            fun endpoint(text: String): String {
                val uri = URI(text)
                require(
                    uri.scheme == "https" &&
                        uri.host != null &&
                        uri.port in 1..65535 &&
                        uri.rawUserInfo == null &&
                        uri.rawQuery == null &&
                        uri.rawFragment == null &&
                        uri.path.isNullOrEmpty()
                ) {
                    tr("无效的设备地址")
                }
                return uri.toString()
            }
            val url = endpoint(value.getString("url"))
            val alternatives = value.optJSONArray("urls")
            require(!value.has("urls") || alternatives != null) { tr("无效的设备地址") }
            require((alternatives?.length() ?: 0) <= 8) { tr("无效的设备地址") }
            val urls = (listOf(url) + (0 until (alternatives?.length() ?: 0)).map {
                endpoint(alternatives!!.getString(it))
            }).distinct()
            val fingerprint = value.getString("fingerprint")
            require(fingerprint.matches(Regex("[a-f0-9]{64}"))) { tr("无效的设备指纹") }
            require(value.getString("ticket").matches(Regex("[A-Za-z0-9_-]{43}"))) { tr("无效的配对凭据") }
            return PeerInvitation(
                url,
                fingerprint,
                value.getString("ticket"),
                value.getString("space"),
                value.getString("name"),
                urls,
                value.opt("openSpace") == true,
            )
        }
    }
}

data class PeerDevice(val fingerprint: String, val name: String)

internal fun formatPeerMiB(bytes: Long): String =
    if (bytes < 1024 * 1024) "${(bytes + 512) / 1024} KiB" else "${bytes / (1024 * 1024)} MiB"

/** Reason the desktop seed endpoint refused a baseline; null means unknown/other. */
internal fun peerSeedRejectedMessage(reason: String?): String = when (reason) {
    "already_seeded" -> tr("电脑上已为此设备建立同步基线。请在手机点「同步」继续；若仍失败，请在电脑先完成一次同步再重试。")
    "not_reviewed" -> tr("电脑上的基线尚未审阅导出。请在电脑打开此 Space 完成审阅/导出（或先同步一次）后，再从手机重试。本机文件已保留。")
    "base_not_exported" -> tr("电脑上此 Space 已有新版本未导出基线。请在电脑完成一次同步或导出后，再从手机重试。本机文件已保留。")
    else -> tr("电脑未接受手机的同步基线（可能已为此设备建立过基线，或基线尚未在电脑审阅导出）。本机文件已保留；请先在手机完成一次同步，或在电脑完成一次同步后再重试，不要反复发送大包。")
}

internal sealed interface PeerSeedDecision {
    data object Proceed : PeerSeedDecision
    data class Refused(val reason: String?) : PeerSeedDecision
}

/**
 * Lite <= 0.45.0 answers a bare {seeded:false} both when the device incoming ref
 * already exists and when the base is refused. Only an explicit reason (newer
 * desktops) or a verified existing incoming ref proves a baseline exists. The
 * incoming ref is probed lazily, only for that bare false: explicit successes
 * and refusals never query it, and an unknown/missing `seeded` never passes.
 */
internal fun peerSeedDecision(
    seeded: Boolean?,
    alreadySeededFlag: Boolean,
    seedReason: String?,
    readRemoteIncomingHead: () -> String?,
): PeerSeedDecision {
    if (seeded == true) return PeerSeedDecision.Proceed
    val reason = seedReason?.takeIf { it.isNotBlank() }
    // Missing `seeded` is unknown, never a pass. An `already_seeded` reason here
    // must not surface its "baseline established, just retry" message, so it
    // collapses to the generic refusal (null); other explicit reasons keep theirs.
    if (seeded == null) return PeerSeedDecision.Refused(if (reason == "already_seeded") null else reason)
    if (alreadySeededFlag || reason == "already_seeded") return PeerSeedDecision.Proceed
    if (reason != null) return PeerSeedDecision.Refused(reason)
    val remoteIncomingHead = readRemoteIncomingHead()
    return if (remoteIncomingHead != null) PeerSeedDecision.Proceed else PeerSeedDecision.Refused(null)
}

/**
 * Extract the optional seed reason from a JSON response without treating a JSON
 * null literal as the string `"null"`.
 */
internal fun extractPeerSeedReason(isNull: Boolean, rawValue: String?): String? =
    if (isNull) null else rawValue?.takeIf { it.isNotBlank() }

/**
 * Parse the small raw refs/heads/main object; only a 200 response carrying a
 * single 64-char lowercase hex commit id (optionally terminated by one LF or CRLF)
 * proves a baseline. Anything longer is rejected, never truncated into a match.
 */
internal fun parsePeerIncomingMainRef(status: Int, body: String): String? {
    if (status == 404) return null
    if (status == 401) error("Device is not authorized")
    check(status == 200) { "设备连接失败 ($status)" }
    if (body.length > 66) return null
    val value =
        when {
            body.endsWith("\r\n") -> body.dropLast(2)
            body.endsWith("\n") -> body.dropLast(1)
            else -> body
        }
    return value.takeIf { it.matches(Regex("[a-f0-9]{64}")) }
}

internal fun isPeerUnauthorizedError(error: Throwable): Boolean {
    val message = error.message ?: return false
    return message.contains("Device is not authorized", ignoreCase = true) ||
        message.contains("not authorized", ignoreCase = true) ||
        message.contains("(401)") ||
        message.contains("尚未授权")
}

internal fun isPeerSpaceClosedError(error: Throwable): Boolean {
    val message = error.message ?: return false
    return message.contains("Space is closed", ignoreCase = true) ||
        message.contains("已关闭此 Space") ||
        message.contains("尚未开放此 Space")
}

internal fun peerPublishTooLargeMessage(sentBytes: Long): String =
    if (sentBytes > 0L)
        tr("发送包约 {0}，超过电脑单次接收上限（256 MiB）。本机文件已保留，请减小本次同步内容后重试；分片续传将在后续版本提供。", formatPeerMiB(sentBytes))
    else
        tr("发送包超过电脑单次接收上限（256 MiB）。本机文件已保留，请减小本次同步内容后重试；分片续传将在后续版本提供。")

internal fun peerConflictReviewMessage(computerName: String, spaceName: String?): String {
    val computer = computerName.trim().ifEmpty { tr("电脑") }
    val space = spaceName?.trim()?.takeIf { it.isNotEmpty() }
    return if (space != null) {
        tr("双方版本已保留（本机文件已保留）。请到电脑「{0}」中「{1}」的「同步」处理冲突，完成后回到手机点击「同步」。", computer, space)
    } else {
        tr("双方版本已保留（本机文件已保留）。请到电脑「{0}」的「同步」处理冲突，完成后回到手机点击「同步」。", computer)
    }
}

internal fun peerNeedsMergeMessage(computerName: String, spaceName: String?): String {
    val computer = computerName.trim().ifEmpty { tr("电脑") }
    val space = spaceName?.trim()?.takeIf { it.isNotEmpty() }
    return if (space != null) {
        tr("电脑「{0}」上的「{1}」有新变化，本机文件已保留。请重新同步；如仍有冲突，请到电脑处理冲突。", computer, space)
    } else {
        tr("电脑「{0}」版本有新变化，本机文件已保留。请重新同步；如仍有冲突，请到电脑处理冲突。", computer)
    }
}

internal fun shouldPublishPeerChanges(allowPublish: Boolean, checkNeedsPublish: Boolean): Boolean =
    allowPublish && checkNeedsPublish

/** Turn a raw peer failure into a message with cause + next step. Keeps unknown errors unchanged. */
internal fun classifyPeerError(error: Throwable, sentBytes: Long = 0): Throwable {
    val message = error.message ?: return error
    fun ise(text: String) = IllegalStateException(text, error)
    return when {
        message.contains("413") || message.contains("Request too large", ignoreCase = true) ||
            message.contains("exceeds 256", ignoreCase = true) || message.contains("too large", ignoreCase = true) ->
            ise(peerPublishTooLargeMessage(sentBytes))
        message.contains("Pairing code expired", ignoreCase = true) ->
            ise(tr("配对码已过期。请在电脑上生成新的配对码后，再用手机扫描重试。"))
        message.contains("Space is closed", ignoreCase = true) ->
            ise(tr("电脑已关闭此 Space。请在电脑重新打开此 Space 并开启设备同步，再从手机重试。本机文件已保留。"))
        message.contains("Device is not authorized", ignoreCase = true) ||
            message.contains("not authorized", ignoreCase = true) ||
            message.contains("(401)") ->
            ise(tr("电脑尚未授权此手机同步此 Space。请在电脑确认设备仍在已配对列表且此 Space 已开放同步；必要时用电脑上的新配对码重新配对。"))
        else -> error
    }
}

data class PeerSpace(val id: String, val name: String, val url: String, val fingerprint: String)

internal data class VerifiedPeer(val connection: PeerConnection, val spaces: List<PeerSpace>)

internal sealed interface PeerCandidateOutcome {
    data class Matched(val verified: VerifiedPeer) : PeerCandidateOutcome
    data object SpaceNotOffered : PeerCandidateOutcome
    data class Unauthorized(val error: Throwable) : PeerCandidateOutcome
    data object Unreachable : PeerCandidateOutcome
}

internal suspend fun resolvePeerCandidates(
    probes: List<suspend () -> PeerCandidateOutcome>,
): VerifiedPeer {
    val unauthorized = java.util.concurrent.atomic.AtomicReference<Throwable?>(null)
    val spaceNotOffered = java.util.concurrent.atomic.AtomicBoolean(false)
    val matched =
        firstPeerResult(
            probes.map { probe ->
                suspend {
                    when (val outcome = probe()) {
                        is PeerCandidateOutcome.Matched -> outcome.verified
                        is PeerCandidateOutcome.Unauthorized -> {
                            unauthorized.compareAndSet(null, outcome.error)
                            null
                        }
                        PeerCandidateOutcome.SpaceNotOffered -> {
                            spaceNotOffered.set(true)
                            null
                        }
                        PeerCandidateOutcome.Unreachable -> null
                    }
                }
            }
        )
    if (matched != null) return matched
    unauthorized.get()?.let { throw classifyPeerError(it) }
    if (spaceNotOffered.get()) {
        throw classifyPeerError(IllegalStateException("Space is closed"))
    }
    error(tr("未找到已配对电脑。请确认在同一局域网，且电脑已开启此 Space 的设备同步"))
}

internal object PeerEndpointCache {
    private data class Entry(
        val url: String,
        val fingerprint: String,
        val token: String,
        val name: String,
        val spaces: List<PeerSpace>,
        val verifiedAt: Long,
    )

    private const val TTL_MS = 15_000L
    private val entries = ConcurrentHashMap<String, Entry>()

    fun record(fingerprint: String, verified: VerifiedPeer) {
        entries[fingerprint] = Entry(
            verified.connection.url,
            verified.connection.fingerprint,
            verified.connection.token,
            verified.connection.name,
            verified.spaces,
            android.os.SystemClock.elapsedRealtime(),
        )
    }

    fun invalidate(fingerprint: String) {
        entries.remove(fingerprint)
    }

    fun hasFresh(fingerprint: String): Boolean {
        val entry = entries[fingerprint] ?: return false
        return android.os.SystemClock.elapsedRealtime() - entry.verifiedAt < TTL_MS
    }

    fun cached(fingerprint: String, remoteSpace: String?): VerifiedPeer? {
        val entry = entries[fingerprint] ?: return null
        if (android.os.SystemClock.elapsedRealtime() - entry.verifiedAt >= TTL_MS) return null
        if (remoteSpace == null) {
            return VerifiedPeer(
                PeerConnection.pooled(entry.url, entry.fingerprint, entry.token, entry.name),
                entry.spaces,
            )
        }
        val match = entry.spaces.firstOrNull { it.id == remoteSpace } ?: return null
        return VerifiedPeer(
            PeerConnection.pooled(match.url, entry.fingerprint, entry.token, entry.name),
            entry.spaces,
        )
    }
}

internal class PeerConnection(
    val url: String,
    val fingerprint: String,
    val token: String,
    val name: String,
) {
    private val requests = ConcurrentHashMap.newKeySet<HttpsURLConnection>()

    internal fun registerRequest(connection: HttpsURLConnection) {
        requests.add(connection)
    }

    internal fun unregisterRequest(connection: HttpsURLConnection) {
        requests.remove(connection)
    }

    internal suspend fun <T> cancellable(action: suspend () -> T): T = coroutineScope {
        // The action can leave its finally block before the watcher runs.
        // Only cancellation of the enclosing operation should abort its requests.
        val operation = coroutineContext.job
        val watcher = launch(Dispatchers.Default, start = CoroutineStart.UNDISPATCHED) {
            try {
                awaitCancellation()
            } finally {
                if (operation.isCancelled) {
                    requests.forEach { it.disconnect() }
                }
            }
        }
        try {
            action()
        } finally {
            withContext(NonCancellable) { watcher.cancelAndJoin() }
        }
    }
    private val uri = URI(url)
    private val address: InetAddress =
        run {
            require(isPeerLanHost(uri.host)) {
                tr("配对地址 {0} 无法用于局域网连接。请在电脑上重新生成配对码。", uri.host)
            }
            InetAddress.getByName(uri.host)
        }

    // Android's HTTP pool keys HTTPS connections by factory/verifier identity.
    // Sharing TLS objects per device fingerprint reuses TCP/TLS sessions without
    // sharing per-operation request cancellation state across concurrent callers.
    private val pinnedTls = pinnedTls(fingerprint)
    internal val socketFactory: SSLSocketFactory = pinnedTls.socketFactory
    internal val hostnameVerifier: HostnameVerifier = pinnedTls.hostnameVerifier

    /** Verify pinned TLS without submitting a ticket or consuming a pairing invitation. */
    private fun probe() {
        val connection = URI(url + "/").toURL().openConnection() as HttpsURLConnection
        connection.sslSocketFactory = socketFactory
        connection.hostnameVerifier = hostnameVerifier
        connection.instanceFollowRedirects = false
        connection.connectTimeout = 2000
        connection.readTimeout = 2000
        connection.requestMethod = "HEAD"
        requests.add(connection)
        try {
            // The unauthenticated gateway responds 401. Any HTTP response here
            // has already passed certificate validation; redirects are not followed.
            connection.responseCode
        } finally {
            requests.remove(connection)
            connection.disconnect()
        }
    }

    fun call(
        route: String,
        body: JSONObject = JSONObject(),
        timeoutMillis: Int = 120_000,
    ): JSONObject {
        val started = android.os.SystemClock.elapsedRealtime()
        val connection = URI(url + route).toURL().openConnection() as HttpsURLConnection
        connection.sslSocketFactory = socketFactory
        // The QR-pinned certificate is the identity, rather than a mutable LAN hostname.
        connection.hostnameVerifier = hostnameVerifier
        connection.instanceFollowRedirects = false
        connection.connectTimeout = minOf(10_000, timeoutMillis)
        connection.readTimeout = timeoutMillis
        connection.requestMethod = "POST"
        connection.doOutput = true
        connection.setRequestProperty("Authorization", "Bearer $token")
        connection.setRequestProperty("Content-Type", "application/json")
        requests.add(connection)
        try {
            connection.outputStream.use { it.write(body.toString().toByteArray()) }
            if (BuildConfig.DEBUG)
                android.util.Log.d(
                    "PeerTiming",
                    "$route request ${android.os.SystemClock.elapsedRealtime() - started}ms",
                )
            val status = connection.responseCode
            val stream = if (status in 200..299) connection.inputStream else connection.errorStream
            val result = stream?.bufferedReader()?.use { JSONObject(it.readText()) } ?: JSONObject()
            if (BuildConfig.DEBUG)
                android.util.Log.d(
                    "PeerTiming",
                    "$route read ${android.os.SystemClock.elapsedRealtime() - started}ms",
                )
            check(status in 200..299) {
                val serverError = result.optString("error", "")
                when {
                    status == 413 -> "413 " + serverError.ifBlank { tr("Request too large") }
                    status == 401 -> serverError.ifBlank { "Device is not authorized" }
                    else -> serverError.ifBlank { tr("设备连接失败 ({0})", status) }
                }
            }
            return result
        } finally {
            requests.remove(connection)
            connection.disconnect()
            if (BuildConfig.DEBUG)
                android.util.Log.d(
                    "PeerTiming",
                    "$route closed ${android.os.SystemClock.elapsedRealtime() - started}ms",
                )
        }
    }

    /**
     * Read-only probe of this device's incoming baseline on the computer.
     * Uses the Graft raw object endpoint so it also works on Lite <= 0.45.0
     * without uploading objects or overwriting refs.
     */
    fun readIncomingMainRef(timeoutMillis: Int = 10_000): String? {
        val connection =
            URI(url + "/peer/incoming/raw/refs/heads/main").toURL().openConnection() as HttpsURLConnection
        connection.sslSocketFactory = socketFactory
        connection.hostnameVerifier = hostnameVerifier
        connection.instanceFollowRedirects = false
        connection.connectTimeout = minOf(10_000, timeoutMillis)
        connection.readTimeout = timeoutMillis
        connection.requestMethod = "GET"
        connection.setRequestProperty("Authorization", "Bearer $token")
        connection.setRequestProperty("Graft-Protocol", "1")
        requests.add(connection)
        try {
            val status = connection.responseCode
            if (status != 200) return parsePeerIncomingMainRef(status, "")
            // Fixed 67-byte buffer (64 hex + CRLF): fill it in chunks and, once
            // full, reject without draining the rest of an oversize response
            // (disconnect in finally abandons it). EOF below 67 bytes is parsed.
            val buffer = ByteArray(67)
            var offset = 0
            val stream = connection.inputStream
            while (offset < buffer.size) {
                val read = stream.read(buffer, offset, buffer.size - offset)
                if (read < 0) break
                offset += read
            }
            if (offset == buffer.size) return null
            return parsePeerIncomingMainRef(status, String(buffer, 0, offset, Charsets.US_ASCII))
        } finally {
            requests.remove(connection)
            connection.disconnect()
        }
    }

    fun tunnel(onTransfer: (Long, Long) -> Unit = { _, _ -> }) = Tunnel(onTransfer)

    inner class Tunnel(private val onTransfer: (Long, Long) -> Unit) : AutoCloseable {
        private val received = java.util.concurrent.atomic.AtomicLong()
        private val sent = java.util.concurrent.atomic.AtomicLong()
        private val reportedAt = java.util.concurrent.atomic.AtomicLong()
        private val remoteConnectFailed = java.util.concurrent.atomic.AtomicBoolean(false)

        val hadRemoteConnectFailure: Boolean
            get() = remoteConnectFailed.get()

        /** Bytes relayed desktop->client in this tunnel; used for retry transfer accounting. */
        val receivedBytes: Long
            get() = received.get()

        /** Bytes relayed client->desktop in this tunnel; used to size the 413 message. */
        val sentBytes: Long
            get() = sent.get()

        private fun transfer(
            input: java.io.InputStream,
            output: java.io.OutputStream,
            count: java.util.concurrent.atomic.AtomicLong,
        ) {
            val buffer = ByteArray(64 * 1024)
            while (true) {
                val size = input.read(buffer)
                if (size < 0) break
                output.write(buffer, 0, size)
                count.addAndGet(size.toLong())
                val now = System.nanoTime() / 1_000_000L
                val previous = reportedAt.get()
                if (now - previous >= 250 && reportedAt.compareAndSet(previous, now))
                    onTransfer(received.get(), sent.get())
            }
            onTransfer(received.get(), sent.get())
        }

        private val listener = ServerSocket(0, 8, InetAddress.getByName("127.0.0.1"))
        private val executor = Executors.newCachedThreadPool()
        private val sockets = ConcurrentHashMap.newKeySet<Socket>()
        private val slots = java.util.concurrent.Semaphore(8)
        val remoteUrl = "graft+http://127.0.0.1:${listener.localPort}/peer/space"

        init {
            executor.execute {
                while (!listener.isClosed) {
                    val local =
                        try {
                            listener.accept()
                        } catch (_: Exception) {
                            break
                        }
                    // Keep concurrency bounded, but apply backpressure instead
                    // of failing a valid request while an earlier socket closes.
                    // Only this accept loop waits; no unbounded task queue forms.
                    sockets.add(local)
                    try {
                        slots.acquire()
                    } catch (_: InterruptedException) {
                        local.close()
                        sockets.remove(local)
                        break
                    }
                    if (listener.isClosed) {
                        local.close()
                        sockets.remove(local)
                        slots.release()
                        break
                    }
                    try {
                        executor.execute {
                            var remote: SSLSocket? = null
                            try {
                                // Relay headers and small range responses immediately;
                                // neither leg should wait for Nagle/delayed ACKs.
                                local.tcpNoDelay = true
                                val started = System.nanoTime() / 1_000_000L
                                var upstreamConnected = false
                                try {
                                    remote = socketFactory.createSocket() as SSLSocket
                                    remote.tcpNoDelay = true
                                    sockets.add(remote)
                                    remote.connect(java.net.InetSocketAddress(address, uri.port), 10_000)
                                    if (BuildConfig.DEBUG)
                                        runCatching {
                                            android.util.Log.d(
                                                "PeerTiming",
                                                "tunnel connected ${System.nanoTime() / 1_000_000L - started}ms",
                                            )
                                        }
                                    remote.soTimeout = 120_000
                                    local.soTimeout = 120_000
                                    remote.startHandshake()
                                    upstreamConnected = true
                                } catch (error: java.io.IOException) {
                                    if (!listener.isClosed && !upstreamConnected) {
                                        remoteConnectFailed.set(true)
                                    }
                                    throw error
                                }
                                if (BuildConfig.DEBUG)
                                    runCatching {
                                        android.util.Log.d(
                                            "PeerTiming",
                                            "tunnel TLS ${System.nanoTime() / 1_000_000L - started}ms",
                                        )
                                    }
                                val upstream = remote
                                executor.execute {
                                    try {
                                        transfer(local.getInputStream(), upstream.outputStream, sent)
                                    } catch (_: Exception) {} finally {
                                        // A closed local HTTP connection has no further
                                        // response consumer. Close both directions so the
                                        // downstream read exits and releases its relay slot.
                                        runCatching { upstream.close() }
                                        runCatching { local.close() }
                                    }
                                }
                                transfer(remote.inputStream, local.getOutputStream(), received)
                            } catch (error: Exception) {
                                if (BuildConfig.DEBUG && !local.isClosed && remote?.isClosed != true)
                                    runCatching {
                                        android.util.Log.d(
                                            "PeerTiming",
                                            "tunnel ${error.javaClass.simpleName}: ${error.message}",
                                        )
                                    }
                                // Graft receives an interrupted transport and retains retryable
                                // objects.
                            } finally {
                                local.close()
                                sockets.remove(local)
                                remote?.let {
                                    it.close()
                                    sockets.remove(it)
                                }
                                slots.release()
                            }
                        }
                    } catch (_: java.util.concurrent.RejectedExecutionException) {
                        local.close()
                        sockets.remove(local)
                        slots.release()
                        break
                    }
                }
            }
        }

        override fun close() {
            listener.close()
            sockets.forEach { runCatching { it.close() } }
            executor.shutdownNow()
        }
    }

    fun save(context: Context, spaceId: String) {
        SyncProfileStore(context, "peer-$spaceId")
            .save(
                SyncProfile(
                    url,
                    JSONObject()
                        .put("fingerprint", fingerprint)
                        .put("token", token)
                        .put("name", name)
                        .toString(),
                )
            )
    }

    fun saveDevice(context: Context) {
        save(context, "device-$fingerprint")
        val preferences = context.getSharedPreferences("peer-devices", Context.MODE_PRIVATE)
        check(preferences.edit().putString(fingerprint, name).commit()) { tr("无法保存设备") }
    }

    fun spaces(timeoutMillis: Int = 120_000): List<PeerSpace> {
        val entries = call("/spaces", timeoutMillis = timeoutMillis).getJSONArray("spaces")
        return (0 until entries.length()).map { index ->
            val value = entries.getJSONObject(index)
            val endpoint = URI(value.getString("url"))
            require(
                endpoint.scheme == "https" &&
                    endpoint.host != null &&
                    endpoint.port in 1..65535 &&
                    endpoint.rawUserInfo == null &&
                    endpoint.rawQuery == null &&
                    endpoint.rawFragment == null &&
                    endpoint.path.isNullOrEmpty()
            ) {
                tr("无效的 Space 地址")
            }
            PeerSpace(
                value.getString("id"),
                value.getString("name"),
                endpoint.toString(),
                fingerprint,
            )
        }
    }

    companion object {
        internal data class PinnedTls(
            val socketFactory: SSLSocketFactory,
            val hostnameVerifier: HostnameVerifier,
        )

        private val tlsPool = ConcurrentHashMap<String, PinnedTls>()

        private fun createPinnedTls(fingerprint: String): PinnedTls {
            val tls =
                SSLContext.getInstance("TLS").apply {
                    init(
                        null,
                        arrayOf<TrustManager>(
                            object : X509TrustManager {
                                override fun getAcceptedIssuers() = emptyArray<X509Certificate>()

                                override fun checkClientTrusted(
                                    chain: Array<X509Certificate>,
                                    authType: String,
                                ) {
                                    throw java.security.cert.CertificateException(
                                        "Client certificates are unsupported"
                                    )
                                }

                                override fun checkServerTrusted(
                                    chain: Array<X509Certificate>,
                                    authType: String,
                                ) {
                                    val certificate =
                                        chain.firstOrNull()
                                            ?: throw java.security.cert.CertificateException(
                                                "Missing device certificate"
                                            )
                                    certificate.checkValidity()
                                    val actual =
                                        MessageDigest.getInstance("SHA-256")
                                            .digest(certificate.encoded)
                                            .joinToString("") { "%02x".format(it) }
                                    if (actual != fingerprint)
                                        throw java.security.cert.CertificateException(
                                            tr("设备身份已改变，请重新配对")
                                        )
                                }
                            }
                        ),
                        SecureRandom(),
                    )
                }
            val hostnameVerifier = HostnameVerifier { _, session ->
                val certificate = session.peerCertificates.first() as X509Certificate
                MessageDigest.getInstance("SHA-256").digest(certificate.encoded).joinToString("") {
                    "%02x".format(it)
                } == fingerprint
            }
            return PinnedTls(tls.socketFactory, hostnameVerifier)
        }

        internal fun pinnedTls(fingerprint: String): PinnedTls =
            tlsPool.computeIfAbsent(fingerprint) { createPinnedTls(fingerprint) }

        fun pooled(url: String, fingerprint: String, token: String, name: String): PeerConnection =
            PeerConnection(url, fingerprint, token, name)

        suspend fun forInvitation(context: Context, invitation: PeerInvitation): PeerConnection {
            suspend fun verify(url: String): PeerConnection? = withContext(Dispatchers.IO) {
                try {
                    val connection = PeerConnection(url, invitation.fingerprint, invitation.ticket, invitation.name)
                    connection.cancellable { connection.probe() }
                    connection
                } catch (error: CancellationException) {
                    throw error
                } catch (_: Exception) {
                    null
                }
            }
            val candidates = invitation.urls.filter { isPeerLanHost(URI(it).host) }
            val direct = firstPeerResult(candidates.map { url -> suspend { verify(url) } })
            if (direct != null) return direct
            // Legacy codes may contain a VPN address, or a LAN address may have changed.
            return PeerDiscovery.find(context, invitation.fingerprint, invitation.space, ::verify)
                ?: error(if (candidates.isEmpty())
                    tr("配对地址 {0} 无法用于局域网连接。请在电脑上重新生成配对码。", URI(invitation.url).host)
                else tr("无法连接电脑。请确认两台设备在同一局域网、电脑已开启设备同步，并允许 Eidos Lite 通过防火墙。"))
        }

        suspend fun reconnect(
            context: Context,
            saved: PeerConnection,
            remoteSpace: String? = null,
            useCache: Boolean = true,
        ): PeerConnection = reconnectWithSpaces(context, saved, remoteSpace, useCache).connection

        suspend fun reconnectWithSpaces(
            context: Context,
            saved: PeerConnection,
            remoteSpace: String? = null,
            useCache: Boolean = true,
        ): VerifiedPeer {
            if (useCache) {
                PeerEndpointCache.cached(saved.fingerprint, remoteSpace)?.let { return it }
            }
            suspend fun probeCandidate(url: String): PeerCandidateOutcome =
                kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) {
                    try {
                        val candidate =
                            pooled(url, saved.fingerprint, saved.token, saved.name)
                        val spaces = candidate.cancellable { candidate.spaces(timeoutMillis = 2000) }
                        val connected = VerifiedPeer(candidate, spaces)
                        PeerEndpointCache.record(saved.fingerprint, connected)
                        if (remoteSpace == null) {
                            PeerCandidateOutcome.Matched(connected)
                        } else {
                            val match = spaces.firstOrNull { it.id == remoteSpace }
                            if (match != null) {
                                val connection =
                                    if (match.url == candidate.url) candidate
                                    else pooled(match.url, saved.fingerprint, saved.token, saved.name)
                                PeerCandidateOutcome.Matched(VerifiedPeer(connection, spaces))
                            } else {
                                PeerCandidateOutcome.SpaceNotOffered
                            }
                        }
                    } catch (error: kotlinx.coroutines.CancellationException) {
                        throw error
                    } catch (error: Exception) {
                        if (isPeerUnauthorizedError(error)) {
                            PeerCandidateOutcome.Unauthorized(error)
                        } else {
                            PeerCandidateOutcome.Unreachable
                        }
                    }
                }
            val device = load(context, "device-${saved.fingerprint}")
            val addresses =
                listOfNotNull(
                        saved.url,
                        device?.takeIf { it.fingerprint == saved.fingerprint }?.url,
                    )
                    .distinct()
            val discoveryProbe: suspend () -> PeerCandidateOutcome = {
                val discoveryUnauthorized = java.util.concurrent.atomic.AtomicReference<Throwable?>(null)
                val discoverySpaceNotOffered = java.util.concurrent.atomic.AtomicBoolean(false)
                val found =
                    PeerDiscovery.find(context, saved.fingerprint, remoteSpace) { url ->
                        when (val outcome = probeCandidate(url)) {
                            is PeerCandidateOutcome.Matched -> outcome.verified
                            is PeerCandidateOutcome.Unauthorized -> {
                                discoveryUnauthorized.compareAndSet(null, outcome.error)
                                null
                            }
                            PeerCandidateOutcome.SpaceNotOffered -> {
                                discoverySpaceNotOffered.set(true)
                                null
                            }
                            PeerCandidateOutcome.Unreachable -> null
                        }
                    }
                when {
                    found != null -> PeerCandidateOutcome.Matched(found)
                    discoveryUnauthorized.get() != null ->
                        PeerCandidateOutcome.Unauthorized(checkNotNull(discoveryUnauthorized.get()))
                    discoverySpaceNotOffered.get() -> PeerCandidateOutcome.SpaceNotOffered
                    else -> PeerCandidateOutcome.Unreachable
                }
            }
            return resolvePeerCandidates(
                addresses.map { url -> suspend { probeCandidate(url) } } + discoveryProbe
            )
        }

        fun devices(context: Context): List<PeerDevice> =
            context.getSharedPreferences("peer-devices", Context.MODE_PRIVATE).all.map { (id, name)
                ->
                PeerDevice(id, name as String)
            }

        fun forgetDevice(context: Context, fingerprint: String) {
            PeerEndpointCache.invalidate(fingerprint)
            tlsPool.remove(fingerprint)
            SyncProfileStore(context, "peer-device-$fingerprint").clear()
            val catalog = SpaceCatalog(context)
            val registeredIds = catalog.spaces().map { it.id }.toSet()
            catalog.spaces().forEach { space ->
                val store = SyncProfileStore(context, "peer-${space.id}")
                val profile = store.load()
                if (
                    profile != null &&
                        JSONObject(profile.token).optString("fingerprint") == fingerprint
                )
                    store.clear()
            }
            val statusStore = PeerSpaceSyncStatusStore(context)
            catalog.discardPendingPeerDownloads(fingerprint).forEach { pendingId ->
                SyncProfileStore(context, "peer-$pendingId").clear()
                statusStore.remove(pendingId)
                if (pendingId != "personal" && pendingId !in registeredIds) {
                    runCatching { java.io.File(context.filesDir, "spaces/$pendingId").deleteRecursively() }
                    runCatching { java.io.File(context.filesDir, "staging/$pendingId").deleteRecursively() }
                }
            }
            context
                .getSharedPreferences("peer-devices", Context.MODE_PRIVATE)
                .edit()
                .remove(fingerprint)
                .commit()
        }

        fun load(context: Context, spaceId: String): PeerConnection? {
            val stored = SyncProfileStore(context, "peer-$spaceId").load() ?: return null
            val value = JSONObject(stored.token)
            val device =
                SyncProfileStore(context, "peer-device-${value.getString("fingerprint")}").load()
            return PeerConnection(
                stored.url,
                value.getString("fingerprint"),
                device?.let { JSONObject(it.token).getString("token") } ?: value.getString("token"),
                value.getString("name"),
            )
        }
    }
}
