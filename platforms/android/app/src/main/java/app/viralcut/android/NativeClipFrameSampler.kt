package app.viralcut.android

import android.graphics.Bitmap
import android.media.MediaMetadataRetriever
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import kotlin.math.ceil
import kotlin.math.max
import kotlin.math.min

/**
 * Decodes representative frames inside each ranked highlight for native clip previews.
 * This deliberately does not claim to produce a continuous decoded video or an export.
 */
internal class NativeClipFrameSampler {
    interface Callbacks {
        fun onProgress(percent: Int, stage: String)
        fun isCancelled(): Boolean
    }

    fun sample(
        source: File,
        highlightsFile: File,
        videoAnalysisFile: File,
        outputDirectory: File,
        callbacks: Callbacks
    ): File {
        require(source.isFile && source.length() > 0L) { "The local source video is unavailable for clip preview sampling." }
        val highlights = JSONObject(highlightsFile.readText(Charsets.UTF_8))
        val candidates = highlights.optJSONArray("candidates") ?: JSONArray()
        require(candidates.length() > 0) { "No selected highlight candidates are available for preview sampling." }
        val videoAnalysis = JSONObject(videoAnalysisFile.readText(Charsets.UTF_8))
        val reframeFrames = videoAnalysis.optJSONObject("reframePlan")?.optJSONArray("frames") ?: JSONArray()
        require(reframeFrames.length() > 0) { "A visual crop guide is required before clip previews can be generated." }

        val previewRoot = File(outputDirectory, "clip-previews")
        if (previewRoot.exists()) check(previewRoot.deleteRecursively()) { "Could not clear old clip preview frames." }
        check(previewRoot.mkdirs()) { "Could not create the clip preview workspace." }

        val retriever = MediaMetadataRetriever()
        val clips = JSONArray()
        var totalFrames = 0
        try {
            retriever.setDataSource(source.absolutePath)
            for (clipIndex in 0 until candidates.length()) {
                if (callbacks.isCancelled()) throw InterruptedException("Clip preview sampling was cancelled.")
                val candidate = candidates.optJSONObject(clipIndex) ?: continue
                val startMs = candidate.optLong("startMs", -1L)
                val endMs = candidate.optLong("endMs", -1L)
                if (startMs < 0L || endMs <= startMs) continue

                val durationMs = endMs - startMs
                val intervalMs = max(MIN_INTERVAL_MS, ceil(durationMs.toDouble() / (MAX_FRAMES_PER_CLIP - 1)).toLong())
                val expectedFrames = min(MAX_FRAMES_PER_CLIP, (durationMs / intervalMs + 1L).toInt())
                val clipDirectory = File(previewRoot, "clip-${clipIndex + 1}")
                check(clipDirectory.mkdirs()) { "Could not create a clip preview directory." }
                val frames = JSONArray()
                var saved = 0

                for (frameIndex in 0 until expectedFrames) {
                    if (callbacks.isCancelled()) throw InterruptedException("Clip preview sampling was cancelled.")
                    val timestampMs = min(endMs, startMs + frameIndex * intervalMs)
                    val bitmap = retriever.getFrameAtTime(timestampMs * 1000L, MediaMetadataRetriever.OPTION_CLOSEST)
                        ?: continue
                    var cropped: Bitmap? = null
                    try {
                        val guide = nearestGuide(reframeFrames, timestampMs)
                        val left = (guide.optDouble("x", 0.0) * bitmap.width).toInt().coerceIn(0, bitmap.width - 1)
                        val top = (guide.optDouble("y", 0.0) * bitmap.height).toInt().coerceIn(0, bitmap.height - 1)
                        val cropWidth = (guide.optDouble("width", 1.0) * bitmap.width).toInt().coerceIn(1, bitmap.width - left)
                        val cropHeight = (guide.optDouble("height", 1.0) * bitmap.height).toInt().coerceIn(1, bitmap.height - top)
                        cropped = Bitmap.createBitmap(bitmap, left, top, cropWidth, cropHeight)
                        val frameFile = File(clipDirectory, "frame-${frameIndex.toString().padStart(4, '0')}.jpg")
                        FileOutputStream(frameFile).use { stream ->
                            check(cropped.compress(Bitmap.CompressFormat.JPEG, JPEG_QUALITY, stream)) {
                                "Could not encode a crop-guided clip preview frame."
                            }
                            stream.fd.sync()
                        }
                        frames.put(JSONObject()
                            .put("timestampMs", timestampMs)
                            .put("relativePath", "clip-previews/clip-${clipIndex + 1}/${frameFile.name}")
                            .put("bytes", frameFile.length())
                            .put("crop", JSONObject().put("x", left).put("y", top)
                                .put("width", cropWidth).put("height", cropHeight))
                            .put("cropGuideTimestampMs", guide.optLong("timestampMs")))
                        saved++
                        totalFrames++
                    } finally {
                        if (cropped != null && cropped !== bitmap) cropped.recycle()
                        bitmap.recycle()
                    }
                    val progress = ((clipIndex * 100L + (frameIndex + 1L) * 100L / max(1, expectedFrames)) /
                        max(1, candidates.length())).toInt().coerceIn(0, 99)
                    callbacks.onProgress(progress, "Sampling preview frames for clip ${clipIndex + 1}")
                }

                clips.put(JSONObject()
                    .put("candidateIndex", clipIndex)
                    .put("title", candidate.optString("title", "Suggested clip"))
                    .put("startMs", startMs)
                    .put("endMs", endMs)
                    .put("durationMs", durationMs)
                    .put("frameIntervalMs", intervalMs)
                    .put("frameCount", saved)
                    .put("frames", frames))
            }
        } finally {
            retriever.release()
        }

        require(totalFrames > 0) { "Android could not decode preview frames from the selected highlights." }
        val result = JSONObject()
            .put("schemaVersion", 1)
            .put("method", "android-media-metadata-retriever-clip-preview-sampling-v1")
            .put("continuousVideoDecode", false)
            .put("cropGuideAppliedToPreviewFrames", true)
            .put("videoExportReady", false)
            .put("totalFrameCount", totalFrames)
            .put("clips", clips)
        val output = File(outputDirectory, "clip-previews.json")
        output.writeText(result.toString(), Charsets.UTF_8)
        callbacks.onProgress(100, "Clip preview frame sampling complete")
        return output
    }

    private fun nearestGuide(frames: JSONArray, timestampMs: Long): JSONObject {
        var nearest = frames.getJSONObject(0)
        var distance = kotlin.math.abs(nearest.optLong("timestampMs") - timestampMs)
        for (index in 1 until frames.length()) {
            val candidate = frames.getJSONObject(index)
            val nextDistance = kotlin.math.abs(candidate.optLong("timestampMs") - timestampMs)
            if (nextDistance < distance) {
                nearest = candidate
                distance = nextDistance
            }
        }
        return nearest
    }

    companion object {
        private const val MIN_INTERVAL_MS = 500L
        private const val MAX_FRAMES_PER_CLIP = 120
        private const val JPEG_QUALITY = 78
    }
}
