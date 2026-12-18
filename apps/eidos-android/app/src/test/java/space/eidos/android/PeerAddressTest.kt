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
        val tooLarge = classifyPeerError(IllegalStateException("413 Request too large"), 300L * 1024 * 1024)
        assertTrue(tooLarge.message!!.contains("413") || tooLarge.message!!.contains("256 MiB"))
        assertTrue(tooLarge.message!!.contains("本机文件已保留"))
        assertTrue(tooLarge.message!!.contains("300 MiB"))
        val graftTooLarge = classifyPeerError(IllegalStateException("Peer object exceeds 256 MiB"), 10L)
        assertTrue(graftTooLarge.message!!.contains("本机文件已保留"))
        val unknown = IllegalStateException("boom")
        assertSame(unknown, classifyPeerError(unknown))
    }

    @Test fun seedAndPublishMessagesCarryCauseAndNextStep() {
        assertTrue(peerSeedRejectedMessage("already_seeded").contains("已为此设备建立同步基线"))
        assertTrue(peerSeedRejectedMessage("not_reviewed").contains("尚未审阅导出"))
        assertTrue(peerSeedRejectedMessage("base_not_exported").contains("未导出基线"))
        assertTrue(peerSeedRejectedMessage(null).contains("本机文件已保留"))
        assertEquals("512 KiB", formatPeerMiB(512L * 1024))
        assertEquals("300 MiB", formatPeerMiB(300L * 1024 * 1024))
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
