package app.viralcut.android

import android.content.Context
import org.json.JSONObject
import java.io.File
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors

/**
 * Native Android preparation demuxes the source, decodes PCM, transcribes locally, and ranks
 * transcript-based highlights, samples source video, creates a visual crop guide, and sequentially decodes selected highlights.
 * It produces crop-guided H.264 MP4 clips and muxes source-timestamped AAC audio. Editing controls and final release packaging remain outstanding; the Android workspace exposes native clip playback and sharing.
 */
interface NativeProcessingEngine {
    fun run(jobId: String, serializedJob: String, callbacks: Callbacks)
    fun cancel(jobId: String)

    interface Callbacks {
        fun onProgress(percent: Int, stage: String)
        fun onCheckpoint(checkpointJson: String, stage: String, percent: Int)
        fun onOutputsReady(message: String)
        fun onCompleted()
        fun onFailed(message: String)
    }
}

private class AndroidDemuxProcessingEngine(context: Context) : NativeProcessingEngine {
    private val appContext = context.applicationContext
    private val executor = Executors.newSingleThreadExecutor()
    private val cancelled = ConcurrentHashMap.newKeySet<String>()

    override fun run(jobId: String, serializedJob: String, callbacks: NativeProcessingEngine.Callbacks) {
        executor.execute {
            try {
                require(jobId.matches(Regex("^[A-Za-z0-9_-]{1,128}$"))) { "Invalid processing job id." }
                val job = JSONObject(serializedJob)
                val sourceId = job.optString("sourceId")
                require(sourceId.matches(Regex("^[a-fA-F0-9]{64}$"))) {
                    "This job must include the SHA-256 sourceId returned by Android video import."
                }
                val source = NativeSourceStore(appContext).findBySourceId(sourceId)
                    ?: error("The imported source is not present in this app's private storage. Import the video again.")
                val outputRoot = File(appContext.filesDir, "processing-jobs/$jobId")
                check(outputRoot.exists() || outputRoot.mkdirs()) { "Could not create the job workspace." }
                val result = NativeMediaDemuxer().demux(source, outputRoot, object : NativeMediaDemuxer.Callbacks {
                    override fun onProgress(percent: Int, stage: String) {
                        if (cancelled.contains(jobId)) throw InterruptedException("Processing was cancelled.")
                        callbacks.onProgress(percent, stage)
                    }
                    override fun isCancelled(): Boolean = cancelled.contains(jobId) || Thread.currentThread().isInterrupted
                })
                val audio = NativeAudioDecoder().decode(source, result.outputDirectory, object : NativeAudioDecoder.Callbacks {
                    override fun onProgress(percent: Int, stage: String) {
                        if (cancelled.contains(jobId)) throw InterruptedException("Audio decoding was cancelled.")
                        callbacks.onProgress(percent, stage)
                    }
                    override fun isCancelled(): Boolean = cancelled.contains(jobId) || Thread.currentThread().isInterrupted
                })
                val transcriptFile = NativeWhisperRunner(appContext).transcribeWav(
                    audio.pcmFile,
                    result.outputDirectory,
                    job.optString("language", "auto"),
                    object : NativeWhisperRunner.Callbacks {
                        override fun onProgress(percent: Int, stage: String) {
                            if (cancelled.contains(jobId)) throw InterruptedException("Whisper transcription was cancelled.")
                            callbacks.onProgress(percent, stage)
                        }
                        override fun isCancelled(): Boolean = cancelled.contains(jobId) || Thread.currentThread().isInterrupted
                    }
                )
                val highlightsFile = NativeHighlightAnalyzer().analyze(
                    transcriptFile,
                    result.outputDirectory,
                    job.optJSONObject("goals") ?: JSONObject()
                )
                val highlightSummary = JSONObject(highlightsFile.readText(Charsets.UTF_8))
                val videoAnalysisFile = NativeVideoFrameAnalyzer().analyze(
                    source,
                    result.outputDirectory,
                    job.optJSONObject("goals")?.optString("aspectRatio", "9:16") ?: "9:16",
                    object : NativeVideoFrameAnalyzer.Callbacks {
                        override fun onProgress(percent: Int, stage: String) {
                            if (cancelled.contains(jobId)) throw InterruptedException("Video frame analysis was cancelled.")
                            callbacks.onProgress(percent, stage)
                        }
                        override fun isCancelled(): Boolean = cancelled.contains(jobId) || Thread.currentThread().isInterrupted
                    }
                )
                val videoSummary = JSONObject(videoAnalysisFile.readText(Charsets.UTF_8))
                val clipPreviewFile = NativeClipFrameSampler().sample(
                    source,
                    highlightsFile,
                    videoAnalysisFile,
                    result.outputDirectory,
                    fitWhole = job.optJSONObject("goals")?.optString("layout") == "fit",
                    callbacks = object : NativeClipFrameSampler.Callbacks {
                        override fun onProgress(percent: Int, stage: String) {
                            if (cancelled.contains(jobId)) throw InterruptedException("Clip preview sampling was cancelled.")
                            callbacks.onProgress(percent, stage)
                        }
                        override fun isCancelled(): Boolean = cancelled.contains(jobId) || Thread.currentThread().isInterrupted
                    }
                )
                val clipPreviewSummary = JSONObject(clipPreviewFile.readText(Charsets.UTF_8))
                val encodedPreviewFile = NativeClipVideoEncoder().encodeAll(
                    clipPreviewFile,
                    transcriptFile,
                    result.outputDirectory,
                    object : NativeClipVideoEncoder.Callbacks {
                        override fun onProgress(percent: Int, stage: String) {
                            if (cancelled.contains(jobId)) throw InterruptedException("MP4 preview encoding was cancelled.")
                            callbacks.onProgress(percent, stage)
                        }
                        override fun isCancelled(): Boolean = cancelled.contains(jobId) || Thread.currentThread().isInterrupted
                    },
                    job.optJSONObject("goals")?.optString("captionStyle", "auto") ?: "auto",
                    (job.optJSONObject("goals")?.optString("styleSeed") ?: "").ifBlank { jobId }
                )
                val encodedPreviewSummary = JSONObject(encodedPreviewFile.readText(Charsets.UTF_8))
                val finalClipsFile = NativeClipAudioMuxer().muxAll(
                    encodedPreviewFile,
                    audio.pcmFile,
                    result.outputDirectory,
                    object : NativeClipAudioMuxer.Callbacks {
                        override fun onProgress(percent: Int, stage: String) {
                            if (cancelled.contains(jobId)) throw InterruptedException("AAC audio muxing was cancelled.")
                            callbacks.onProgress(percent, stage)
                        }
                        override fun isCancelled(): Boolean = cancelled.contains(jobId) || Thread.currentThread().isInterrupted
                    }
                )
                val finalClipsSummary = JSONObject(finalClipsFile.readText(Charsets.UTF_8))
                val checkpoint = JSONObject()
                    .put("schemaVersion", 7)
                    .put("stage", "native-all-source-frames-aac-mp4-clips-ready")
                    .put("sourceId", sourceId)
                    .put("outputDirectory", result.outputDirectory.absolutePath)
                    .put("indexFile", result.indexFile.absolutePath)
                    .put("packetCount", result.packetCount)
                    .put("packetBytes", result.byteCount)
                    .put("trackCount", result.tracks.size)
                    .put("audioPcmFile", audio.pcmFile.absolutePath)
                    .put("audioSampleRate", audio.sampleRate)
                    .put("audioChannels", audio.channelCount)
                    .put("audioFrames", audio.frames)
                    .put("audioDurationUs", audio.durationUs)
                    .put("audioPcmBytes", audio.pcmBytes)
                    .put("transcriptFile", transcriptFile.absolutePath)
                    .put("highlightsFile", highlightsFile.absolutePath)
                    .put("candidateCount", highlightSummary.optInt("candidateCount"))
                    .put("selectedCount", highlightSummary.optInt("selectedCount"))
                    .put("videoAnalysisFile", videoAnalysisFile.absolutePath)
                    .put("videoFrameCount", videoSummary.optInt("frameCount"))
                    .put("sourceWidth", videoSummary.optInt("sourceWidth"))
                    .put("sourceHeight", videoSummary.optInt("sourceHeight"))
                    .put("reframeGuideFrames", videoSummary.optJSONObject("reframePlan")?.optJSONArray("frames")?.length() ?: 0)
                    .put("clipPreviewFile", clipPreviewFile.absolutePath)
                    .put("clipPreviewFrameCount", clipPreviewSummary.optInt("totalSavedFrameCount"))
                    .put("clipPreviewCount", clipPreviewSummary.optJSONArray("clips")?.length() ?: 0)
                    .put("clipPreviewCropGuideApplied", clipPreviewSummary.optBoolean("cropGuideAppliedToPreviewFrames"))
                    .put("continuousVideoDecode", clipPreviewSummary.optBoolean("continuousVideoDecode"))
                    .put("allClipFramesDecoded", clipPreviewSummary.optBoolean("allFramesDecoded"))
                    .put("decodedVideoFrameCount", clipPreviewSummary.optLong("totalDecodedFrameCount"))
                    .put("savedPreviewFrameCount", clipPreviewSummary.optInt("totalSavedFrameCount"))
                    .put("previewFrameSampling", "all-decoded-source-frames")
                    .put("encodedPreviewManifest", encodedPreviewFile.absolutePath)
                    .put("encodedPreviewCount", encodedPreviewSummary.optJSONArray("clips")?.length() ?: 0)
                    .put("encodedPreviewAudioIncluded", encodedPreviewSummary.optBoolean("audioIncluded"))
                    .put("encodedPreviewCaptionBurnIn", encodedPreviewSummary.optBoolean("captionBurnIn"))
                    .put("encodedPreviewFinalExportReady", encodedPreviewSummary.optBoolean("finalExportReady"))
                    .put("finalClipsManifest", finalClipsFile.absolutePath)
                    .put("finalClipCount", finalClipsSummary.optJSONArray("clips")?.length() ?: 0)
                    .put("finalClipAudioIncluded", finalClipsSummary.optBoolean("audioIncluded"))
                    .put("finalClipVideoCodec", finalClipsSummary.optString("videoCodec"))
                    .put("finalClipAudioCodec", finalClipsSummary.optString("audioCodec"))
                    .put("clipsReady", true)
                    .put("finalExportReady", false)
                callbacks.onCheckpoint(checkpoint.toString(), "Captioned H.264 MP4 clips with synchronized AAC audio ready", 100)
                callbacks.onOutputsReady("Playable MP4 clips with synchronized original audio and timestamped captions are ready. The native clip library is available in Android job history. Full editing controls and device verification remain outstanding.")
            } catch (error: InterruptedException) {
                callbacks.onFailed("Native media preparation was cancelled.")
            } catch (error: Exception) {
                callbacks.onFailed(error.message ?: "Native media preparation failed.")
            } finally {
                cancelled.remove(jobId)
            }
        }
    }

    override fun cancel(jobId: String) {
        cancelled.add(jobId)
    }
}

object NativeProcessingEngineProvider {
    fun isAvailable(): Boolean = true
    fun create(context: Context): NativeProcessingEngine = AndroidDemuxProcessingEngine(context)
}
