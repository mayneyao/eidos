package space.eidos.android

import org.junit.Assert.*
import org.junit.Test

class PeerSyncProgressTest {
    @Test
    fun onlyPlannedDownloadShowsPercentage() {
        val progress = PeerSyncProgress(startedAt = 0, stage = "获取清单", downloadBytes = 20,
            downloadTotal = 100, downloadPlanned = false)
        assertNull(progress.transferFraction())
        assertNull(progress.copy(stage = "下载数据").transferFraction())
        assertEquals(0.2f, progress.copy(stage = "下载数据", downloadPlanned = true).transferFraction())
        assertNull(progress.copy(stage = "写入文件", downloadPlanned = true).transferFraction())
        assertNull(progress.copy(stage = "下载数据", downloadPlanned = true, downloadTotal = 0).transferFraction())
    }

    @Test
    fun lateTransferPollCannotRegressFileApplication() {
        assertEquals("获取清单", peerDownloadStage("获取清单", false))
        assertEquals("下载数据", peerDownloadStage("获取清单", true))
        assertEquals("写入文件", peerDownloadStage("写入文件", true))
        assertEquals("正在完成下载", peerDownloadStage("正在完成下载", true))
        assertEquals("发送本机版本", peerDownloadStage("发送本机版本", true))
    }

    @Test
    fun canonicalPeerSyncStageWireIdsLabelsAndDownloadResolutionMatchSharedContract() {
        val expectedWireIds =
            mapOf(
                PeerSyncStage.CONNECTING to ("connecting" to "正在寻找并连接电脑"),
                PeerSyncStage.CHECKPOINTING to ("checkpointing" to "保存本机版本"),
                PeerSyncStage.UPLOADING to ("uploading" to "发送本机版本"),
                PeerSyncStage.MERGING to ("merging" to "电脑正在合并版本"),
                PeerSyncStage.PLANNING_DOWNLOAD to ("planning_download" to "获取清单"),
                PeerSyncStage.DOWNLOADING to ("downloading" to "下载数据"),
                PeerSyncStage.APPLYING to ("applying" to "写入文件"),
                PeerSyncStage.FINALIZING to ("finalizing" to "正在完成下载"),
                PeerSyncStage.REFRESHING to ("refreshing" to "正在刷新本地文件列表"),
                PeerSyncStage.COMPLETED to ("completed" to "completed"),
                PeerSyncStage.REVIEW to ("review" to "review"),
                PeerSyncStage.FAILED to ("failed" to "failed"),
            )
        assertEquals(expectedWireIds.size, PeerSyncStage.entries.size)
        expectedWireIds.forEach { (stage, pair) ->
            val (wireId, label) = pair
            assertEquals(wireId, stage.wireId)
            assertEquals(label, stage.label)
            assertEquals(stage, PeerSyncStage.fromWireId(wireId))
            assertEquals(stage, PeerSyncStage.fromLabel(label))
            assertEquals(stage, PeerSyncStage.fromLabel(wireId))
        }

        // Legacy display aliases map to their canonical stage.
        assertEquals(PeerSyncStage.CONNECTING, PeerSyncStage.fromLabel("正在查找已配对电脑"))
        assertEquals(PeerSyncStage.CHECKPOINTING, PeerSyncStage.fromLabel("保存本地版本"))
        assertNull(PeerSyncStage.fromLabel("unknown-stage"))

        // resolveDownloadStage only transitions between PLANNING_DOWNLOAD and DOWNLOADING.
        assertEquals(
            PeerSyncStage.DOWNLOADING,
            PeerSyncStage.resolveDownloadStage(PeerSyncStage.PLANNING_DOWNLOAD, planned = true),
        )
        assertEquals(
            PeerSyncStage.PLANNING_DOWNLOAD,
            PeerSyncStage.resolveDownloadStage(PeerSyncStage.DOWNLOADING, planned = false),
        )
        listOf(
            PeerSyncStage.CONNECTING,
            PeerSyncStage.CHECKPOINTING,
            PeerSyncStage.UPLOADING,
            PeerSyncStage.MERGING,
            PeerSyncStage.APPLYING,
            PeerSyncStage.FINALIZING,
            PeerSyncStage.REFRESHING,
            PeerSyncStage.COMPLETED,
            PeerSyncStage.REVIEW,
            PeerSyncStage.FAILED,
        ).forEach { stage ->
            assertEquals(stage, PeerSyncStage.resolveDownloadStage(stage, planned = true))
            assertEquals(stage, PeerSyncStage.resolveDownloadStage(stage, planned = false))
        }
    }
}
