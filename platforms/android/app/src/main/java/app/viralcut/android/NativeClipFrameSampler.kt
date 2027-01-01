package app.viralcut.android

import android.graphics.Bitmap
import android.graphics.ImageFormat
import android.media.Image
import android.media.MediaCodec
import android.media.MediaExtractor
import android.media.MediaFormat
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min

/**
 * Sequentially decodes every compressed video sample in each highlight interval.
 * Every decoded frame is persisted after applying the time-matched crop guide. The encoder uses source presentation timestamps.
 * This is a decoded frame sequence, not a muxed video export.
 */
internal class NativeClipFrameSampler {
    private var fitWhole = false
    // Face position in the upright source frame, as 0..1 values. Negative means none seen yet.
    private var faceX = -1f
    private var faceY = 0f
    private var eyes = 0f
    private var lastFaceMs = Long.MIN_VALUE
    private var missed = 0

    interface Callbacks {
        fun onProgress(percent: Int, stage: String)
        fun isCancelled(): Boolean
    }

    fun sample(
        source: File,
        highlightsFile: File,
        videoAnalysisFile: File,
        outputDirectory: File,
        fitWhole: Boolean = false,
        callbacks: Callbacks
    ): File {
        this.fitWhole = fitWhole
        require(source.isFile && source.length() > 0L) { "The local source video is unavailable for clip decoding." }
        val candidates = JSONObject(highlightsFile.readText(Charsets.UTF_8))
            .optJSONArray("candidates") ?: JSONArray()
        require(candidates.length() > 0) { "No selected highlight candidates are available for decoding." }
        val reframeFrames = JSONObject(videoAnalysisFile.readText(Charsets.UTF_8))
            .optJSONObject("reframePlan")?.optJSONArray("frames") ?: JSONArray()
        require(reframeFrames.length() > 0) { "A visual crop guide is required before clip decoding." }

        val previewRoot = File(outputDirectory, "clip-previews")
        if (previewRoot.exists()) check(previewRoot.deleteRecursively()) { "Could not clear old decoded frames." }
        check(previewRoot.mkdirs()) { "Could not create the decoded frame workspace." }

        val clips = JSONArray()
        var totalFrames = 0
        var totalDecoded = 0L
        for (clipIndex in 0 until candidates.length()) {
            checkCancelled(callbacks)
            val candidate = candidates.optJSONObject(clipIndex) ?: continue
            val startMs = candidate.optLong("startMs", -1L)
            val endMs = candidate.optLong("endMs", -1L)
            if (startMs < 0L || endMs <= startMs) continue

            val clipDir = File(previewRoot, "clip-${clipIndex + 1}")
            check(clipDir.mkdirs()) { "Could not create a decoded clip directory." }
            val frames = JSONArray()
            val decoded = decodeClip(source, startMs, endMs, clipDir, reframeFrames, frames, callbacks) { decodedSoFar ->
                callbacks.onProgress(
                    ((clipIndex * 100L + decodedSoFar * 100L / max(1L, (endMs - startMs) * 30L / 1000L)) /
                        max(1, candidates.length())).toInt().coerceIn(0, 99),
                    "Decoding clip ${clipIndex + 1} video frames"
                )
            }
            totalDecoded += decoded
            totalFrames += frames.length()
            clips.put(JSONObject()
                .put("candidateIndex", clipIndex)
                .put("title", candidate.optString("title", "Suggested clip"))
                .put("startMs", startMs)
                .put("endMs", endMs)
                .put("durationMs", endMs - startMs)
                .put("decodedFrameCount", decoded)
                .put("savedFrameCount", frames.length())
                .put("frames", frames))
        }
        require(totalFrames > 0) { "Android did not produce any crop-guided decoded preview frames." }
        val result = JSONObject()
            .put("schemaVersion", 2)
            .put("method", "android-mediacodec-sequential-full-frame-crop-guided-sequence-v2")
            .put("continuousVideoDecode", true)
            .put("allFramesDecoded", true)
            .put("cropGuideAppliedToPreviewFrames", true)
            .put("videoExportReady", false)
            .put("totalDecodedFrameCount", totalDecoded)
            .put("totalSavedFrameCount", totalFrames)
            .put("clips", clips)
        val output = File(outputDirectory, "clip-previews.json")
        output.writeText(result.toString(), Charsets.UTF_8)
        callbacks.onProgress(100, "Full-frame-rate clip decoding complete")
        return output
    }

    private fun decodeClip(
        source: File,
        startMs: Long,
        endMs: Long,
        clipDir: File,
        guides: JSONArray,
        savedFrames: JSONArray,
        callbacks: Callbacks,
        onDecoded: (Long) -> Unit
    ): Long {
        val extractor = MediaExtractor()
        var decoder: MediaCodec? = null
        var decodedFrames = 0L
        var inputDone = false
        var outputDone = false
        var savedIndex = 0
        var lastSavedUs = -1L
        faceX = -1f
        lastFaceMs = Long.MIN_VALUE
        missed = 0
        try {
            extractor.setDataSource(source.absolutePath)
            var track = -1
            var format: MediaFormat? = null
            for (i in 0 until extractor.trackCount) {
                val candidate = extractor.getTrackFormat(i)
                val mime = candidate.getString(MediaFormat.KEY_MIME) ?: continue
                if (mime.startsWith("video/")) { track = i; format = candidate; break }
            }
            require(track >= 0 && format != null) { "The imported source has no decodable video track." }
            extractor.selectTrack(track)
            // Decoder images ignore the container rotation used by portrait phone videos.
            val retriever = android.media.MediaMetadataRetriever()
            val rotation = try {
                retriever.setDataSource(source.absolutePath)
                retriever.extractMetadata(android.media.MediaMetadataRetriever.METADATA_KEY_VIDEO_ROTATION)?.toIntOrNull() ?: 0
            } finally { retriever.release() }
            extractor.seekTo(startMs * 1000L, MediaExtractor.SEEK_TO_PREVIOUS_SYNC)
            val mime = format.getString(MediaFormat.KEY_MIME)!!
            decoder = MediaCodec.createDecoderByType(mime)
            decoder.configure(format, null, null, 0)
            decoder.start()
            val info = MediaCodec.BufferInfo()
            while (!outputDone) {
                checkCancelled(callbacks)
                if (!inputDone) {
                    val inputIndex = decoder.dequeueInputBuffer(TIMEOUT_US)
                    if (inputIndex >= 0) {
                        val input = decoder.getInputBuffer(inputIndex)!!
                        val sampleSize = extractor.readSampleData(input, 0)
                        val pts = if (sampleSize >= 0) extractor.sampleTime else -1L
                        if (sampleSize < 0 || pts > endMs * 1000L) {
                            decoder.queueInputBuffer(inputIndex, 0, 0, 0L, MediaCodec.BUFFER_FLAG_END_OF_STREAM)
                            inputDone = true
                        } else {
                            decoder.queueInputBuffer(inputIndex, 0, sampleSize, pts, extractor.sampleFlags)
                            extractor.advance()
                        }
                    }
                }
                when (val outputIndex = decoder.dequeueOutputBuffer(info, TIMEOUT_US)) {
                    MediaCodec.INFO_TRY_AGAIN_LATER -> Unit
                    MediaCodec.INFO_OUTPUT_FORMAT_CHANGED -> Unit
                    else -> if (outputIndex >= 0) {
                        if (info.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM != 0) outputDone = true
                        if (info.size > 0 && info.presentationTimeUs in (startMs * 1000L)..(endMs * 1000L) &&
                            (lastSavedUs < 0L || info.presentationTimeUs - lastSavedUs >= MIN_FRAME_GAP_US)
                        ) {
                            lastSavedUs = info.presentationTimeUs
                            val image = decoder.getOutputImage(outputIndex)
                            if (image != null) {
                                try {
                                    decodedFrames++
                                    run {
                                        val bitmap = upright(imageToBitmap(image), rotation)
                                        try {
                                            val timestampMs = info.presentationTimeUs / 1000L
                                            val guide = nearestGuide(guides, timestampMs)
                                            findFace(bitmap, timestampMs)
                                            val crop = if (fitWhole) fitFrame(bitmap, guide) else cropFrame(bitmap, guide)
                                            try {
                                                val frameFile = File(clipDir, "frame-${savedIndex.toString().padStart(5, '0')}.jpg")
                                                FileOutputStream(frameFile).use { stream ->
                                                    check(crop.bitmap.compress(Bitmap.CompressFormat.JPEG, JPEG_QUALITY, stream)) {
                                                        "Could not encode a decoded preview frame."
                                                    }
                                                }
                                                savedFrames.put(JSONObject()
                                                    .put("fitted", fitWhole)
                                                    .put("face", faceIn(bitmap, crop))
                                                    .put("timestampMs", timestampMs)
                                                    .put("relativePath", "clip-previews/${clipDir.name}/${frameFile.name}")
                                                    .put("bytes", frameFile.length())
                                                    .put("crop", JSONObject().put("x", crop.left).put("y", crop.top)
                                                        .put("width", crop.width).put("height", crop.height))
                                                    .put("cropGuideTimestampMs", guide.optLong("timestampMs")))
                                                savedIndex++
                                            } finally { crop.bitmap.recycle() }
                                        } finally { bitmap.recycle() }
                                    }
                                } finally { image.close() }
                            }
                            onDecoded(decodedFrames)
                        }
                        decoder.releaseOutputBuffer(outputIndex, false)
                    }
                }
            }
        } finally {
            try { decoder?.stop() } catch (_: Exception) { }
            decoder?.release()
            extractor.release()
        }
        return decodedFrames
    }

    private fun upright(bitmap: Bitmap, rotation: Int): Bitmap {
        if (rotation % 360 == 0) return bitmap
        val matrix = android.graphics.Matrix().apply { postRotate(rotation.toFloat()) }
        val rotated = Bitmap.createBitmap(bitmap, 0, 0, bitmap.width, bitmap.height, matrix, true)
        bitmap.recycle()
        return rotated
    }

    private data class CropResult(val bitmap: Bitmap, val left: Int, val top: Int, val width: Int, val height: Int)

    private fun cropFrame(bitmap: Bitmap, guide: JSONObject): CropResult {
        var left = (guide.optDouble("x", 0.0) * bitmap.width).toInt().coerceIn(0, bitmap.width - 1)
        val top = (guide.optDouble("y", 0.0) * bitmap.height).toInt().coerceIn(0, bitmap.height - 1)
        val width = (guide.optDouble("width", 1.0) * bitmap.width).toInt().coerceIn(1, bitmap.width - left)
        val height = (guide.optDouble("height", 1.0) * bitmap.height).toInt().coerceIn(1, bitmap.height - top)
        // Follow the face when the frame is narrower than the video.
        if (faceX >= 0f && width < bitmap.width) {
            left = (faceX * bitmap.width - width / 2f).toInt().coerceIn(0, bitmap.width - width)
        }
        return CropResult(Bitmap.createBitmap(bitmap, left, top, width, height), left, top, width, height)
    }

    // The whole picture over a blurred copy, so text in the original video is not sliced.
    private fun fitFrame(bitmap: Bitmap, guide: JSONObject): CropResult {
        val width = (guide.optDouble("width", 1.0) * bitmap.width).toInt().coerceIn(2, bitmap.width)
        val height = (guide.optDouble("height", 1.0) * bitmap.height).toInt().coerceIn(2, bitmap.height)
        val output = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
        val canvas = android.graphics.Canvas(output)
        val paint = android.graphics.Paint(android.graphics.Paint.FILTER_BITMAP_FLAG)
        val cover = maxOf(width.toFloat() / bitmap.width, height.toFloat() / bitmap.height)
        val small = Bitmap.createScaledBitmap(bitmap, maxOf(2, bitmap.width / 24), maxOf(2, bitmap.height / 24), true)
        canvas.drawBitmap(small, null, android.graphics.RectF(
            (width - bitmap.width * cover) / 2, (height - bitmap.height * cover) / 2,
            (width + bitmap.width * cover) / 2, (height + bitmap.height * cover) / 2), paint)
        small.recycle()
        canvas.drawColor(android.graphics.Color.argb(90, 0, 0, 0))
        val fit = minOf(width.toFloat() / bitmap.width, height.toFloat() / bitmap.height)
        canvas.drawBitmap(bitmap, null, android.graphics.RectF(
            (width - bitmap.width * fit) / 2, (height - bitmap.height * fit) / 2,
            (width + bitmap.width * fit) / 2, (height + bitmap.height * fit) / 2), paint)
        return CropResult(output, 0, 0, width, height)
    }

    // Uses the detector built into Android, checked a few times a second and smoothed.
    private fun findFace(bitmap: Bitmap, timestampMs: Long) {
        if (lastFaceMs != Long.MIN_VALUE && timestampMs - lastFaceMs < FACE_INTERVAL_MS) return
        lastFaceMs = timestampMs
        val width = 480
        val height = maxOf(2, bitmap.height * width / bitmap.width)
        val scaled = Bitmap.createScaledBitmap(bitmap, width, height, true)
        val small = scaled.copy(Bitmap.Config.RGB_565, false)
        val found = arrayOfNulls<android.media.FaceDetector.Face>(3)
        val count = android.media.FaceDetector(width, height, found.size).findFaces(small, found)
        small.recycle()
        if (scaled !== bitmap) scaled.recycle()
        val faces = found.take(count).filterNotNull().filter { it.confidence() >= 0.4f }
        val point = android.graphics.PointF()
        // Stay with the same person; otherwise take the largest face.
        val face = faces.minByOrNull {
            it.getMidPoint(point)
            if (faceX < 0f) -it.eyesDistance() else abs(point.x / width - faceX)
        }
        if (face == null) {
            if (++missed > 6) faceX = -1f
            return
        }
        missed = 0
        face.getMidPoint(point)
        val x = point.x / width
        faceX = if (faceX < 0f || abs(x - faceX) > 0.25f) x
            else if (abs(x - faceX) > 0.03f) faceX + (x - faceX) * 0.5f else faceX
        faceY = point.y / height
        eyes = face.eyesDistance() / width
    }

    private fun faceIn(bitmap: Bitmap, crop: CropResult): Any {
        if (faceX < 0f || fitWhole) return JSONObject.NULL
        val x = faceX * bitmap.width - crop.left
        val y = faceY * bitmap.height - crop.top
        val size = eyes * bitmap.width
        return JSONObject()
            .put("left", ((x - size * 1.2f) / crop.width).toDouble())
            .put("right", ((x + size * 1.2f) / crop.width).toDouble())
            .put("top", ((y - size * 1.4f) / crop.height).toDouble())
            .put("bottom", ((y + size * 1.8f) / crop.height).toDouble())
    }

    private fun imageToBitmap(image: Image): Bitmap {
        require(image.format == ImageFormat.YUV_420_888) { "Unsupported decoder image format: ${image.format}." }
        // Large frames are sampled down (longest side 1280) and planes are copied in one go, for speed.
        val scale = minOf(1f, MAX_SIDE.toFloat() / maxOf(image.width, image.height))
        val width = (image.width * scale).toInt()
        val height = (image.height * scale).toInt()
        fun bytes(plane: Image.Plane) = ByteArray(plane.buffer.remaining()).also { plane.buffer.duplicate().get(it) }
        val yPlane = image.planes[0]
        val uPlane = image.planes[1]
        val vPlane = image.planes[2]
        val yData = bytes(yPlane)
        val uData = bytes(uPlane)
        val vData = bytes(vPlane)
        val columns = IntArray(width) { it * image.width / width }
        val pixels = IntArray(width * height)
        for (row in 0 until height) {
            val sourceRow = row * image.height / height
            val yStart = sourceRow * yPlane.rowStride
            val uStart = (sourceRow / 2) * uPlane.rowStride
            val vStart = (sourceRow / 2) * vPlane.rowStride
            for (col in 0 until width) {
                val sourceCol = columns[col]
                val y = yData[yStart + sourceCol].toInt() and 0xff
                val u = (uData[uStart + (sourceCol / 2) * uPlane.pixelStride].toInt() and 0xff) - 128
                val v = (vData[vStart + (sourceCol / 2) * vPlane.pixelStride].toInt() and 0xff) - 128
                val c = max(0, y - 16)
                val red = ((298 * c + 409 * v + 128) shr 8).coerceIn(0, 255)
                val green = ((298 * c - 100 * u - 208 * v + 128) shr 8).coerceIn(0, 255)
                val blue = ((298 * c + 516 * u + 128) shr 8).coerceIn(0, 255)
                pixels[row * width + col] = (0xff shl 24) or (red shl 16) or (green shl 8) or blue
            }
        }
        return Bitmap.createBitmap(pixels, width, height, Bitmap.Config.ARGB_8888)
    }

    private fun nearestGuide(frames: JSONArray, timestampMs: Long): JSONObject {
        var nearest = frames.getJSONObject(0)
        var distance = abs(nearest.optLong("timestampMs") - timestampMs)
        for (index in 1 until frames.length()) {
            val candidate = frames.getJSONObject(index)
            val next = abs(candidate.optLong("timestampMs") - timestampMs)
            if (next < distance) { nearest = candidate; distance = next }
        }
        return nearest
    }

    private fun checkCancelled(callbacks: Callbacks) {
        if (callbacks.isCancelled() || Thread.currentThread().isInterrupted) {
            throw InterruptedException("Continuous clip decoding was cancelled.")
        }
    }

    companion object {
        private const val JPEG_QUALITY = 82
        private const val FACE_INTERVAL_MS = 400L
        private const val MAX_SIDE = 1280
        private const val MIN_FRAME_GAP_US = 31_000L
        private const val TIMEOUT_US = 10_000L
    }
}
