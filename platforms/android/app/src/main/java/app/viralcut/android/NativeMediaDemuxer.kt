package app.viralcut.android

import android.media.MediaExtractor
import android.media.MediaFormat
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.nio.ByteBuffer

/**
 * Streams compressed media samples from an app-private source file into per-track
 * packet files. The JSON index records packet byte ranges and source timestamps.
 * No full-video or full-track byte array is retained in memory.
 */
internal class NativeMediaDemuxer {
    data class TrackOutput(
        val trackIndex: Int,
        val mimeType: String,
        val packetFile: File,
        val packetIndexFile: File,
        val packetCount: Long,
        val byteCount: Long,
        val durationUs: Long
    )

    data class Result(
        val outputDirectory: File,
        val indexFile: File,
        val tracks: List<TrackOutput>,
        val packetCount: Long,
        val byteCount: Long
    )

    interface Callbacks {
        fun onProgress(percent: Int, stage: String)
        fun isCancelled(): Boolean
    }

    fun demux(source: File, destinationRoot: File, callbacks: Callbacks): Result {
        require(source.isFile && source.length() > 0L) { "The imported source video is missing or empty." }
        require(destinationRoot.exists() || destinationRoot.mkdirs()) { "Could not create native media workspace." }

        val output = File(destinationRoot, "demux-${source.nameWithoutExtension}-${System.currentTimeMillis()}")
        check(output.mkdirs()) { "Could not create a temporary demux directory." }
        val extractor = MediaExtractor()
        val trackStreams = linkedMapOf<Int, FileOutputStream>()
        val indexStreams = linkedMapOf<Int, FileOutputStream>()
        val trackIndexes = JSONArray()
        val tracks = mutableListOf<TrackOutput>()
        var totalPackets = 0L
        var totalBytes = 0L
        var completed = false

        try {
            extractor.setDataSource(source.absolutePath)
            val trackCount = extractor.trackCount
            require(trackCount > 0) { "No media tracks were found in this video." }

            val trackMeta = (0 until trackCount).map { index ->
                val format = extractor.getTrackFormat(index)
                val mime = format.getString(MediaFormat.KEY_MIME) ?: "application/octet-stream"
                val duration = if (format.containsKey(MediaFormat.KEY_DURATION)) {
                    format.getLong(MediaFormat.KEY_DURATION)
                } else 0L
                val maxInput = if (format.containsKey(MediaFormat.KEY_MAX_INPUT_SIZE)) {
                    format.getInteger(MediaFormat.KEY_MAX_INPUT_SIZE).coerceAtLeast(64 * 1024)
                } else 4 * 1024 * 1024
                require(maxInput <= MAX_SAMPLE_BYTES) {
                    "Track $index declares an unusually large sample buffer and was rejected for safety."
                }
                extractor.selectTrack(index)
                val packetFile = File(output, "track-$index.packets")
                val packetIndexFile = File(output, "track-$index.index.jsonl")
                trackStreams[index] = FileOutputStream(packetFile)
                indexStreams[index] = FileOutputStream(packetIndexFile)
                JSONObject()
                    .put("trackIndex", index)
                    .put("mimeType", mime)
                    .put("durationUs", duration)
                    .put("maxInputBytes", maxInput)
                    .put("packetFile", packetFile.name)
                    .put("packetIndexFile", packetIndexFile.name)
            }
            trackMeta.forEach { trackIndexes.put(it) }

            val packetCounts = LongArray(trackCount)
            val byteCounts = LongArray(trackCount)
            val offsets = LongArray(trackCount)
            var lastProgress = -1
            while (extractor.sampleTrackIndex >= 0) {
                if (callbacks.isCancelled()) throw InterruptedException("Native media demux was cancelled.")
                val track = extractor.sampleTrackIndex
                val timeUs = extractor.sampleTime
                val flags = extractor.sampleFlags
                val format = extractor.getTrackFormat(track)
                val capacity = if (format.containsKey(MediaFormat.KEY_MAX_INPUT_SIZE)) {
                    format.getInteger(MediaFormat.KEY_MAX_INPUT_SIZE).coerceAtLeast(64 * 1024)
                } else 4 * 1024 * 1024
                require(capacity <= MAX_SAMPLE_BYTES) { "A media sample exceeds the supported buffer limit." }
                val buffer = ByteBuffer.allocateDirect(capacity)
                val size = extractor.readSampleData(buffer, 0)
                require(size > 0) { "The media container contains an empty or unreadable sample." }
                require(size <= capacity) { "A media sample exceeded its declared input buffer." }
                buffer.position(0)
                buffer.limit(size)
                val stream = trackStreams[track] ?: error("The extractor returned an unselected media track.")
                val chunk = ByteArray(minOf(size, COPY_BUFFER_BYTES))
                var remaining = size
                while (remaining > 0) {
                    val count = minOf(remaining, chunk.size)
                    buffer.get(chunk, 0, count)
                    stream.write(chunk, 0, count)
                    remaining -= count
                }

                val packet = JSONObject()
                    .put("offset", offsets[track])
                    .put("size", size)
                    .put("timeUs", timeUs)
                    .put("flags", flags)
                val packetLine = (packet.toString() + "\\n").toByteArray(Charsets.UTF_8)
                indexStreams[track]?.write(packetLine) ?: error("The packet index stream is missing.")
                offsets[track] += size
                byteCounts[track] += size
                packetCounts[track] += 1
                totalPackets += 1
                totalBytes += size

                val duration = trackMeta[track].optLong("durationUs", 0L)
                val percent = if (duration > 0L) ((timeUs * 100L / duration).coerceIn(0L, 99L)).toInt() else -1
                if (percent >= 0 && percent != lastProgress) {
                    lastProgress = percent
                    callbacks.onProgress(percent, "Demuxing local media samples")
                }
                if (!extractor.advance()) break
            }

            trackStreams.values.forEach { it.fd.sync(); it.close() }
            trackStreams.clear()
            indexStreams.values.forEach { it.fd.sync(); it.close() }
            indexStreams.clear()
            val trackOutputs = (0 until trackCount).map { index ->
                TrackOutput(
                    trackIndex = index,
                    mimeType = trackMeta[index].getString("mimeType") ?: "application/octet-stream",
                    packetFile = File(output, trackMeta[index].getString("packetFile")!!),
                    packetIndexFile = File(output, trackMeta[index].getString("packetIndexFile")!!),
                    packetCount = packetCounts[index],
                    byteCount = byteCounts[index],
                    durationUs = trackMeta[index].optLong("durationUs", 0L)
                )
            }
            val index = JSONObject()
                .put("schemaVersion", 1)
                .put("method", "android-mediaextractor-packet-index-v1")
                .put("sourceName", source.name)
                .put("sourceBytes", source.length())
                .put("packetCount", totalPackets)
                .put("packetBytes", totalBytes)
                .put("tracks", trackIndexes)
            val indexFile = File(output, "index.json")
            indexFile.writeText(index.toString())
            callbacks.onProgress(100, "Native media demux complete")
            completed = true
            return Result(output, indexFile, trackOutputs, totalPackets, totalBytes)
        } finally {
            extractor.release()
            trackStreams.values.forEach { try { it.close() } catch (_: Exception) {} }
            indexStreams.values.forEach { try { it.close() } catch (_: Exception) {} }
            if (!completed) output.deleteRecursively()
        }
    }

    companion object {
        private const val MAX_SAMPLE_BYTES = 32 * 1024 * 1024
        private const val COPY_BUFFER_BYTES = 1024 * 1024
    }
}
