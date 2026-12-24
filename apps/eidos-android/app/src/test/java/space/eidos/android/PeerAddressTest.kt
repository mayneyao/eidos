package space.eidos.android

import org.junit.Assert.*
import org.junit.Test

class PeerAddressTest {
    @Test fun openSpaceRequiresOneAuthorizedMatch() {
        val invitation = PeerInvitation("https://10.0.0.2:42", "mac", "ticket", "notes", "Mac", openSpace = true)
        val target = PeerSpace("notes", "Notes", invitation.url, "mac")
        val other = target.copy(id = "other")
        assertEquals(target, invitation.target(listOf(other, target)))
        assertNull(invitation.copy(openSpace = false).target(listOf(target)))
        assertThrows(IllegalStateException::class.java) { invitation.target(listOf(other)) }
        assertThrows(IllegalStateException::class.java) { invitation.target(listOf(target.copy(fingerprint = "pc"))) }
        assertThrows(IllegalStateException::class.java) { invitation.target(listOf(target, target)) }
    }

    @Test fun classifyPeerErrorGivesNextSteps() {
        val expired = classifyPeerError(IllegalStateException("Pairing code expired"))
        assertTrue(expired.message!!.contains("新的配对码"))
        val closed = classifyPeerError(IllegalStateException("Space is closed. Open it"))
        assertTrue(closed.message!!.contains("重新打开"))
        assertTrue(closed.message!!.contains("本机文件已保留"))
        val unauthorized = classifyPeerError(IllegalStateException("Device is not authorized"))
        assertTrue(unauthorized.message!!.contains("尚未授权"))
        assertTrue(isPeerUnauthorizedError(unauthorized))
        val unauthorized401 = classifyPeerError(IllegalStateException("设备连接失败 (401)"))
        assertTrue(unauthorized401.message!!.contains("尚未授权"))
        assertTrue(isPeerUnauthorizedError(unauthorized401))
        assertTrue(isPeerSpaceClosedError(closed))
        assertFalse(isPeerUnauthorizedError(closed))
        assertFalse(isPeerSpaceClosedError(unauthorized))
        val tooLarge = classifyPeerError(IllegalStateException("413 Request too large"), 300L * 1024 * 1024)
        assertTrue(tooLarge.message!!.contains("413") || tooLarge.message!!.contains("256 MiB"))
        assertTrue(tooLarge.message!!.contains("本机文件已保留"))
        assertTrue(tooLarge.message!!.contains("300 MiB"))
        val tooLargeUnknownSize = classifyPeerError(IllegalStateException("413 Request too large"), 0L)
        assertTrue(tooLargeUnknownSize.message!!.contains("256 MiB"))
        assertTrue(tooLargeUnknownSize.message!!.contains("本机文件已保留"))
        assertFalse(tooLargeUnknownSize.message!!.contains("0 KiB"))
        val graftTooLarge = classifyPeerError(IllegalStateException("Peer object exceeds 256 MiB"), 10L)
        assertTrue(graftTooLarge.message!!.contains("本机文件已保留"))
        val unknown = IllegalStateException("boom")
        assertSame(unknown, classifyPeerError(unknown))
    }

    @Test fun conflictMessagesNameComputerAndSpaceAndInitialDownloadDisablesPublish() {
        val review = peerConflictReviewMessage("MacBook Pro", "Team Notes")
        assertTrue(review.contains("MacBook Pro"))
        assertTrue(review.contains("Team Notes"))
        assertTrue(review.contains("请到电脑"))
        assertTrue(review.contains("处理冲突"))
        assertTrue(review.contains("本机文件已保留"))
        assertEquals(PeerAttentionReason.DIVERGED, classifyPeerAttentionReason(IllegalStateException(review)))

        val reviewNoSpace = peerConflictReviewMessage("MacBook Pro", null)
        assertTrue(reviewNoSpace.contains("MacBook Pro"))
        assertTrue(reviewNoSpace.contains("处理冲突"))
        assertTrue(reviewNoSpace.contains("本机文件已保留"))

        val needsMerge = peerNeedsMergeMessage("MacBook Pro", "Team Notes")
        assertTrue(needsMerge.contains("MacBook Pro"))
        assertTrue(needsMerge.contains("Team Notes"))
        assertTrue(needsMerge.contains("请到电脑"))
        assertTrue(needsMerge.contains("处理冲突"))
        assertTrue(needsMerge.contains("本机文件已保留"))
        assertEquals(PeerAttentionReason.DIVERGED, classifyPeerAttentionReason(IllegalStateException(needsMerge)))

        // S4 (#10): initial download retries must never checkpoint/publish staging state.
        assertFalse(shouldPublishPeerChanges(allowPublish = false, checkNeedsPublish = true))
        assertFalse(shouldPublishPeerChanges(allowPublish = false, checkNeedsPublish = false))
        assertTrue(shouldPublishPeerChanges(allowPublish = true, checkNeedsPublish = true))
        assertFalse(shouldPublishPeerChanges(allowPublish = true, checkNeedsPublish = false))
    }

    @Test fun seedAndPublishMessagesCarryCauseAndNextStep() {
        assertTrue(peerSeedRejectedMessage("already_seeded").contains("已为此设备建立同步基线"))
        assertTrue(peerSeedRejectedMessage("not_reviewed").contains("尚未审阅导出"))
        assertTrue(peerSeedRejectedMessage("base_not_exported").contains("未导出基线"))
        assertTrue(peerSeedRejectedMessage(null).contains("本机文件已保留"))
        assertEquals("512 KiB", formatPeerMiB(512L * 1024))
        assertEquals("300 MiB", formatPeerMiB(300L * 1024 * 1024))
    }

    @Test fun lite045BareSeedFalseProceedsOnlyWhenIncomingRefExists() {
        val mergedPeerHead = "b".repeat(64)

        // Bare false from Lite <= 0.45.0: probe lazily, exactly once.
        var probes = 0
        assertEquals(
            PeerSeedDecision.Proceed,
            peerSeedDecision(false, false, null) {
                probes++
                parsePeerIncomingMainRef(200, "$mergedPeerHead\n")
            },
        )
        assertEquals(1, probes)

        // A genuinely missing incoming ref (404) is still a refusal: never blind-push.
        probes = 0
        assertEquals(
            PeerSeedDecision.Refused(null),
            peerSeedDecision(false, false, null) { probes++; parsePeerIncomingMainRef(404, "") },
        )
        assertEquals(1, probes)

        // Invalid ref bodies never prove a baseline.
        assertEquals(
            PeerSeedDecision.Refused(null),
            peerSeedDecision(false, false, null) { parsePeerIncomingMainRef(200, "not-a-commit") },
        )
        assertEquals(
            PeerSeedDecision.Refused(null),
            peerSeedDecision(false, false, null) { parsePeerIncomingMainRef(200, mergedPeerHead.uppercase()) },
        )
        assertEquals(
            PeerSeedDecision.Refused(null),
            peerSeedDecision(false, false, null) { parsePeerIncomingMainRef(200, "a".repeat(63)) },
        )
        assertEquals(
            PeerSeedDecision.Refused(null),
            peerSeedDecision(false, false, null) { parsePeerIncomingMainRef(200, "a".repeat(65) + "\n") },
        )
        assertEquals(
            PeerSeedDecision.Refused(null),
            peerSeedDecision(false, false, null) { parsePeerIncomingMainRef(200, "a".repeat(5000)) },
        )
        assertEquals(
            PeerSeedDecision.Refused(null),
            peerSeedDecision(false, false, null) { parsePeerIncomingMainRef(200, "$mergedPeerHead\n\n") },
        )

        // Only 200 is accepted; 404 means missing, any other status is an error.
        assertEquals(mergedPeerHead, parsePeerIncomingMainRef(200, mergedPeerHead))
        assertEquals(mergedPeerHead, parsePeerIncomingMainRef(200, "$mergedPeerHead\r\n"))
        assertNull(parsePeerIncomingMainRef(404, mergedPeerHead))
        assertThrows(IllegalStateException::class.java) { parsePeerIncomingMainRef(201, mergedPeerHead) }
        assertThrows(IllegalStateException::class.java) { parsePeerIncomingMainRef(204, "") }
        val unauthorizedProbe = assertThrows(IllegalStateException::class.java) {
            parsePeerIncomingMainRef(401, "{\"error\":\"Device is not authorized\"}")
        }
        assertEquals("Device is not authorized", unauthorizedProbe.message)
        assertTrue(isPeerUnauthorizedError(classifyPeerError(unauthorizedProbe)))
    }

    @Test fun jsonNullSeedReasonIsNotTreatedAsLiteralNullString() {
        val mergedPeerHead = "d".repeat(64)
        assertNull(extractPeerSeedReason(isNull = true, rawValue = "null"))
        assertNull(extractPeerSeedReason(isNull = false, rawValue = "  "))
        assertEquals("not_reviewed", extractPeerSeedReason(isNull = false, rawValue = "not_reviewed"))

        // When JSON has {"seeded": false, "reason": null}, org.json.JSONObject.optString("reason")
        // returns literal "null". extractPeerSeedReason guards with isNull("reason") so bare-false
        // probing still runs instead of treating "null" as an explicit refusal reason.
        var probes = 0
        val decision =
            peerSeedDecision(
                seeded = false,
                alreadySeededFlag = false,
                seedReason = extractPeerSeedReason(isNull = true, rawValue = "null"),
            ) {
                probes++
                mergedPeerHead
            }
        assertEquals(PeerSeedDecision.Proceed, decision)
        assertEquals(1, probes)
    }

    @Test fun bareSeedFalsePropagatesProbeFailure() {
        assertThrows(IllegalStateException::class.java) {
            peerSeedDecision(false, false, null) { throw IllegalStateException("设备连接失败 (401)") }
        }
        assertThrows(RuntimeException::class.java) {
            peerSeedDecision(false, false, "") { throw RuntimeException("network down") }
        }
    }

    @Test fun explicitSeedResponsesNeverProbeIncomingRef() {
        var probes = 0
        val probe: () -> String? = { probes++; "c".repeat(64) }

        // Explicit successes never query the ref.
        assertEquals(PeerSeedDecision.Proceed, peerSeedDecision(true, false, null, probe))
        assertEquals(PeerSeedDecision.Proceed, peerSeedDecision(false, true, "already_seeded", probe))
        assertEquals(PeerSeedDecision.Proceed, peerSeedDecision(false, true, null, probe))
        assertEquals(PeerSeedDecision.Proceed, peerSeedDecision(false, false, "already_seeded", probe))
        assertEquals(0, probes)

        // Explicit refusals never query the ref, even when a ref would exist.
        assertEquals(PeerSeedDecision.Refused("base_not_exported"), peerSeedDecision(false, false, "base_not_exported", probe))
        assertEquals(PeerSeedDecision.Refused("not_reviewed"), peerSeedDecision(false, false, "not_reviewed", probe))
        assertEquals(0, probes)

        // Unknown outcome (missing `seeded`) never passes and never probes.
        assertEquals(PeerSeedDecision.Refused(null), peerSeedDecision(null, false, null, probe))
        assertEquals(PeerSeedDecision.Refused(null), peerSeedDecision(null, true, "already_seeded", probe))
        assertEquals(PeerSeedDecision.Refused("base_not_exported"), peerSeedDecision(null, false, "base_not_exported", probe))
        assertEquals(0, probes)
    }

    @Test fun legacyExplicitSeedResponsesStillWork() {
        assertEquals(
            PeerSeedDecision.Proceed,
            peerSeedDecision(true, false, null) { "c".repeat(64) },
        )
        assertEquals(
            PeerSeedDecision.Refused(null),
            peerSeedDecision(false, false, "  ") { null },
        )
    }

    @Test fun acceptsCustomAndPrivateIpv4AndLoopback() {
        listOf("50.0.1.20", "169.254.12.34", "100.64.1.2", "198.18.0.1", "10.0.0.1", "172.16.0.1", "172.31.255.254", "192.168.1.20", "127.0.0.1").forEach {
            assertTrue(it, isPeerLanHost(it))
        }
    }
    @Test fun rejectsUnsupportedOrAmbiguousHosts() {
        listOf("0.0.0.0", "224.0.0.1", "240.0.0.1", "255.255.255.255", "::1", "localhost", "10.0.0.256", "010.0.0.1", "10.1", "10.0.0.-1", "10.0.0.9999999999999999999").forEach {
            assertFalse(it, isPeerLanHost(it))
        }
    }
}
