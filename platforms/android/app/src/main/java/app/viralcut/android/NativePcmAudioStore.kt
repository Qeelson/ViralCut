package app.viralcut.android

import android.util.Base64
import org.json.JSONObject
import java.io.File
import java.io.RandomAccessFile

/**
 * Narrow WebView bridge for reading a completed native PCM WAV in bounded chunks.
 * The caller supplies only a validated job id, never an arbitrary filesystem path.
 */
internal class NativePcmAudioStore(private val filesDirectory: File) {
    internal data class WavInfo(
        val sampleRate: Int,
        val channels: Int,
        val blockAlign: Int,
        val dataBytes: Long
    ) {
        val frames: Long get() = dataBytes / blockAlign
    }

    internal fun openPcm(file: File): RandomAccessFile {
        val safe = file.canonicalFile
        val root = File(filesDirectory, "processing-jobs").canonicalFile
        require(safe.path.startsWith(root.path + File.separator) && safe.isFile) { "PCM file is outside the private processing workspace." }
        val random = RandomAccessFile(safe, "r")
        try {
            val header = ByteArray(WAV_HEADER_BYTES)
            random.readFully(header)
            val data = parseHeader(header)
            require(data.dataBytes <= random.length() - WAV_HEADER_BYTES && data.dataBytes > 0L) { "The native PCM WAV file is incomplete." }
            require(data.dataBytes % data.blockAlign == 0L) { "The native PCM WAV has an invalid frame boundary." }
            return random
        } catch (error: Exception) {
            random.close()
            throw error
        }
    }

    internal fun infoFromFile(file: File): WavInfo {
        openPcm(file).use { random ->
            val header = ByteArray(WAV_HEADER_BYTES)
            random.seek(0L)
            random.readFully(header)
            return parseHeader(header)
        }
    }

    fun info(jobId: String): JSONObject {
        val wav = findAudioFile(jobId)
        RandomAccessFile(wav, "r").use { file ->
            val header = ByteArray(WAV_HEADER_BYTES)
            file.readFully(header)
            val data = parseHeader(header)
            val available = file.length() - WAV_HEADER_BYTES
            require(data.dataBytes <= available && data.dataBytes > 0L) { "The native PCM WAV file is incomplete." }
            require(data.dataBytes % data.blockAlign == 0L) { "The native PCM WAV has an invalid frame boundary." }
            return JSONObject()
                .put("ok", true)
                .put("jobId", jobId)
                .put("sampleRate", data.sampleRate)
                .put("channels", data.channels)
                .put("bitsPerSample", 16)
                .put("frames", data.dataBytes / data.blockAlign)
                .put("pcmBytes", data.dataBytes)
                .put("durationUs", data.dataBytes / data.blockAlign * 1_000_000L / data.sampleRate)
                .put("chunkLimitBytes", MAX_CHUNK_BYTES)
        }
    }

    fun readChunk(jobId: String, byteOffset: Long, requestedLength: Int): JSONObject {
        require(byteOffset >= 0L) { "PCM byte offset cannot be negative." }
        require(requestedLength in 1..MAX_CHUNK_BYTES) { "PCM chunk size is outside the allowed range." }
        val wav = findAudioFile(jobId)
        RandomAccessFile(wav, "r").use { file ->
            val header = ByteArray(WAV_HEADER_BYTES)
            file.readFully(header)
            val data = parseHeader(header)
            val available = file.length() - WAV_HEADER_BYTES
            require(data.dataBytes <= available && data.dataBytes > 0L) { "The native PCM WAV file is incomplete." }
            require(byteOffset <= data.dataBytes) { "PCM byte offset is beyond the end of audio." }
            require(byteOffset % data.blockAlign == 0L) { "PCM byte offset must align to an audio frame." }
            val length = minOf(requestedLength.toLong(), data.dataBytes - byteOffset).toInt()
            require(length > 0 && length % data.blockAlign == 0) { "PCM chunk does not contain complete audio frames." }
            val bytes = ByteArray(length)
            file.seek(WAV_HEADER_BYTES.toLong() + byteOffset)
            file.readFully(bytes)
            return JSONObject()
                .put("ok", true)
                .put("byteOffset", byteOffset)
                .put("byteLength", length)
                .put("base64", Base64.encodeToString(bytes, Base64.NO_WRAP))
        }
    }

    private fun findAudioFile(jobId: String): File {
        require(jobId.matches(Regex("^[A-Za-z0-9_-]{1,128}$"))) { "Invalid processing job id." }
        val root = File(filesDirectory, "processing-jobs").canonicalFile
        val jobDirectory = File(root, jobId).canonicalFile
        require(jobDirectory.parentFile == root && jobDirectory.isDirectory) { "The requested processing job does not exist." }
        val matches = jobDirectory.walkTopDown().maxDepth(3).filter {
            it.isFile && it.name == "audio-pcm.wav"
        }.toList()
        require(matches.size == 1) { "This job does not have one complete native PCM audio file." }
        val wav = matches.single().canonicalFile
        require(wav.path.startsWith(root.path + File.separator)) { "The PCM audio path is outside the job workspace." }
        return wav
    }

    private fun parseHeader(header: ByteArray): WavInfo {
        require(header.size == WAV_HEADER_BYTES) { "The WAV header is incomplete." }
        fun ascii(start: Int, length: Int) = String(header, start, length, Charsets.US_ASCII)
        fun u16(offset: Int): Int = (header[offset].toInt() and 0xff) or ((header[offset + 1].toInt() and 0xff) shl 8)
        fun u32(offset: Int): Long =
            (header[offset].toLong() and 0xff) or
            ((header[offset + 1].toLong() and 0xff) shl 8) or
            ((header[offset + 2].toLong() and 0xff) shl 16) or
            ((header[offset + 3].toLong() and 0xff) shl 24)
        require(ascii(0, 4) == "RIFF" && ascii(8, 4) == "WAVE" &&
            ascii(12, 4) == "fmt " && ascii(36, 4) == "data") { "The native audio file is not a supported PCM WAV." }
        require(u16(20) == 1 && u16(22) in 1..8 && u16(34) == 16) { "Only signed 16-bit PCM WAV audio is supported." }
        val channels = u16(22)
        val sampleRate = u32(24).toInt()
        val blockAlign = u16(32)
        val dataBytes = u32(40)
        require(sampleRate in 8_000..192_000 && blockAlign == channels * 2 && dataBytes > 0L) {
            "The native PCM WAV metadata is invalid."
        }
        return WavInfo(sampleRate, channels, blockAlign, dataBytes)
    }

    companion object {
        private const val WAV_HEADER_BYTES = 44
        private const val MAX_CHUNK_BYTES = 256 * 1024
    }
}
