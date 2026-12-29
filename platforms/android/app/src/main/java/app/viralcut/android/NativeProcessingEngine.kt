package app.viralcut.android

import android.content.Context
import org.json.JSONObject
import java.io.File
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors

/**
 * Native Android preparation demuxes the source, decodes PCM, transcribes locally, and ranks
 * transcript-based highlight candidates. It pauses before video decoding/reframing and rendering.
 */
interface NativeProcessingEngine {
    fun run(jobId: String, serializedJob: String, callbacks: Callbacks)
    fun cancel(jobId: String)

    interface Callbacks {
        fun onProgress(percent: Int, stage: String)
        fun onCheckpoint(checkpointJson: String, stage: String, percent: Int)
        fun onPaused(message: String)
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
                val checkpoint = JSONObject()
                    .put("schemaVersion", 4)
                    .put("stage", "native-highlights-ready")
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
                callbacks.onCheckpoint(checkpoint.toString(), "Local highlight analysis completed", 100)
                callbacks.onPaused("Local transcription and highlight suggestions are ready. Native video decoding, reframing and clip rendering are not yet integrated.")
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
