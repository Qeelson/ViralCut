package com.viralcut.whisper

import java.util.concurrent.atomic.AtomicBoolean

/**
 * Small host-side helper for deterministic chunk resume.
 *
 * The caller must durably write the chunk transcript artifact before calling
 * commitCompletedChunk(). Artifact references are opaque IDs from the host's local store.
 */
class AndroidTranscriptionResumeCoordinator(
    private val jobStore: AndroidTranscriptionJobStore,
    private val jobId: String,
    private val sourceFingerprint: String,
    private val modelId: String,
    private val modelVersion: String,
    private val modelSha256: String,
    private val totalChunks: Int,
    private val artifactIsValid: (String) -> Boolean
) {
    private val cancellationRequested = AtomicBoolean(false)

    init {
        require(jobId.isNotBlank())
        require(sourceFingerprint.isNotBlank())
        require(modelId.isNotBlank() && modelVersion.isNotBlank())
        require(modelSha256.matches(Regex("[A-Fa-f0-9]{64}")))
        require(totalChunks > 0)
    }

    fun prepareResume(): AndroidTranscriptionJobStore.ResumePoint =
        jobStore.buildResumePoint(
            jobId = jobId,
            expectedSourceFingerprint = sourceFingerprint,
            expectedModelId = modelId,
            expectedModelVersion = modelVersion,
            expectedModelSha256 = modelSha256,
            totalChunks = totalChunks,
            artifactIsValid = artifactIsValid
        )

    /** Call only after the output artifact is fully written, flushed, and registered locally. */
    fun commitCompletedChunk(chunkIndex: Int, transcriptArtifactReference: String) {
        check(!cancellationRequested.get()) { "Cancellation requested; do not commit another chunk." }
        jobStore.saveCompletedChunk(
            jobId = jobId,
            stage = "transcription",
            completedChunkIndex = chunkIndex,
            totalChunks = totalChunks,
            transcriptArtifactReference = transcriptArtifactReference,
            sourceFingerprint = sourceFingerprint,
            modelId = modelId,
            modelVersion = modelVersion,
            modelSha256 = modelSha256
        )
    }

    /** Safe to call from the service/main thread. It only flips an atomic flag. */
    fun requestCancellation() {
        cancellationRequested.set(true)
    }

    fun isCancellationRequested(): Boolean = cancellationRequested.get()

    /**
     * Invoke from the worker after native inference has returned and the latest committed
     * chunk checkpoint is known. Never call from the UI thread.
     */
    fun markPausedAfterSafeBoundary() {
        val checkpoint = jobStore.getCheckpoint(jobId)
        if (checkpoint == null) {
            jobStore.updateStatus(jobId, AndroidTranscriptionJobStore.STATUS_PAUSED)
        } else {
            jobStore.saveCheckpoint(checkpoint, AndroidTranscriptionJobStore.STATUS_PAUSED)
        }
    }
}
