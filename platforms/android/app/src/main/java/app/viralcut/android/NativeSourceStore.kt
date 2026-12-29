package app.viralcut.android

import android.content.Context
import android.net.Uri
import android.provider.OpenableColumns
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.security.MessageDigest

internal class NativeSourceStore(private val context: Context) {
    data class ImportedSource(
        val sourceId: String,
        val displayName: String,
        val mimeType: String,
        val byteSize: Long,
        val localPath: String
    )

    fun copyFromUri(uri: Uri): ImportedSource {
        val resolver = context.contentResolver
        var displayName = "video"
        var declaredSize: Long? = null
        resolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE), null, null, null)?.use { cursor ->
            if (cursor.moveToFirst()) {
                val nameIndex = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME)
                val sizeIndex = cursor.getColumnIndex(OpenableColumns.SIZE)
                if (nameIndex >= 0) displayName = cursor.getString(nameIndex) ?: displayName
                if (sizeIndex >= 0 && !cursor.isNull(sizeIndex)) declaredSize = cursor.getLong(sizeIndex)
            }
        }
        val mimeType = resolver.getType(uri) ?: "application/octet-stream"
        require(mimeType.startsWith("video/") || mimeType == "application/octet-stream") {
            "Choose a video file."
        }

        val directory = File(context.filesDir, "source-media").apply { mkdirs() }
        val temp = File.createTempFile("import-", ".partial", directory)
        val digest = MessageDigest.getInstance("SHA-256")
        var copied = 0L
        try {
            val input = resolver.openInputStream(uri) ?: error("Android could not open this video.")
            input.use { source ->
                FileOutputStream(temp).use { output ->
                    val buffer = ByteArray(1024 * 1024)
                    while (true) {
                        val count = source.read(buffer)
                        if (count < 0) break
                        output.write(buffer, 0, count)
                        digest.update(buffer, 0, count)
                        copied += count
                    }
                    output.fd.sync()
                }
            }
            require(copied > 0L) { "The selected video is empty." }
            if (declaredSize != null) require(copied == declaredSize) {
                "The copied video size did not match the selected source. Please import it again."
            }
            val sourceId = digest.digest().joinToString("") { "%02x".format(it) }
            val extension = displayName.substringAfterLast('.', "mp4").take(10).filter { it.isLetterOrDigit() }.ifBlank { "mp4" }
            val destination = File(directory, "$sourceId.$extension")
            if (destination.exists()) temp.delete() else check(temp.renameTo(destination)) {
                "Could not finalize the local video copy."
            }
            return ImportedSource(sourceId, displayName, mimeType, copied, destination.absolutePath)
        } catch (error: Exception) {
            temp.delete()
            throw error
        }
    }
    /** Resolve only a SHA-256-named file inside this app's private source directory. */
    fun findBySourceId(sourceId: String): File? {
        if (!sourceId.matches(Regex("^[a-fA-F0-9]{64}$"))) return null
        val directory = File(context.filesDir, "source-media")
        val match = directory.listFiles()?.firstOrNull { file ->
            file.isFile && file.name.substringBeforeLast('.', file.name).equals(sourceId, ignoreCase = true)
        } ?: return null
        val canonicalRoot = directory.canonicalFile
        val canonicalFile = match.canonicalFile
        return canonicalFile.takeIf { it.parentFile == canonicalRoot && it.length() > 0L }
    }
}
