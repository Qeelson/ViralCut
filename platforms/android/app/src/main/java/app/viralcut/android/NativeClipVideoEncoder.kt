package app.viralcut.android

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.RectF
import android.graphics.Typeface
import android.media.MediaCodec
import android.media.MediaCodecInfo
import android.media.MediaCodecList
import android.media.MediaFormat
import android.media.MediaMuxer
import org.json.JSONObject
import java.io.File
import java.nio.ByteBuffer
import kotlin.math.max

/** Encodes every crop-guided decoded source frame into silent H.264 MP4 clips using source presentation timestamps. */
internal class NativeClipVideoEncoder {
    private var style = "bold"

    interface Callbacks {
        fun onProgress(percent: Int, stage: String)
        fun isCancelled(): Boolean
    }

    fun encodeAll(
        previewManifest: File,
        transcriptFile: File,
        outputDirectory: File,
        callbacks: Callbacks,
        captionStyle: String = "bold"
    ): File {
        style = captionStyle
        val transcript = JSONObject(transcriptFile.readText(Charsets.UTF_8))
        require(transcript.optInt("schemaVersion") == 1) { "Unsupported transcript format for captions." }
        val segments = transcript.optJSONArray("segments") ?: error("Timestamped transcript segments are missing.")
        val manifest = JSONObject(previewManifest.readText(Charsets.UTF_8))
        val clips = manifest.optJSONArray("clips") ?: error("No decoded clip frame sequences are available.")
        val results = org.json.JSONArray()
        var completed = 0
        var anyCaptionsBurned = false
        for (index in 0 until clips.length()) {
            checkCancelled(callbacks)
            val clip = clips.getJSONObject(index)
            val frames = clip.optJSONArray("frames") ?: continue
            if (frames.length() < 2) continue
            val output = File(outputDirectory, "clip-preview-${index + 1}.mp4")
            val result = encodeOne(clip, frames, segments, previewManifest.parentFile!!, output, callbacks) { frame ->
                callbacks.onProgress(
                    ((completed * 100L + frame * 100L / frames.length()) / max(1, clips.length())).toInt().coerceIn(0, 99),
                    "Encoding silent MP4 preview ${index + 1}"
                )
            }
            results.put(result)
            for (frameIndex in 0 until frames.length()) {
                val framePath = File(previewManifest.parentFile!!, frames.getJSONObject(frameIndex).optString("relativePath"))
                if (framePath.isFile) framePath.delete()
            }
            anyCaptionsBurned = anyCaptionsBurned || result.optBoolean("captionBurnIn")
            completed++
        }
        require(completed > 0) { "No clip had enough decoded frames to encode." }
        val output = File(outputDirectory, "encoded-clip-previews.json")
        output.writeText(JSONObject()
            .put("schemaVersion", 1)
            .put("method", "android-mediacodec-h264-mp4-all-source-frames-v2")
            .put("audioIncluded", false)
            .put("frameSampling", "all-decoded-source-frames")
            .put("captionBurnIn", anyCaptionsBurned)
            .put("captionMethod", "active-whisper-segment-bottom-overlay-v1")
            .put("finalExportReady", false)
            .put("clips", results).toString(), Charsets.UTF_8)
        callbacks.onProgress(100, "Silent MP4 preview encoding complete")
        return output
    }

    private fun encodeOne(
        clip: JSONObject,
        frames: org.json.JSONArray,
        transcriptSegments: org.json.JSONArray,
        root: File,
        output: File,
        callbacks: Callbacks,
        onFrame: (Int) -> Unit
    ): JSONObject {
        val firstPath = File(root, frames.getJSONObject(0).getString("relativePath"))
        val first = BitmapFactory.decodeFile(firstPath.absolutePath)
            ?: error("Could not read the first decoded preview frame.")
        val width = first.width and -2
        val height = first.height and -2
        require(width >= 16 && height >= 16) { "The crop-guided preview resolution is too small for H.264." }
        val frameRate = nominalFrameRate(frames)
        val codecInfo = findEncoder(width, height, frameRate)
        val colorFormat = codecInfo.getCapabilitiesForType(MIME).colorFormats.firstOrNull {
            it == MediaCodecInfo.CodecCapabilities.COLOR_FormatYUV420SemiPlanar ||
                it == MediaCodecInfo.CodecCapabilities.COLOR_FormatYUV420Planar
        } ?: error("This Android device has no byte-buffer H.264 YUV420 encoder.")
        val codec = MediaCodec.createByCodecName(codecInfo.name)
        val format = MediaFormat.createVideoFormat(MIME, width, height).apply {
            setInteger(MediaFormat.KEY_COLOR_FORMAT, colorFormat)
            setInteger(MediaFormat.KEY_BIT_RATE, max(500_000, width * height * 3))
            setInteger(MediaFormat.KEY_FRAME_RATE, frameRate)
            setInteger(MediaFormat.KEY_I_FRAME_INTERVAL, 2)
        }
        var muxer: MediaMuxer? = null
        var muxerStarted = false
        var trackIndex = -1
        var outputDone = false
        val info = MediaCodec.BufferInfo()
        var submitted = 0
        var captionCount = 0
        var lastPts = -1L
        try {
            output.parentFile?.mkdirs()
            if (output.exists()) check(output.delete()) { "Could not replace an earlier preview video." }
            muxer = MediaMuxer(output.absolutePath, MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4)
            codec.configure(format, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE)
            codec.start()
            for (i in 0 until frames.length()) {
                checkCancelled(callbacks)
                val item = frames.getJSONObject(i)
                val path = File(root, item.getString("relativePath"))
                val bitmap = if (i == 0) first else BitmapFactory.decodeFile(path.absolutePath)
                    ?: error("Could not decode preview frame $i.")
                val normalized = if (bitmap.width != width || bitmap.height != height)
                    Bitmap.createScaledBitmap(bitmap, width, height, true) else bitmap
                try {
                    val captioned = normalized.copy(Bitmap.Config.ARGB_8888, true)
                    try {
                        val frameTimeMs = item.optLong("timestampMs", clip.optLong("startMs"))
                        val caption = activeCaption(transcriptSegments, frameTimeMs)
                        if (caption.isNotBlank() && style != "none") {
                            if (style == "classic") drawCaption(captioned, caption)
                            else drawBoldCaption(captioned, transcriptSegments, frameTimeMs)
                        }
                        val inputIndex = waitForInput(codec, callbacks)
                        val input = codec.getInputBuffer(inputIndex) ?: error("H.264 encoder input buffer is unavailable.")
                        input.clear()
                        val bytes = bitmapToYuv(captioned, colorFormat)
                        require(bytes.size <= input.remaining()) { "H.264 encoder input buffer is too small." }
                        input.put(bytes)
                        if (caption.isNotBlank() && style != "none") captionCount++
                        val relativeUs = max(0L, (item.optLong("timestampMs") - clip.optLong("startMs")) * 1000L)
                        val pts = max(lastPts + 1L, relativeUs)
                        lastPts = pts
                        codec.queueInputBuffer(inputIndex, 0, bytes.size, pts, 0)
                        submitted++
                    } finally { captioned.recycle() }
                } finally {
                    if (normalized !== bitmap) normalized.recycle()
                    if (bitmap !== first) bitmap.recycle()
                }
                val state = drain(codec, muxer, info, callbacks, false, trackIndex, muxerStarted)
                trackIndex = state.trackIndex
                muxerStarted = state.muxerStarted
                onFrame(i + 1)
            }
            val eosIndex = waitForInput(codec, callbacks)
            codec.queueInputBuffer(eosIndex, 0, 0, lastPts + 1L, MediaCodec.BUFFER_FLAG_END_OF_STREAM)
            while (!outputDone) {
                val state = drain(codec, muxer, info, callbacks, true, trackIndex, muxerStarted)
                trackIndex = state.trackIndex
                muxerStarted = state.muxerStarted
                outputDone = state.eos
            }
        } catch (error: Exception) {
            if (output.exists()) output.delete()
            throw error
        } finally {
            try { codec.stop() } catch (_: Exception) { }
            codec.release()
            if (muxerStarted) try { muxer?.stop() } catch (_: Exception) { }
            muxer?.release()
            first.recycle()
        }
        check(submitted >= 2 && trackIndex >= 0 && output.length() > 0L) { "H.264 preview encoding produced no usable MP4." }
        return JSONObject()
            .put("candidateIndex", clip.optInt("candidateIndex"))
            .put("title", clip.optString("title"))
            .put("relativePath", output.name)
            .put("bytes", output.length())
            .put("width", width).put("height", height)
            .put("frameRate", frameRate)
            .put("frameCount", submitted)
            .put("captionedFrameCount", captionCount)
            .put("captionBurnIn", captionCount > 0)
            .put("captionMethod", "active-whisper-segment-bottom-overlay-v1")
            .put("durationMs", clip.optLong("durationMs"))
            .put("startMs", clip.optLong("startMs"))
            .put("endMs", clip.optLong("endMs"))
            .put("audioIncluded", false)
            .put("frameCount", submitted)
            .put("nominalFrameRate", frameRate)
            .put("frameSampling", "all-decoded-source-frames")
    }

    private fun nominalFrameRate(frames: org.json.JSONArray): Int {
        if (frames.length() < 2) return 30
        val intervals = ArrayList<Long>()
        val limit = minOf(frames.length() - 1, 30)
        for (index in 1..limit) {
            val previous = frames.getJSONObject(index - 1).optLong("timestampMs")
            val current = frames.getJSONObject(index).optLong("timestampMs")
            val delta = current - previous
            if (delta in 1L..250L) intervals.add(delta)
        }
        if (intervals.isEmpty()) return 30
        intervals.sort()
        val medianMs = intervals[intervals.size / 2]
        return (1000.0 / medianMs).toInt().coerceIn(1, 60)
    }

    private fun activeCaption(segments: org.json.JSONArray, timestampMs: Long): String {
        for (i in 0 until segments.length()) {
            val segment = segments.optJSONObject(i) ?: continue
            val start = segment.optLong("startMs", -1L)
            val end = segment.optLong("endMs", -1L)
            if (timestampMs >= start && timestampMs < end) {
                return segment.optString("text").trim().replace(Regex("\\s+"), " ")
            }
        }
        return ""
    }

    private fun drawCaption(bitmap: Bitmap, text: String) {
        val canvas = Canvas(bitmap)
        val scale = bitmap.width / 720f
        val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            color = Color.WHITE
            textSize = (bitmap.width * 0.052f).coerceIn(24f, 68f)
            typeface = Typeface.create("sans-serif-black", Typeface.BOLD)
            textAlign = Paint.Align.CENTER
            setShadowLayer(3f * scale, 1f * scale, 2f * scale, Color.BLACK)
        }
        val maxWidth = bitmap.width * 0.88f
        val words = text.split(Regex("\\s+")).filter { it.isNotBlank() }
        val lines = mutableListOf<String>()
        var line = ""
        for (word in words) {
            val candidate = if (line.isEmpty()) word else "$line $word"
            if (line.isNotEmpty() && paint.measureText(candidate) > maxWidth) {
                lines.add(line)
                line = word
            } else line = candidate
        }
        if (line.isNotBlank()) lines.add(line)
        val visible = lines.takeLast(2)
        if (visible.isEmpty()) return
        val lineHeight = paint.textSize * 1.22f
        val blockHeight = lineHeight * visible.size
        val centerX = bitmap.width / 2f
        val baselineStart = bitmap.height * 0.84f - (visible.size - 1) * lineHeight
        val background = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.argb(190, 0, 0, 0) }
        val bounds = RectF(
            bitmap.width * 0.045f,
            baselineStart - paint.textSize * 0.95f,
            bitmap.width * 0.955f,
            baselineStart + blockHeight * 0.38f
        )
        canvas.drawRoundRect(bounds, 12f * scale, 12f * scale, background)
        visible.forEachIndexed { index, captionLine ->
            canvas.drawText(captionLine, centerX, baselineStart + index * lineHeight, paint)
        }
    }

    // Near the top, a few words at a time, with the spoken word highlighted.
    // Word timing is estimated from word length because the transcript only times phrases.
    private fun drawBoldCaption(bitmap: Bitmap, segments: org.json.JSONArray, timestampMs: Long) {
        val segment = (0 until segments.length()).mapNotNull { segments.optJSONObject(it) }
            .firstOrNull { timestampMs >= it.optLong("startMs", -1L) && timestampMs < it.optLong("endMs", -1L) } ?: return
        val words = segment.optString("text").trim().split(Regex("\\s+")).filter { it.isNotBlank() }
        if (words.isEmpty()) return
        val start = segment.optLong("startMs")
        val at = (timestampMs - start).toDouble() / max(1L, segment.optLong("endMs") - start) * words.sumOf { it.length + 1 }
        var used = 0
        var active = words.lastIndex
        for ((index, word) in words.withIndex()) {
            used += word.length + 1
            if (at < used) { active = index; break }
        }
        val first = active / 4 * 4
        val shown = words.subList(first, minOf(words.size, first + 4))
        val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            textSize = minOf(bitmap.width * 0.085f, bitmap.height * 0.06f)
            typeface = Typeface.create("sans-serif-black", Typeface.BOLD)
            strokeJoin = Paint.Join.ROUND
            strokeWidth = textSize * 0.16f
        }
        val space = paint.measureText(" ")
        val limit = bitmap.width * 0.9f
        val lines = mutableListOf(mutableListOf<Int>())
        var lineWidth = 0f
        shown.forEachIndexed { index, word ->
            val width = paint.measureText(word)
            if (lines.last().isNotEmpty() && lineWidth + space + width > limit) {
                lines.add(mutableListOf())
                lineWidth = 0f
            }
            lineWidth += (if (lines.last().isEmpty()) 0f else space) + width
            lines.last().add(index)
        }
        val canvas = Canvas(bitmap)
        lines.forEachIndexed { row, line ->
            val total = line.map { paint.measureText(shown[it]) }.sum() + space * (line.size - 1)
            val scale = minOf(1f, limit / total)
            var x = (bitmap.width - total * scale) / 2f
            val y = bitmap.height * 0.17f + row * paint.textSize * 1.18f
            canvas.save()
            canvas.scale(scale, 1f, x, y)
            for (index in line) {
                paint.style = Paint.Style.STROKE
                paint.color = Color.BLACK
                canvas.drawText(shown[index], x, y, paint)
                paint.style = Paint.Style.FILL
                paint.color = if (first + index == active) Color.rgb(255, 226, 52) else Color.WHITE
                canvas.drawText(shown[index], x, y, paint)
                x += paint.measureText(shown[index]) + space
            }
            canvas.restore()
        }
    }

    private data class DrainState(val eos: Boolean, val trackIndex: Int, val muxerStarted: Boolean)

    private fun drain(
        codec: MediaCodec,
        muxer: MediaMuxer,
        info: MediaCodec.BufferInfo,
        callbacks: Callbacks,
        untilEos: Boolean,
        currentTrack: Int,
        isMuxerStarted: Boolean
    ): DrainState {
        var eos = false
        var trackIndex = currentTrack
        var muxerStarted = isMuxerStarted
        do {
            checkCancelled(callbacks)
            when (val index = codec.dequeueOutputBuffer(info, TIMEOUT_US)) {
                MediaCodec.INFO_TRY_AGAIN_LATER -> if (!untilEos) return DrainState(false, trackIndex, muxerStarted)
                MediaCodec.INFO_OUTPUT_FORMAT_CHANGED -> {
                    check(!muxerStarted) { "H.264 encoder changed its output format more than once." }
                    trackIndex = muxer.addTrack(codec.outputFormat)
                    muxer.start()
                    muxerStarted = true
                }
                else -> if (index >= 0) {
                    val buffer = codec.getOutputBuffer(index)
                    val codecConfig = info.flags and MediaCodec.BUFFER_FLAG_CODEC_CONFIG != 0
                    if (info.size > 0 && buffer != null && !codecConfig) {
                        check(muxerStarted && trackIndex >= 0) { "MP4 muxer is not ready for encoded samples." }
                        buffer.position(info.offset)
                        buffer.limit(info.offset + info.size)
                        muxer.writeSampleData(trackIndex, buffer, info)
                    }
                    eos = info.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM != 0
                    codec.releaseOutputBuffer(index, false)
                }
            }
        } while (untilEos && !eos)
        return DrainState(eos, trackIndex, muxerStarted)
    }

    private fun waitForInput(codec: MediaCodec, callbacks: Callbacks): Int {
        while (true) {
            checkCancelled(callbacks)
            val index = codec.dequeueInputBuffer(TIMEOUT_US)
            if (index >= 0) return index
        }
    }

    private fun findEncoder(width: Int, height: Int, frameRate: Int): MediaCodecInfo {
        return MediaCodecList(MediaCodecList.REGULAR_CODECS).codecInfos.firstOrNull { info ->
            info.isEncoder && info.supportedTypes.any { it.equals(MIME, true) } &&
                runCatching { info.getCapabilitiesForType(MIME).videoCapabilities.areSizeAndRateSupported(width, height, frameRate.toDouble()) }.getOrDefault(false)
        } ?: error("No H.264 encoder supports the crop-guided preview dimensions.")
    }

    private fun bitmapToYuv(bitmap: Bitmap, colorFormat: Int): ByteArray {
        val width = bitmap.width
        val height = bitmap.height
        val pixels = IntArray(width * height)
        bitmap.getPixels(pixels, 0, width, 0, 0, width, height)
        val output = ByteArray(width * height * 3 / 2)
        var yIndex = 0
        var uvIndex = width * height
        val planar = colorFormat == MediaCodecInfo.CodecCapabilities.COLOR_FormatYUV420Planar
        for (row in 0 until height) for (col in 0 until width) {
            val color = pixels[row * width + col]
            val r = (color shr 16) and 255
            val g = (color shr 8) and 255
            val b = color and 255
            output[yIndex++] = (((66 * r + 129 * g + 25 * b + 128) shr 8) + 16).coerceIn(0, 255).toByte()
            if (row % 2 == 0 && col % 2 == 0) {
                val u = (((-38 * r - 74 * g + 112 * b + 128) shr 8) + 128).coerceIn(0, 255).toByte()
                val v = (((112 * r - 94 * g - 18 * b + 128) shr 8) + 128).coerceIn(0, 255).toByte()
                if (planar) {
                    output[uvIndex] = u
                    output[uvIndex + width * height / 4] = v
                    uvIndex++
                } else {
                    output[uvIndex++] = u
                    output[uvIndex++] = v
                }
            }
        }
        return output
    }

    private fun checkCancelled(callbacks: Callbacks) {
        if (callbacks.isCancelled() || Thread.currentThread().isInterrupted) throw InterruptedException("MP4 preview encoding was cancelled.")
    }

    companion object {
        private const val MIME = "video/avc"
        private const val TIMEOUT_US = 10_000L
    }
}
