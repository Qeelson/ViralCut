package com.viralcut.whisper

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Concrete orchestration layer for the Android Application's
 * AndroidTranscriptionJobHost implementation.
 *
 * The host app supplies its existing local audio and transcript artifact stores.
 * All persisted references are opaque IDs; this class never accepts arbitrary paths or URLs.
 */
interface AndroidTranscriptionAudioSource {
    /** Confirm the source fingerprint and every referenced chunk still match the extraction plan. */
    fun validateSourceFingerprint(sourceFingerprint: String, orderedAudioReferences: List<String>): Boolean

    /** Resolve one previously extracted local audio artifact as 16 kHz mono float32 PCM. */
    fun readPcm16kMonoFloat(opaqueReference: String): FloatArray
}

interface AndroidVerifiedModelResolver {
    /** Resolve from the host's trusted installed-model inventory, not values copied from a job payload. */
    fun resolveVerifiedModel(modelId: String, version: String, expectedSha256: String): VerifiedModelFile
}

interface AndroidTranscriptArtifactStore {
    /** Durably write, flush and register one chunk transcript, returning an opaque reference. */
    fun writeChunkTranscript(jobId: String, chunkIndex: Int, transcript: JSONObject): String

    /** Confirm an opaque chunk transcript reference still resolves to a valid committed artifact. */
    fun isValidChunkTranscript(reference: String): Boolean

    /** Validate and assemble ordered chunk artifacts into the final transcript artifact. */
    fun assembleFinalTranscript(jobId: String, orderedChunkReferences: List<String>): String
    fun isValidFinalTranscript(reference: String): Boolean
}

class AndroidLocalTranscriptionHost(
    context: Context,
    private val audioSource: AndroidTranscriptionAudioSource,
    private val transcriptStore: AndroidTranscriptArtifactStore,
    private val modelResolver: AndroidVerifiedModelResolver,
    private val runtime: AndroidWhisperRuntime = AndroidWhisperRuntime()
) {
    private data class ActiveJob(
        val cancellationRequested: AtomicBoolean = AtomicBoolean(false),
        @Volatile var modelId: String? = null,
        @Volatile var modelVersion: String? = null,
        @Volatile var coordinator: AndroidTranscriptionResumeCoordinator? = null
    )

    private data class ChunkSpec(
        val id: String,
        val audioReference: String,
        val sourceStartMs: Long,
        val sourceEndMs: Long
    )

    private val appContext = context.applicationContext
    private val jobs = AndroidTranscriptionJobStore(appContext)
    private val active = ConcurrentHashMap<String, ActiveJob>()

    fun recoverInterruptedJobs() {
        jobs.recoverInterruptedJobs()
    }

    fun cancelTranscriptionJob(jobId: String) {
        val current = active[jobId] ?: return
        current.cancellationRequested.set(true)
        current.coordinator?.requestCancellation()
        val modelId = current.modelId
        val version = current.modelVersion
        if (modelId != null && version != null) runtime.requestAbort(modelId, version)
    }

    fun runTranscriptionJob(jobId: String, reportProgress: (String) -> Unit) {
        val state = ActiveJob()
        check(active.putIfAbsent(jobId, state) == null) { "This job is already active." }
        var loadedModel: Pair<String, String>? = null
        var claimed = false
        try {
            check(!state.cancellationRequested.get()) { "Cancellation requested before job start." }
            val job = jobs.claimJob(jobId) ?: error("Job is not queued or paused, or another worker owns it.")
            claimed = true
            val payload = job.payload
            val sourceFingerprint = payload.getString("sourceFingerprint")
            val modelJson = payload.getJSONObject("model")
            val modelId = modelJson.getString("modelId")
            val modelVersion = modelJson.getString("version")
            val modelSha256 = modelJson.getString("sha256")
            val chunkJson = payload.getJSONArray("chunks")
            val chunks = parseChunks(chunkJson)
            check(chunks.isNotEmpty()) { "Job has no audio chunks." }
            check(audioSource.validateSourceFingerprint(
                sourceFingerprint, chunks.map { it.audioReference }
            )) { "Source media or extracted audio chunk plan no longer matches this job." }
            check(!state.cancellationRequested.get()) { "Cancellation requested before model loading." }

            val coordinator = AndroidTranscriptionResumeCoordinator(
                jobStore = jobs,
                jobId = jobId,
                sourceFingerprint = sourceFingerprint,
                modelId = modelId,
                modelVersion = modelVersion,
                modelSha256 = modelSha256,
                totalChunks = chunks.size,
                artifactIsValid = transcriptStore::isValidChunkTranscript
            )
            state.coordinator = coordinator

            val verifiedModel = modelResolver.resolveVerifiedModel(modelId, modelVersion, modelSha256)
            check(verifiedModel.modelId == modelId && verifiedModel.version == modelVersion &&
                verifiedModel.sha256.equals(modelSha256, ignoreCase = true)) {
                "Trusted model inventory returned a different model version or checksum."
            }
            runtime.loadModel(modelId, modelVersion, verifiedModel)
            loadedModel = modelId to modelVersion
            state.modelId = modelId
            state.modelVersion = modelVersion
            runtime.beginJob(modelId, modelVersion)
            if (state.cancellationRequested.get()) {
                runtime.requestAbort(modelId, modelVersion)
                coordinator.requestCancellation()
            }

            val resume = coordinator.prepareResume()
            check(!resume.complete || resume.committedTranscriptReferences.size == chunks.size) {
                "Completed checkpoint does not contain every chunk transcript."
            }
            if (resume.complete) {
                val finalRef = transcriptStore.assembleFinalTranscript(jobId, resume.committedTranscriptReferences)
                check(transcriptStore.isValidFinalTranscript(finalRef)) { "Final transcript artifact failed validation." }
                check(!state.cancellationRequested.get()) { "Cancellation requested before final commit." }
                jobs.completeWithArtifact(jobId, finalRef)
                reportProgress("Transcription already complete. Final transcript verified.")
                return
            }

            for (index in resume.nextChunkIndex until chunks.size) {
                check(!state.cancellationRequested.get()) { "Cancellation requested." }
                val spec = chunks[index]
                reportProgress("Transcribing chunk ${index + 1} of ${chunks.size}…")
                val pcm = audioSource.readPcm16kMonoFloat(spec.audioReference)
                check(!state.cancellationRequested.get()) { "Cancellation requested before inference." }
                val language = payload.optString("language", "auto")
                val translateToEnglish = payload.optBoolean("translateToEnglish", false)
                val output = runtime.transcribeChunk(
                    modelId, modelVersion, pcm, language, translateToEnglish
                )
                check(!state.cancellationRequested.get() && !runtime.isCancellationRequested(modelId, modelVersion)) {
                    "Chunk inference was cancelled; partial output will not be committed."
                }
                val mapped = JSONObject().apply {
                    put("chunkId", spec.id)
                    put("sourceStartMs", spec.sourceStartMs)
                    put("sourceEndMs", spec.sourceEndMs)
                    put("language", output.language)
                    put("segments", JSONArray().apply {
                        output.segments.forEach { segment ->
                            val absoluteStart = spec.sourceStartMs + segment.startMs
                            val absoluteEnd = spec.sourceStartMs + segment.endMs
                            require(absoluteStart >= spec.sourceStartMs &&
                                absoluteStart <= spec.sourceEndMs + 50L &&
                                absoluteEnd <= spec.sourceEndMs + 50L) {
                                "Whisper segment falls outside its source chunk."
                            }
                            put(JSONObject().apply {
                                put("startMs", absoluteStart)
                                put("endMs", absoluteEnd)
                                put("text", segment.text)
                            })
                        }
                    })
                }
                val artifactReference = transcriptStore.writeChunkTranscript(jobId, index, mapped)
                check(transcriptStore.isValidChunkTranscript(artifactReference)) {
                    "Chunk transcript was not durably committed."
                }
                coordinator.commitCompletedChunk(index, artifactReference)
                reportProgress("Saved chunk ${index + 1} of ${chunks.size}.")
            }

            check(!state.cancellationRequested.get()) { "Cancellation requested before final assembly." }
            val completed = coordinator.prepareResume()
            check(completed.complete && completed.committedTranscriptReferences.size == chunks.size) {
                "Not all transcript chunks were committed."
            }
            val finalReference = transcriptStore.assembleFinalTranscript(jobId, completed.committedTranscriptReferences)
            check(transcriptStore.isValidFinalTranscript(finalReference)) { "Final transcript artifact failed validation." }
            check(!state.cancellationRequested.get()) { "Cancellation requested before final commit." }
            jobs.completeWithArtifact(jobId, finalReference)
            reportProgress("Local transcription completed and verified.")
        } catch (error: Exception) {
            if (claimed) {
                val coordinator = state.coordinator
                val runtimeCancelled = state.modelId?.let { id ->
                    state.modelVersion?.let { version -> runtime.isCancellationRequested(id, version) }
                } ?: false
                if (state.cancellationRequested.get() || runtimeCancelled) {
                    coordinator?.markPausedAfterSafeBoundary()
                    val current = jobs.getJob(jobId)
                    if (current?.status != AndroidTranscriptionJobStore.STATUS_PAUSED) {
                        jobs.updateStatus(jobId, AndroidTranscriptionJobStore.STATUS_PAUSED)
                    }
                } else {
                    jobs.updateStatus(jobId, AndroidTranscriptionJobStore.STATUS_FAILED)
                }
            }
            throw error
        } finally {
            loadedModel?.let { (id, version) -> runtime.releaseModel(id, version) }
            active.remove(jobId, state)
        }
    }

    private fun parseChunks(array: JSONArray): List<ChunkSpec> {
        val result = ArrayList<ChunkSpec>(array.length())
        for (index in 0 until array.length()) {
            val item = array.getJSONObject(index)
            val spec = ChunkSpec(
                id = item.getString("id"),
                audioReference = item.getString("audioArtifactReference"),
                sourceStartMs = item.getLong("sourceStartMs"),
                sourceEndMs = item.getLong("sourceEndMs")
            )
            require(spec.id.isNotBlank() && spec.audioReference.isNotBlank())
            require(spec.sourceStartMs >= 0L && spec.sourceEndMs > spec.sourceStartMs)
            if (index > 0) require(spec.sourceStartMs >= result[index - 1].sourceStartMs) {
                "Audio chunks must be ordered by source time."
            }
            result += spec
        }
        return result
    }
}
