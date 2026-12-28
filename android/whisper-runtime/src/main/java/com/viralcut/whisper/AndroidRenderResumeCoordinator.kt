package com.viralcut.whisper

import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Host-side orchestration for safe Android render recovery.
 *
 * A work unit is committed only after its output artifact is durable and registered.
 * This coordinator does not attempt to resume a partially encoded MP4: the renderer
 * must expose resumable boundaries such as completed clips or completed analysis units.
 */
class AndroidRenderResumeCoordinator(
    private val jobStore: AndroidRenderJobStore,
    private val jobId: String,
    private val sourceFingerprint: String,
    private val renderPlanFingerprint: String,
    private val totalUnits: Long,
    private val artifactIsValid: (String) -> Boolean
) {
    private val cancellationRequested = AtomicBoolean(false)
    @Volatile private var claimed = false
    @Volatile private var lastCommittedReferences: List<String> = emptyList()

    init {
        require(jobId.matches(Regex("[A-Za-z0-9][A-Za-z0-9._:-]{2,127}")))
        require(sourceFingerprint.isNotBlank())
        require(renderPlanFingerprint.isNotBlank())
        require(totalUnits > 0L)
    }

    /**
     * Atomically claims the queued/paused job, validates its immutable inputs and
     * checks every prior artifact before returning the next safe work-unit index.
     * On validation failure the claimed job is marked failed, not left running.
     */
    @Synchronized
    fun prepareResume(): AndroidRenderJobStore.ResumePoint {
        check(!claimed) { "This coordinator has already claimed the job." }
        val job = jobStore.claimJob(jobId)
            ?: error("Render job is not queued or paused, or another worker already claimed it.")
        claimed = true
        try {
            require(job.payload.optString("sourceFingerprint") == sourceFingerprint) {
                "Source fingerprint does not match the queued render job."
            }
            require(job.payload.optString("renderPlanFingerprint") == renderPlanFingerprint) {
                "Render plan fingerprint does not match the queued render job."
            }
            val point = jobStore.buildResumePoint(
                jobId = jobId,
                expectedSourceFingerprint = sourceFingerprint,
                expectedRenderPlanFingerprint = renderPlanFingerprint,
                expectedTotalUnits = totalUnits,
                artifactIsValid = artifactIsValid
            )
            lastCommittedReferences = point.committedOutputReferences
            return point
        } catch (error: Exception) {
            jobStore.updateStatus(jobId, AndroidRenderJobStore.STATUS_FAILED)
            claimed = false
            throw error
        }
    }

    /**
     * Commit a safe boundary after its artifact has been flushed and registered.
     * Work units are sequential; references are opaque IDs, never filesystem paths.
     */
    @Synchronized
    fun commitCompletedUnit(
        completedUnits: Long,
        stage: String,
        newlyCommittedArtifactReferences: List<String>,
        nowMs: Long = System.currentTimeMillis()
    ) {
        check(claimed) { "Prepare and claim the render job before checkpointing." }
        check(!cancellationRequested.get()) { "Cancellation requested; do not commit another work unit." }
        require(stage.isNotBlank())
        val previous = jobStore.getCheckpoint(jobId)?.completedUnits ?: 0L
        require(completedUnits == previous + 1L) {
            "Render work units must be checkpointed sequentially."
        }
        require(completedUnits <= totalUnits)
        require(newlyCommittedArtifactReferences.all(::isSafeReference))
        require(newlyCommittedArtifactReferences.distinct().size == newlyCommittedArtifactReferences.size)
        for (reference in newlyCommittedArtifactReferences) {
            require(artifactIsValid(reference)) {
                "Output artifact must be durable and valid before checkpoint commit."
            }
        }
        val nextReferences = lastCommittedReferences + newlyCommittedArtifactReferences
        require(nextReferences.distinct().size == nextReferences.size) {
            "An output artifact reference cannot be committed twice."
        }
        val payload = JSONObject().apply {
            put("checkpointSchemaVersion", 1)
            put("sourceFingerprint", sourceFingerprint)
            put("renderPlanFingerprint", renderPlanFingerprint)
            put("committedOutputReferences", JSONArray(nextReferences))
            put("lastSafeBoundary", stage)
        }
        jobStore.saveCheckpoint(
            AndroidRenderJobStore.Checkpoint(
                jobId = jobId,
                stage = stage,
                completedUnits = completedUnits,
                totalUnits = totalUnits,
                payload = payload,
                updatedAtMs = nowMs
            ),
            AndroidRenderJobStore.STATUS_RUNNING
        )
        lastCommittedReferences = nextReferences
    }

    /** Called by the foreground service. It does not block on codec shutdown. */
    fun requestCancellation() {
        cancellationRequested.set(true)
    }

    fun isCancellationRequested(): Boolean = cancellationRequested.get()

    /**
     * Call from the render worker only after the renderer has stopped at a safe
     * boundary. The latest checkpoint is retained and the job becomes paused.
     */
    @Synchronized
    fun markPausedAfterSafeBoundary(nowMs: Long = System.currentTimeMillis()) {
        check(claimed) { "Render job has not been claimed." }
        val checkpoint = jobStore.getCheckpoint(jobId)
        if (checkpoint == null) {
            jobStore.updateStatus(jobId, AndroidRenderJobStore.STATUS_PAUSED, nowMs)
        } else {
            val payload = JSONObject(checkpoint.payload.toString())
            jobStore.saveCheckpoint(
                checkpoint.copy(payload = payload, updatedAtMs = maxOf(nowMs, checkpoint.updatedAtMs)),
                AndroidRenderJobStore.STATUS_PAUSED
            )
        }
        claimed = false
    }

    /** Complete only after the host verifies all final output artifacts. */
    @Synchronized
    fun complete(outputArtifactReferences: List<String>, nowMs: Long = System.currentTimeMillis()) {
        check(claimed) { "Render job has not been claimed." }
        check(!cancellationRequested.get()) { "A cancelled render cannot be marked complete." }
        check(jobStore.getCheckpoint(jobId)?.completedUnits == totalUnits) {
            "All planned work units must be checkpointed before completion."
        }
        require(outputArtifactReferences.isNotEmpty())
        require(outputArtifactReferences.all(::isSafeReference))
        require(outputArtifactReferences.all(artifactIsValid)) {
            "Every final output must pass host artifact verification."
        }
        jobStore.completeWithOutputs(jobId, outputArtifactReferences, nowMs)
        claimed = false
    }

    private fun isSafeReference(reference: String): Boolean =
        reference.matches(Regex("[A-Za-z0-9][A-Za-z0-9._-]{0,180}"))
}
