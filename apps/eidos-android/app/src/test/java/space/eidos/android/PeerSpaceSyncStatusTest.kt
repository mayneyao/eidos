package space.eidos.android

import java.io.IOException
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class PeerSpaceSyncStatusTest {
    @Test
    fun boundedOfflineBackoffCurveCapsAtTenMinutesAndResetsOnSuccess() {
        assertEquals(30_000L, peerOfflineBackoffMillis(1))
        assertEquals(60_000L, peerOfflineBackoffMillis(2))
        assertEquals(120_000L, peerOfflineBackoffMillis(3))
        assertEquals(300_000L, peerOfflineBackoffMillis(4))
        assertEquals(600_000L, peerOfflineBackoffMillis(5))
        assertEquals(600_000L, peerOfflineBackoffMillis(6))
        assertEquals(600_000L, peerOfflineBackoffMillis(20))

        var status = recordPeerSyncSuccess(PeerSpaceSyncStatus(), nowMillis = 1_000L)
        assertEquals(1_000L, status.lastAttemptAt)
        assertEquals(1_000L, status.lastSuccessAt)
        assertEquals(PeerSpaceSyncState.SYNCED, status.state)
        assertEquals(0, status.consecutiveFailures)
        assertNull(status.nextRetryAt)

        // Consecutive offline failures advance backoff while preserving lastSuccessAt.
        status = recordPeerSyncFailure(status, IOException("Connection refused"), nowMillis = 10_000L, isAutoReceive = true)
        assertEquals(10_000L, status.lastAttemptAt)
        assertEquals(1_000L, status.lastSuccessAt)
        assertEquals(PeerSpaceSyncState.OFFLINE_BACKOFF, status.state)
        assertEquals(1, status.consecutiveFailures)
        assertEquals(40_000L, status.nextRetryAt)
        assertFalse(status.shouldAttemptAutoReceive(39_999L))
        assertTrue(status.shouldAttemptAutoReceive(40_000L))

        status = recordPeerSyncFailure(status, IllegalStateException("未找到已配对电脑"), nowMillis = 50_000L, isAutoReceive = true)
        assertEquals(2, status.consecutiveFailures)
        assertEquals(110_000L, status.nextRetryAt)
        assertEquals(1_000L, status.lastSuccessAt)

        // Recovery via manual sync or auto-receive resets backoff completely.
        val recovered = recordPeerSyncSuccess(status, nowMillis = 120_000L)
        assertEquals(PeerSpaceSyncState.SYNCED, recovered.state)
        assertEquals(0, recovered.consecutiveFailures)
        assertNull(recovered.nextRetryAt)
        assertEquals(120_000L, recovered.lastSuccessAt)
        assertTrue(recovered.shouldAttemptAutoReceive(120_001L))
    }

    @Test
    fun distinguishesLastAttemptLastSuccessPendingUploadAndNeedsAttention() {
        val synced = recordPeerSyncSuccess(PeerSpaceSyncStatus(), nowMillis = 5_000L)

        // Local changes mark pendingUpload while keeping lastSuccessAt intact.
        val pending = recordPeerAutoOutcome(synced, "skipped:local_changes", nowMillis = 8_000L)
        assertEquals(8_000L, pending.lastAttemptAt)
        assertEquals(5_000L, pending.lastSuccessAt)
        assertTrue(pending.pendingUpload)
        assertEquals(PeerSpaceSyncState.PENDING_UPLOAD, pending.state)
        assertNull(pending.attentionReason)
        assertTrue(pending.shouldAttemptAutoReceive(8_001L))

        // Diverged history requires manual intervention and pauses auto-receive.
        val diverged = recordPeerAutoOutcome(pending, "skipped:diverged", nowMillis = 9_000L)
        assertEquals(9_000L, diverged.lastAttemptAt)
        assertEquals(5_000L, diverged.lastSuccessAt)
        assertEquals(PeerSpaceSyncState.NEEDS_ATTENTION, diverged.state)
        assertEquals(PeerAttentionReason.DIVERGED, diverged.attentionReason)
        assertFalse(diverged.shouldAttemptAutoReceive(999_999L))

        // Old gateway requires desktop update and pauses auto-receive.
        val oldGateway = recordPeerAutoOutcome(synced, "skipped:old_gateway", nowMillis = 10_000L)
        assertEquals(PeerSpaceSyncState.NEEDS_ATTENTION, oldGateway.state)
        assertEquals(PeerAttentionReason.INCOMPATIBLE_GATEWAY, oldGateway.attentionReason)
        assertFalse(oldGateway.shouldAttemptAutoReceive(999_999L))
    }

    @Test
    fun draftsAndEditorOpenSkipSilentlyWithoutChangingStatusOrBackoff() {
        val initial = recordPeerSyncSuccess(PeerSpaceSyncStatus(), nowMillis = 20_000L)
        val afterDrafts = recordPeerAutoOutcome(initial, "skipped:drafts", nowMillis = 25_000L)
        val afterEditor = recordPeerAutoOutcome(initial, "skipped:editor_open", nowMillis = 26_000L)

        assertEquals(initial, afterDrafts)
        assertEquals(initial, afterEditor)
        assertTrue(afterDrafts.shouldAttemptAutoReceive(25_001L))
        assertTrue(afterEditor.shouldAttemptAutoReceive(26_001L))
    }

    @Test
    fun revokedAndSpaceClosedPauseAutoReceiveAndRepairClearsRevoked() {
        val base = recordPeerSyncSuccess(PeerSpaceSyncStatus(), nowMillis = 1_000L, pendingUpload = true)

        val revoked =
            recordPeerSyncFailure(
                base,
                IllegalStateException("Device is not authorized"),
                nowMillis = 2_000L,
                isAutoReceive = true,
            )
        assertEquals(PeerSpaceSyncState.NEEDS_ATTENTION, revoked.state)
        assertEquals(PeerAttentionReason.REVOKED, revoked.attentionReason)
        assertFalse(revoked.shouldAttemptAutoReceive(999_999L))
        assertNotNull(revoked.detail)
        assertTrue(revoked.detail!!.contains("尚未授权"))

        val closed =
            recordPeerSyncFailure(
                base,
                IllegalStateException("Space is closed"),
                nowMillis = 3_000L,
                isAutoReceive = true,
            )
        assertEquals(PeerSpaceSyncState.NEEDS_ATTENTION, closed.state)
        assertEquals(PeerAttentionReason.SPACE_CLOSED, closed.attentionReason)
        assertFalse(closed.shouldAttemptAutoReceive(999_999L))

        // Re-pairing clears REVOKED while keeping pendingUpload and lastSuccessAt.
        val repaired = clearPeerRevokedStatus(revoked)
        assertEquals(PeerSpaceSyncState.PENDING_UPLOAD, repaired.state)
        assertNull(repaired.attentionReason)
        assertTrue(repaired.pendingUpload)
        assertEquals(1_000L, repaired.lastSuccessAt)
        assertTrue(repaired.shouldAttemptAutoReceive(4_000L))

        // Re-pairing does not erase an unrelated DIVERGED state.
        val diverged = recordPeerAutoOutcome(base, "skipped:diverged", nowMillis = 5_000L)
        assertEquals(diverged, clearPeerRevokedStatus(diverged))
    }

    @Test
    fun multiSpaceIsolationKeepsHealthySpaceSyncingWhileOthersBackOffOrNeedAttention() {
        val statuses =
            mutableMapOf(
                "space-revoked" to recordPeerSyncSuccess(PeerSpaceSyncStatus(), nowMillis = 1_000L),
                "space-offline" to recordPeerSyncSuccess(PeerSpaceSyncStatus(), nowMillis = 1_000L),
                "space-healthy" to recordPeerSyncSuccess(PeerSpaceSyncStatus(), nowMillis = 1_000L),
            )

        // Round 1: space-revoked gets 401, space-offline times out, space-healthy updates cleanly.
        statuses["space-revoked"] =
            recordPeerSyncFailure(
                statuses.getValue("space-revoked"),
                IllegalStateException("Device is not authorized"),
                nowMillis = 10_000L,
                isAutoReceive = true,
            )
        statuses["space-offline"] =
            recordPeerSyncFailure(
                statuses.getValue("space-offline"),
                IOException("Connection refused"),
                nowMillis = 10_000L,
                isAutoReceive = true,
            )
        statuses["space-healthy"] =
            recordPeerAutoOutcome(statuses.getValue("space-healthy"), "updated", nowMillis = 10_000L)

        // Round 2 at t=20_000ms: revoked and offline-backoff spaces are skipped; healthy space still runs.
        val eligibleAt20s = statuses.filterValues { it.shouldAttemptAutoReceive(20_000L) }.keys
        assertEquals(setOf("space-healthy"), eligibleAt20s)

        // Round 3 at t=40_000ms: offline backoff expires so space-offline becomes eligible again,
        // while space-revoked stays paused until user re-pairs.
        val eligibleAt40s = statuses.filterValues { it.shouldAttemptAutoReceive(40_000L) }.keys
        assertEquals(setOf("space-offline", "space-healthy"), eligibleAt40s)
    }

    @Test
    fun peerAutoCheckAndApplyOutcomeMappersPreserveDistinctReasons() {
        assertEquals("ready", mapPeerAutoCheckOutcome("ready", null))
        assertEquals("skipped:local_changes", mapPeerAutoCheckOutcome("skipped", "local_changes"))
        assertEquals("skipped:not_ready", mapPeerAutoCheckOutcome("skipped", "uninitialized"))

        assertEquals("updated", mapPeerAutoApplyOutcome("updated", null))
        assertEquals("unchanged", mapPeerAutoApplyOutcome("unchanged", null))
        assertEquals("skipped:diverged", mapPeerAutoApplyOutcome("skipped", "diverged"))
        assertEquals("skipped:peer_changed", mapPeerAutoApplyOutcome("skipped", "peer_changed"))
        assertEquals("skipped:local_changes", mapPeerAutoApplyOutcome("skipped", "local_changes"))
    }

    @Test
    fun payloadTooLargeAndPendingDownloadCleanupAreIsolatedPerDevice() {
        val synced = recordPeerSyncSuccess(PeerSpaceSyncStatus(), nowMillis = 10_000L)
        val tooLarge =
            recordPeerSyncFailure(
                synced,
                classifyPeerError(IllegalStateException("413 Request too large"), 0L),
                nowMillis = 12_000L,
                isAutoReceive = false,
            )
        assertEquals(PeerSpaceSyncState.NEEDS_ATTENTION, tooLarge.state)
        assertEquals(PeerAttentionReason.PAYLOAD_TOO_LARGE, tooLarge.attentionReason)
        assertEquals(10_000L, tooLarge.lastSuccessAt)
        assertFalse(tooLarge.detail!!.contains("0 KiB"))

        val recovered = recordPeerSyncSuccess(tooLarge, nowMillis = 15_000L)
        assertEquals(PeerSpaceSyncState.SYNCED, recovered.state)
        assertNull(recovered.attentionReason)

        // Pending download key filtering isolates forgotten device from other paired devices.
        val allKeys = setOf("fpA:space1", "fpA:space2", "fpB:space1", "fpA-extra:space3")
        assertEquals(setOf("fpA:space1", "fpA:space2"), filterPendingPeerDownloadKeys(allKeys, "fpA"))
        assertEquals(setOf("fpB:space1"), filterPendingPeerDownloadKeys(allKeys, "fpB"))
    }

    @Test
    fun canonicalStatusAndAttentionWireIdsMatchSharedStateMachine() {
        val expectedStates =
            mapOf(
                PeerSpaceSyncState.SYNCED to "synced",
                PeerSpaceSyncState.PENDING_UPLOAD to "pending_upload",
                PeerSpaceSyncState.OFFLINE_BACKOFF to "offline_backoff",
                PeerSpaceSyncState.NEEDS_ATTENTION to "needs_attention",
            )
        assertEquals(expectedStates.size, PeerSpaceSyncState.entries.size)
        expectedStates.forEach { (state, wireId) ->
            assertEquals(wireId, state.wireId)
            assertEquals(state, PeerSpaceSyncState.fromWireId(wireId))
            assertEquals(state, PeerSpaceSyncState.fromWireId(state.name))
        }

        val expectedReasons =
            mapOf(
                PeerAttentionReason.REVOKED to "revoked",
                PeerAttentionReason.SPACE_CLOSED to "space_closed",
                PeerAttentionReason.DIVERGED to "diverged",
                PeerAttentionReason.PEER_CHANGED to "peer_changed",
                PeerAttentionReason.INCOMPATIBLE_GATEWAY to "incompatible_gateway",
                PeerAttentionReason.SEED_REFUSED to "seed_refused",
                PeerAttentionReason.PAYLOAD_TOO_LARGE to "payload_too_large",
                PeerAttentionReason.OTHER to "other",
            )
        assertEquals(expectedReasons.size, PeerAttentionReason.entries.size)
        expectedReasons.forEach { (reason, wireId) ->
            assertEquals(wireId, reason.wireId)
            assertEquals(reason, PeerAttentionReason.fromWireId(wireId))
            assertEquals(reason, PeerAttentionReason.fromWireId(reason.name))
        }
    }
}
