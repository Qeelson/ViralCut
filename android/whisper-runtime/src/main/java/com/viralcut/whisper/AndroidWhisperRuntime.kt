package com.viralcut.whisper

import org.json.JSONObject
import java.io.File
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Android-side whisper.cpp adapter core.
 *
 * The caller must pass a private managed-store model file only after the store has
 * verified its exact size and SHA-256. This class never downloads model files.
 */
class AndroidWhisperRuntime(
    private val maxThreads: Int = 2
) {
    data class Segment(val startMs: Long, val endMs: Long, val text: String)
    data class ChunkTranscript(val language: String, val segments: List<Segment>)

    private val handles = ConcurrentHashMap<String, Long>()
    private val cancelled = ConcurrentHashMap<String, AtomicBoolean>()

    init {
        require(maxThreads in 1..4) { "Android whisper thread count must be between 1 and 4." }
    }

    /** Load a verified model file from the app-private managed model store. */
    @Synchronized
    fun loadModel(modelId: String, version: String, verifiedModel: VerifiedModelFile): Boolean {
        require(modelId.isNotBlank() && version.isNotBlank())
        require(verifiedModel.modelId == modelId && verifiedModel.version == version) {
            "Verified model identity does not match the requested model version."
        }
        val verifiedModelFile = verifiedModel.file
        require(verifiedModelFile.isFile && verifiedModelFile.canRead()) {
            "Verified local model file is unavailable."
        }
        val key = key(modelId, version)
        check(!handles.containsKey(key)) { "This model version is already loaded." }
        val handle = WhisperNative.nativeCreate(verifiedModelFile.absolutePath, maxThreads)
        check(handle != 0L) { "whisper.cpp could not load the local model." }
        handles[key] = handle
        cancelled[key] = AtomicBoolean(false)
        return true
    }

    /** Begin one logical job. Reset cancellation only here, never between its chunks. */
    fun beginJob(modelId: String, version: String) {
        val key = key(modelId, version)
        check(handles.containsKey(key)) { "The requested model version is not loaded." }
        val flag = cancelled[key] ?: error("Runtime cancellation state is unavailable.")
        flag.set(false)
        handles[key]?.let { WhisperNative.nativeResetAbort(it) }
    }

    fun isCancellationRequested(modelId: String, version: String): Boolean =
        cancelled[key(modelId, version)]?.get() ?: true

    /** Accepts already-resampled 16 kHz mono float32 PCM from the extraction pipeline. */
    fun transcribeChunk(
        modelId: String,
        version: String,
        pcm16kMonoFloat: FloatArray,
        language: String = "auto",
        translateToEnglish: Boolean = false
    ): ChunkTranscript {
        require(pcm16kMonoFloat.isNotEmpty()) { "Audio chunk is empty." }
        val key = key(modelId, version)
        val handle = handles[key] ?: error("The requested model version is not loaded.")
        val cancelFlag = cancelled[key] ?: error("Runtime cancellation state is unavailable.")
        check(!cancelFlag.get()) { "Transcription was cancelled." }
        val raw = WhisperNative.nativeTranscribe(
            handle, pcm16kMonoFloat, language, translateToEnglish, maxThreads
        ) ?: error("whisper.cpp returned no result.")
        val json = JSONObject(raw)
        check(json.optString("status") == "completed") { "whisper.cpp transcription failed or was cancelled." }
        val segmentsJson = json.getJSONArray("segments")
        val segments = ArrayList<Segment>(segmentsJson.length())
        for (index in 0 until segmentsJson.length()) {
            val item = segmentsJson.getJSONObject(index)
            val start = item.getLong("startMs")
            val end = item.getLong("endMs")
            require(start >= 0L && end > start) { "whisper.cpp returned invalid segment timestamps." }
            segments += Segment(start, end, item.getString("text"))
        }
        return ChunkTranscript(json.optString("language", "und"), segments)
    }

    fun requestAbort(modelId: String, version: String) {
        val key = key(modelId, version)
        cancelled[key]?.set(true)
        handles[key]?.let { handle -> WhisperNative.nativeAbort(handle) }
    }

    @Synchronized
    fun releaseModel(modelId: String, version: String) {
        val key = key(modelId, version)
        val handle = handles.remove(key) ?: return
        cancelled.remove(key)
        WhisperNative.nativeFree(handle)
    }

    private fun key(modelId: String, version: String) = "$modelId@$version"
}
