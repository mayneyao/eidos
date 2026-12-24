package space.eidos.android

import androidx.test.platform.app.InstrumentationRegistry
import java.io.File
import java.net.HttpURLConnection
import java.net.URI
import java.util.UUID
import kotlinx.coroutines.delay
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Test

/**
 * Permanent opt-in real-device LAN E2E instrumented test (Pixel 6a / real Desktop).
 * Never clears app data or touches user Spaces: every run uses disposable local Spaces
 * and an ephemeral test device fingerprint, cleaning everything up in `finally`.
 */
class PeerLanRealDeviceTest {
    private val app get() = InstrumentationRegistry.getInstrumentation().targetContext

    @Test
    fun nativePeerStateJniOnDevice() {
        val proceed =
            checkNotNull(
                NativeGraft.callPeerState(
                    "seedDecision",
                    JSONObject().put("seeded", true),
                )
            )
        assertEquals("proceed", proceed.getString("action"))

        val refused =
            checkNotNull(
                NativeGraft.callPeerState(
                    "seedDecision",
                    JSONObject().put("seeded", false).put("reason", "not_reviewed"),
                )
            )
        assertEquals("refuse", refused.getString("action"))
        assertEquals("not_reviewed", refused.getString("reason"))

        val probe =
            checkNotNull(
                NativeGraft.callPeerState(
                    "seedDecision",
                    JSONObject().put("seeded", false),
                )
            )
        assertEquals("probe_incoming_ref", probe.getString("action"))

        val validHead = "a".repeat(64)
        val parsedOk =
            checkNotNull(
                NativeGraft.callPeerState(
                    "parseIncomingMainRef",
                    JSONObject().put("status", 200).put("body", "$validHead\n"),
                )
            )
        assertTrue(parsedOk.getBoolean("ok"))
        assertEquals(validHead, parsedOk.getString("ref"))

        val parsed404 =
            checkNotNull(
                NativeGraft.callPeerState(
                    "parseIncomingMainRef",
                    JSONObject().put("status", 404).put("body", ""),
                )
            )
        assertTrue(parsed404.getBoolean("ok"))
        assertTrue(parsed404.isNull("ref"))

        val parsed401 =
            checkNotNull(
                NativeGraft.callPeerState(
                    "parseIncomingMainRef",
                    JSONObject().put("status", 401).put("body", ""),
                )
            )
        assertFalse(parsed401.getBoolean("ok"))
        assertEquals("unauthorized", parsed401.getString("errorKind"))

        val backoff1 =
            checkNotNull(
                NativeGraft.callPeerState("backoffMillis", JSONObject().put("consecutiveFailures", 1))
            )
        val backoff5 =
            checkNotNull(
                NativeGraft.callPeerState("backoffMillis", JSONObject().put("consecutiveFailures", 5))
            )
        assertEquals(30_000L, backoff1.getLong("backoffMs"))
        assertEquals(600_000L, backoff5.getLong("backoffMs"))

        val downloadStage =
            checkNotNull(
                NativeGraft.callPeerState(
                    "resolveStage",
                    JSONObject().put("current", "获取清单").put("downloadPlanned", true),
                )
            )
        assertEquals("downloading", downloadStage.getString("stage"))
        assertEquals("下载数据", downloadStage.getString("label"))
        assertEquals("syncing", downloadStage.getString("activity"))

        val applyingStage =
            checkNotNull(
                NativeGraft.callPeerState(
                    "resolveStage",
                    JSONObject().put("current", "写入文件").put("downloadPlanned", true),
                )
            )
        assertEquals("applying", applyingStage.getString("stage"))

        val authClass =
            checkNotNull(
                NativeGraft.callPeerState(
                    "classifyError",
                    JSONObject().put("message", "Device is not authorized").put("status", 401),
                )
            )
        assertEquals("unauthorized", authClass.getString("kind"))

        val tooLargeClass =
            checkNotNull(
                NativeGraft.callPeerState(
                    "classifyError",
                    JSONObject().put("message", "413 Request too large").put("status", 413),
                )
            )
        assertEquals("payload_too_large", tooLargeClass.getString("kind"))

        val autoSkipped =
            checkNotNull(
                NativeGraft.callPeerState(
                    "transitionAutoOutcome",
                    JSONObject()
                        .put("outcome", "skipped")
                        .put("skipReason", "local_changes")
                        .put("nowMs", 1_000L),
                )
            )
        assertEquals("pending_upload", autoSkipped.getString("state"))
        assertTrue(autoSkipped.getBoolean("pendingUpload"))

        File(app.cacheDir, "real-lan-jni-result.json").writeText(
            JSONObject()
                .put("ok", true)
                .put("abi", android.os.Build.SUPPORTED_ABIS.firstOrNull().orEmpty())
                .put("model", android.os.Build.MODEL)
                .put("sdkInt", android.os.Build.VERSION.SDK_INT)
                .put("opsVerified", JSONArray(listOf("seedDecision", "parseIncomingMainRef", "backoffMillis", "resolveStage", "classifyError", "transitionAutoOutcome")))
                .toString()
        )
    }

    private fun control(
        controlUrl: String,
        controlToken: String,
        action: String,
        extra: JSONObject = JSONObject(),
    ): JSONObject {
        val conn = URI("$controlUrl/control").toURL().openConnection() as HttpURLConnection
        conn.requestMethod = "POST"
        conn.doOutput = true
        conn.connectTimeout = 10_000
        conn.readTimeout = 30_000
        conn.setRequestProperty("Content-Type", "application/json")
        conn.setRequestProperty("X-Control-Token", controlToken)
        try {
            val payload = JSONObject(extra.toString()).put("action", action)
            conn.outputStream.use { it.write(payload.toString().toByteArray(Charsets.UTF_8)) }
            val code = conn.responseCode
            val stream = if (code in 200..299) conn.inputStream else conn.errorStream
            val text = stream?.bufferedReader()?.use { it.readText() }.orEmpty()
            check(code in 200..299) { "Control $action failed ($code): $text" }
            return if (text.isBlank()) JSONObject() else JSONObject(text)
        } finally {
            conn.disconnect()
        }
    }

    private suspend fun approvePair(invitation: PeerInvitation, deviceName: String): PeerConnection {
        val pairing = PeerConnection(invitation.url, invitation.fingerprint, invitation.ticket, invitation.name)
        val approved =
            withTimeout(20_000) {
                var result = pairing.call("/pair", JSONObject().put("name", deviceName), timeoutMillis = 10_000)
                while (result.optString("state") != "approved") {
                    delay(100)
                    result = pairing.call("/pair", JSONObject().put("name", deviceName), timeoutMillis = 10_000)
                }
                result
            }
        return PeerConnection(invitation.url, invitation.fingerprint, approved.getString("token"), invitation.name)
    }

    private fun insertEidosRow(dbFile: File, title: String, clientKey: String) {
        val schema = NativeRuntime.call(dbFile.path, "schema")
        val snapshot = schema.getJSONObject("snapshot")
        val objects = schema.getJSONArray("objects")
        val table = (0 until objects.length()).map { objects.getJSONObject(it) }.first { it.optString("object") == "table" }
        val labelFieldId = table.getString("labelFieldId")
        NativeRuntime.call(
            dbFile.path,
            "mutateRows",
            JSONObject()
                .put("tableId", table.getString("id"))
                .put("expectedRevision", snapshot.get("revision"))
                .put(
                    "changes",
                    JSONArray().put(
                        JSONObject()
                            .put("kind", "create")
                            .put("clientKey", clientKey)
                            .put("values", JSONObject().put(labelFieldId, title))
                    ),
                ),
        )
        NativeRuntime.close()
    }

    private fun listEidosRows(dbFile: File): List<Pair<String, String>> {
        val schema = NativeRuntime.call(dbFile.path, "schema")
        val objects = schema.getJSONArray("objects")
        val table = (0 until objects.length()).map { objects.getJSONObject(it) }.first { it.optString("object") == "table" }
        val tableId = table.getString("id")
        val labelFieldId = table.getString("labelFieldId")
        val page =
            NativeRuntime.call(
                dbFile.path,
                "queryRows",
                JSONObject()
                    .put("tableId", tableId)
                    .put("query", JSONObject())
                    .put("limit", 100)
                    .put(
                        "projection",
                        JSONObject()
                            .put("fields", JSONArray().put(labelFieldId))
                            .put("resolveRelations", JSONArray()),
                    ),
            )
        val rows = page.getJSONArray("rows")
        val result =
            (0 until rows.length()).map { index ->
                val row = rows.getJSONObject(index)
                row.getString("id") to row.getJSONArray("values").optString(0, "")
            }
        NativeRuntime.close()
        return result
    }

    @Test
    fun realLanFourRoundAndScenarios() = runBlocking {
        val fixture = File(app.cacheDir, "real-lan-fixture.json")
        assumeTrue("Provide cache/real-lan-fixture.json for real-device LAN E2E", fixture.exists())
        val config = JSONObject(fixture.readText())
        val invitation = PeerInvitation.parse(config.getString("invitation"))
        val controlUrl = config.getString("controlUrl")
        val controlToken = config.getString("controlToken")
        val dbFileName = config.optString("dbFile", "notes.eidos")
        val expectedSpaceName = config.optString("spaceName", invitation.name)
        val testRefusedSeed = config.optBoolean("testRefusedSeed", false)
        val testReviewedAncestor = config.optBoolean("testReviewedAncestor", false)
        val testConflictLoop = config.optBoolean("testConflictLoop", false)
        val testAutoReceive = config.optBoolean("testAutoReceive", false)

        val catalog = SpaceCatalog(app)
        val previousActiveId = catalog.activeId()
        val createdSpaceIds = mutableListOf<String>()
        val createdFingerprints = mutableSetOf(invitation.fingerprint)
        val runId = UUID.randomUUID().toString().take(8)
        val report = JSONObject().put("runId", runId)

        fun createDisposableSpace(prefix: String): LocalSpace {
            val space = catalog.create("$prefix-$runId-${createdSpaceIds.size + 1}")
            createdSpaceIds.add(space.id)
            return space
        }

        try {
            // Pair primary test device over real Wi-Fi LAN pinned TLS.
            val connection = approvePair(invitation, "Pixel6a-$runId")
            connection.saveDevice(app)

            val mainSpace = createDisposableSpace("peer-real-main")
            val mainRepo = SpaceRepository(app, mainSpace.id)
            val mainRoot = File(app.filesDir, "spaces/${mainSpace.id}")
            connection.save(app, mainSpace.id)

            // Initial download (allowPublish = false per S4).
            mainRepo.syncPeer(connection, allowPublish = false, spaceName = expectedSpaceName) {}
            mainRepo.finalizePeerDownload()
            catalog.completePeerSpace(invitation.fingerprint, invitation.space, mainSpace)

            // Matrix #15 (4-round consecutive .eidos row additions + immediate no-op re-sync).
            val dbFile = File(mainRoot, dbFileName)
            assertTrue("Expected downloaded $dbFileName", dbFile.isFile)
            val roundsJson = JSONArray()
            for (round in 1..4) {
                control(controlUrl, controlToken, "roundStart", JSONObject().put("round", round))
                insertEidosRow(dbFile, "pixel6a-round-$round", "p6a-$runId-$round")
                val syncStart = System.nanoTime()
                mainRepo.syncPeer(connection, spaceName = expectedSpaceName) {}
                val syncMs = (System.nanoTime() - syncStart) / 1_000_000L

                val noopStart = System.nanoTime()
                mainRepo.syncPeer(connection, spaceName = expectedSpaceName) {}
                val noopMs = (System.nanoTime() - noopStart) / 1_000_000L

                val roundInfo = control(controlUrl, controlToken, "roundEnd", JSONObject().put("round", round))
                roundsJson.put(
                    JSONObject()
                        .put("round", round)
                        .put("syncMs", syncMs)
                        .put("noopMs", noopMs)
                        .put("desktopSnapshot", roundInfo)
                )
            }
            val phoneRowsAfter15 = listEidosRows(dbFile)
            val phoneTitlesAfter15 = phoneRowsAfter15.map { it.second }
            for (round in 1..4) {
                assertEquals(
                    "Expected exactly one pixel6a-round-$round row",
                    1,
                    phoneTitlesAfter15.count { it == "pixel6a-round-$round" },
                )
            }
            report.put(
                "matrix15",
                JSONObject()
                    .put("passed", true)
                    .put("rounds", roundsJson)
                    .put(
                        "phoneRows",
                        JSONArray(phoneRowsAfter15.map { JSONObject().put("id", it.first).put("title", it.second) }),
                    ),
            )

            // Matrix #4: bare {seeded:false} + missing incoming ref (404) refuses without blind publish.
            if (testRefusedSeed) {
                val prep = control(controlUrl, controlToken, "prepareRefusedSeed")
                val refusedInvitation = PeerInvitation.parse(prep.getString("invitation"))
                createdFingerprints.add(refusedInvitation.fingerprint)
                val refusedConn = approvePair(refusedInvitation, "Pixel6a-Refused-$runId")
                val refusedSpace = createDisposableSpace("peer-real-refused")
                val refusedRepo = SpaceRepository(app, refusedSpace.id)
                val refusedRoot = File(app.filesDir, "spaces/${refusedSpace.id}")
                refusedConn.save(app, refusedSpace.id)
                refusedRepo.syncPeer(refusedConn, allowPublish = false, spaceName = expectedSpaceName) {}
                refusedRepo.finalizePeerDownload()
                catalog.completePeerSpace(refusedInvitation.fingerprint, refusedInvitation.space, refusedSpace)

                control(controlUrl, controlToken, "armRefusedSeed")
                insertEidosRow(File(refusedRoot, dbFileName), "pixel6a-refused-row", "p6a-refused-$runId")
                var refusedError: String? = null
                try {
                    refusedRepo.syncPeer(refusedConn, spaceName = expectedSpaceName) {}
                } catch (error: Exception) {
                    refusedError = error.message
                }
                assertNotNull("Expected refused seed to throw", refusedError)
                assertTrue("Expected refusal message with preserved-files copy, got: $refusedError", refusedError!!.contains("本机文件已保留"))
                val verified = control(controlUrl, controlToken, "verifyRefusedSeed")
                assertEquals(0, verified.getInt("publishRequests"))
                report.put(
                    "matrix4",
                    JSONObject()
                        .put("passed", true)
                        .put("errorMessage", refusedError)
                        .put("desktopVerified", verified),
                )
            }

            // Matrix #13: reviewed ancestor A accepted when Desktop exported C (and unexported D on dev Desktop).
            if (testReviewedAncestor) {
                val prep = control(controlUrl, controlToken, "prepareReviewedAncestor")
                val ancInvitation = PeerInvitation.parse(prep.getString("invitation"))
                createdFingerprints.add(ancInvitation.fingerprint)
                val ancConn = approvePair(ancInvitation, "Pixel6a-Ancestor-$runId")
                val ancSpace = createDisposableSpace("peer-real-ancestor")
                val ancRepo = SpaceRepository(app, ancSpace.id)
                val ancRoot = File(app.filesDir, "spaces/${ancSpace.id}")
                ancConn.save(app, ancSpace.id)
                ancRepo.syncPeer(ancConn, allowPublish = false, spaceName = expectedSpaceName) {}
                ancRepo.finalizePeerDownload()
                catalog.completePeerSpace(ancInvitation.fingerprint, ancInvitation.space, ancSpace)

                val advanced = control(controlUrl, controlToken, "advanceDesktopForAncestor")
                val desktopExportedTitle = advanced.getString("desktopExportedTitle")
                insertEidosRow(File(ancRoot, dbFileName), "pixel6a-ancestor-row", "p6a-anc-$runId")
                ancRepo.syncPeer(ancConn, spaceName = expectedSpaceName) {}

                val mergedPhoneRows = listEidosRows(File(ancRoot, dbFileName))
                val mergedTitles = mergedPhoneRows.map { it.second }
                assertTrue("Expected phone ancestor row", "pixel6a-ancestor-row" in mergedTitles)
                assertTrue("Expected desktop exported row", desktopExportedTitle in mergedTitles)
                val verified = control(controlUrl, controlToken, "verifyReviewedAncestor")
                report.put(
                    "matrix13",
                    JSONObject()
                        .put("passed", true)
                        .put("phoneRows", JSONArray(mergedPhoneRows.map { JSONObject().put("id", it.first).put("title", it.second) }))
                        .put("desktopVerified", verified),
                )
            }

            // Matrix #9 (S5): conflict needs_review naming computer & Space -> desktop resolution -> re-sync.
            if (testConflictLoop) {
                val note = File(mainRoot, "note.md")
                note.writeText("pixel6a-conflict-edit\n")
                control(controlUrl, controlToken, "prepareConflict")
                var conflictError: String? = null
                try {
                    mainRepo.syncPeer(connection, spaceName = expectedSpaceName) {}
                } catch (error: Exception) {
                    conflictError = error.message
                }
                assertNotNull("Expected needs_review conflict error", conflictError)
                assertTrue("Expected 请到电脑 in: $conflictError", conflictError!!.contains("请到电脑"))
                assertTrue("Expected 处理冲突 in: $conflictError", conflictError.contains("处理冲突"))
                assertTrue("Expected 本机文件已保留 in: $conflictError", conflictError.contains("本机文件已保留"))
                assertTrue("Expected spaceName ($expectedSpaceName) in: $conflictError", conflictError.contains(expectedSpaceName))
                assertEquals("pixel6a-conflict-edit\n", note.readText())

                val resolved = control(controlUrl, controlToken, "resolveConflict")
                mainRepo.syncPeer(connection, spaceName = expectedSpaceName) {}
                assertEquals(resolved.getString("resolvedText"), note.readText())

                // Follow-up incremental edit after conflict resolution.
                note.writeText("pixel6a-post-conflict\n")
                mainRepo.syncPeer(connection, spaceName = expectedSpaceName) {}
                val verified = control(controlUrl, controlToken, "verifyPostConflict")
                report.put(
                    "matrix9",
                    JSONObject()
                        .put("passed", true)
                        .put("conflictMessage", conflictError)
                        .put("desktopVerified", verified),
                )
            }

            // Matrix #7 & #8: auto-receive clean fast-forward + drafts silent skip.
            if (testAutoReceive) {
                control(controlUrl, controlToken, "advanceForAutoReceive", JSONObject().put("text", "desktop-auto-v2\n"))
                val cleanOutcome = mainRepo.pullPeerUpdates(connection, invitation.space) { true }
                assertEquals("updated", cleanOutcome)
                assertEquals("desktop-auto-v2\n", File(mainRoot, "note.md").readText())

                mainRepo.saveDraft(mainRepo.readText("note.md").copy(text = "pixel6a-unsaved-draft\n"))
                control(controlUrl, controlToken, "advanceForAutoReceive", JSONObject().put("text", "desktop-auto-v3\n"))
                val draftOutcome = mainRepo.pullPeerUpdates(connection, invitation.space) { true }
                assertEquals("skipped:drafts", draftOutcome)
                assertEquals("pixel6a-unsaved-draft\n", mainRepo.readText("note.md").text)
                assertEquals("desktop-auto-v2\n", File(mainRoot, "note.md").readText())

                report.put(
                    "matrix7And8",
                    JSONObject()
                        .put("passed", true)
                        .put("cleanOutcome", cleanOutcome)
                        .put("draftOutcome", draftOutcome),
                )
            }

            File(app.cacheDir, "real-lan-result.json").writeText(report.put("ok", true).toString(2))
        } finally {
            runCatching { NativeRuntime.close() }
            runCatching { fixture.delete() }
            runCatching {
                if (catalog.spaces().any { it.id == previousActiveId }) {
                    catalog.select(previousActiveId)
                }
            }
            createdSpaceIds.forEach { id ->
                runCatching {
                    val repo = SpaceRepository(app, id)
                    repo.deleteLocalSpace()
                }
            }
            createdFingerprints.forEach { fp ->
                runCatching { PeerConnection.forgetDevice(app, fp) }
            }
        }
    }
}
