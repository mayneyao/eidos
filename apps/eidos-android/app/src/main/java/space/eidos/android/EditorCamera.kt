package space.eidos.android

import android.Manifest
import android.content.ActivityNotFoundException
import android.content.pm.PackageManager
import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.platform.LocalContext
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import java.io.File
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONArray

private class PhotoRequest {
    var permission: CompletableDeferred<Boolean>? = null
    var picture: CompletableDeferred<Boolean>? = null
}

internal typealias ImportPhoto = suspend (Uri) -> JSONArray
internal typealias CapturePhoto = suspend (ImportPhoto) -> JSONArray

/** The camera receives one temporary URI. Only the ordinary asset importer writes to the Space. */
@Composable
internal fun rememberEditorCamera(): CapturePhoto {
    val context = LocalContext.current.applicationContext
    val request = remember { PhotoRequest() }
    val permission = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) {
        request.permission?.complete(it)
        request.permission = null
    }
    val camera = rememberLauncherForActivityResult(ActivityResultContracts.TakePicture()) {
        request.picture?.complete(it)
        request.picture = null
    }

    return { importPhoto ->
        withContext(Dispatchers.Main) {
            check(request.permission == null && request.picture == null) { tr("请先完成当前文件选择") }
            if (ContextCompat.checkSelfPermission(context, Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) {
                val granted = CompletableDeferred<Boolean>()
                request.permission = granted
                try {
                    permission.launch(Manifest.permission.CAMERA)
                    check(granted.await()) { tr("需要相机权限") }
                } finally {
                    if (request.permission === granted) request.permission = null
                }
            }
        }
        withContext(Dispatchers.IO) {
            val folder = File(context.cacheDir, "editor-camera")
            check(folder.isDirectory || folder.mkdirs()) { tr("无法开启相机") }
            val file = File.createTempFile("photo-", ".jpg", folder)
            try {
                val timestamp = java.time.LocalDateTime.now().format(
                    java.time.format.DateTimeFormatter.ofPattern("yyyyMMdd-HHmmss", java.util.Locale.ROOT)
                )
                val uri = FileProvider.getUriForFile(
                    context, "${context.packageName}.attachments", file, "IMG_$timestamp.jpg"
                )
                val captured = withContext(Dispatchers.Main) {
                    val result = CompletableDeferred<Boolean>()
                    request.picture = result
                    try {
                        camera.launch(uri)
                        result.await()
                    } catch (_: ActivityNotFoundException) {
                        error(tr("当前设备无法使用相机"))
                    } finally {
                        if (request.picture === result) request.picture = null
                    }
                }
                if (!captured) return@withContext JSONArray()
                check(file.length() > 0L) { tr("无法读取照片") }
                importPhoto(uri)
            } finally {
                file.delete()
            }
        }
    }
}
