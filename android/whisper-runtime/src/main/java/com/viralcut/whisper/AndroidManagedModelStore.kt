package com.viralcut.whisper

import android.content.Context
import java.io.File
import java.io.FileInputStream
import java.security.MessageDigest

/**
 * Opaque proof that a model file was resolved inside the app-private model store
 * and matched the exact inventory size and SHA-256.
 *
 * The constructor is internal so callers obtain instances through
 * AndroidManagedModelStore.resolveVerifiedModel().
 */
class VerifiedModelFile internal constructor(
    val modelId: String,
    val version: String,
    val fileSizeBytes: Long,
    val sha256: String,
    internal val file: File
)

data class ManagedModelRecord(
    val modelId: String,
    val version: String,
    val storageReference: String,
    val fileSizeBytes: Long,
    val sha256: String,
    val checksumVerified: Boolean,
    val state: String
)

/**
 * Resolves opaque model references only inside Context.filesDir/managed-models.
 * It does not accept URLs, absolute paths, external storage paths, or user-provided paths.
 */
class AndroidManagedModelStore(context: Context) {
    private val root = File(context.filesDir, "managed-models").canonicalFile

    init {
        if (!root.exists()) {
            check(root.mkdirs()) { "Could not create the private managed-model directory." }
        }
        check(root.isDirectory && root.canRead()) { "Private managed-model directory is unavailable." }
    }

    @Synchronized
    fun resolveVerifiedModel(record: ManagedModelRecord): VerifiedModelFile {
        require(record.modelId.matches(Regex("[A-Za-z0-9][A-Za-z0-9._-]{1,95}"))) {
            "Invalid model ID."
        }
        require(record.version.isNotBlank()) { "Model version is missing." }
        require(record.state == "available" && record.checksumVerified) {
            "Only available checksum-verified models can be loaded."
        }
        require(record.fileSizeBytes > 0L) { "Expected model file size is invalid." }
        require(record.sha256.matches(Regex("[A-Fa-f0-9]{64}"))) { "Expected SHA-256 is invalid." }
        require(record.storageReference.matches(Regex("[A-Za-z0-9][A-Za-z0-9._-]{0,180}"))) {
            "Storage reference must be a single opaque filename."
        }

        val candidate = File(root, record.storageReference)
        val canonical = candidate.canonicalFile
        check(canonical.parentFile == root) { "Model reference escaped the private store." }
        check(candidate.absoluteFile == canonical) { "Symbolic links are not accepted for model files." }
        check(canonical.isFile && canonical.canRead()) { "Installed model file is missing or unreadable." }
        check(canonical.length() == record.fileSizeBytes) { "Installed model size does not match inventory." }

        val actualDigest = sha256File(canonical)
        val expected = record.sha256.lowercase()
        check(MessageDigest.isEqual(actualDigest.toByteArray(Charsets.US_ASCII), expected.toByteArray(Charsets.US_ASCII))) {
            "Installed model checksum does not match inventory."
        }
        return VerifiedModelFile(
            modelId = record.modelId,
            version = record.version,
            fileSizeBytes = record.fileSizeBytes,
            sha256 = actualDigest,
            file = canonical
        )
    }

    private fun sha256File(file: File): String {
        val digest = MessageDigest.getInstance("SHA-256")
        FileInputStream(file).use { input ->
            val buffer = ByteArray(1024 * 1024)
            while (true) {
                val count = input.read(buffer)
                if (count < 0) break
                if (count > 0) digest.update(buffer, 0, count)
            }
        }
        return digest.digest().joinToString("") { byte -> "%02x".format(byte) }
    }
}
