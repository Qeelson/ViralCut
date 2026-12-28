package com.viralcut.whisper

import android.content.ContentValues
import android.content.Context
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper
import org.json.JSONObject

/**
 * Durable Android transcription queue and checkpoint store.
 *
 * Payload JSON is host-owned job metadata. Store only opaque app-managed artifact
 * references in it; never put arbitrary filesystem paths, access tokens, or media bytes here.
 */
class AndroidTranscriptionJobStore(context: Context) :
    SQLiteOpenHelper(context.applicationContext, DATABASE_NAME, null, DATABASE_VERSION) {

    data class Job(
        val jobId: String,
        val status: String,
        val createdAtMs: Long,
        val updatedAtMs: Long,
        val attempt: Int,
        val payload: JSONObject
    )

    data class Checkpoint(
        val jobId: String,
        val stage: String,
        val completedUnits: Long,
        val totalUnits: Long?,
        val payload: JSONObject,
        val updatedAtMs: Long
    )

    override fun onConfigure(db: SQLiteDatabase) {
        super.onConfigure(db)
        db.setForeignKeyConstraintsEnabled(true)
        db.enableWriteAheadLogging()
    }

    override fun onCreate(db: SQLiteDatabase) {
        db.execSQL(
            """
            CREATE TABLE jobs (
                job_id TEXT PRIMARY KEY NOT NULL,
                status TEXT NOT NULL,
                created_at_ms INTEGER NOT NULL,
                updated_at_ms INTEGER NOT NULL,
                attempt INTEGER NOT NULL DEFAULT 0,
                payload_json TEXT NOT NULL
            )
            """.trimIndent()
        )
        db.execSQL("CREATE INDEX jobs_status_updated ON jobs(status, updated_at_ms)")
        db.execSQL(
            """
            CREATE TABLE checkpoints (
                job_id TEXT PRIMARY KEY NOT NULL,
                stage TEXT NOT NULL,
                completed_units INTEGER NOT NULL,
                total_units INTEGER,
                payload_json TEXT NOT NULL,
                updated_at_ms INTEGER NOT NULL,
                FOREIGN KEY(job_id) REFERENCES jobs(job_id) ON DELETE CASCADE
            )
            """.trimIndent()
        )
    }

    override fun onUpgrade(db: SQLiteDatabase, oldVersion: Int, newVersion: Int) {
        // No destructive migration. Add explicit, versioned migrations here as schema evolves.
        throw IllegalStateException("No migration path from database version $oldVersion to $newVersion.")
    }

    @Synchronized
    fun enqueue(jobId: String, payload: JSONObject, nowMs: Long = System.currentTimeMillis()): Boolean {
        validateJobId(jobId)
        val values = ContentValues().apply {
            put("job_id", jobId)
            put("status", STATUS_QUEUED)
            put("created_at_ms", nowMs)
            put("updated_at_ms", nowMs)
            put("attempt", 0)
            put("payload_json", JSONObject(payload.toString()).toString())
        }
        return writableDatabase.insertWithOnConflict(
            "jobs", null, values, SQLiteDatabase.CONFLICT_IGNORE
        ) != -1L
    }

    @Synchronized
    fun getJob(jobId: String): Job? {
        validateJobId(jobId)
        readableDatabase.query(
            "jobs",
            arrayOf("job_id", "status", "created_at_ms", "updated_at_ms", "attempt", "payload_json"),
            "job_id = ?", arrayOf(jobId), null, null, null
        ).use { cursor ->
            if (!cursor.moveToFirst()) return null
            return Job(
                jobId = cursor.getString(0),
                status = cursor.getString(1),
                createdAtMs = cursor.getLong(2),
                updatedAtMs = cursor.getLong(3),
                attempt = cursor.getInt(4),
                payload = JSONObject(cursor.getString(5))
            )
        }
    }

    @Synchronized
    fun listJobs(statuses: Set<String> = ALL_STATUSES, limit: Int = 100): List<Job> {
        require(limit in 1..500)
        require(statuses.isNotEmpty() && statuses.all { it in ALL_STATUSES })
        val placeholders = statuses.joinToString(",") { "?" }
        val result = ArrayList<Job>()
        readableDatabase.query(
            "jobs",
            arrayOf("job_id", "status", "created_at_ms", "updated_at_ms", "attempt", "payload_json"),
            "status IN ($placeholders)", statuses.toTypedArray(), null, null,
            "updated_at_ms ASC", limit.toString()
        ).use { cursor ->
            while (cursor.moveToNext()) {
                result += Job(
                    cursor.getString(0), cursor.getString(1), cursor.getLong(2),
                    cursor.getLong(3), cursor.getInt(4), JSONObject(cursor.getString(5))
                )
            }
        }
        return result
    }

    /** Claims a queued or paused job atomically so two workers cannot run it at once. */
    @Synchronized
    fun claimJob(jobId: String, nowMs: Long = System.currentTimeMillis()): Job? {
        validateJobId(jobId)
        val db = writableDatabase
        db.beginTransaction()
        try {
            val changed = db.update(
                "jobs",
                ContentValues().apply {
                    put("status", STATUS_RUNNING)
                    put("updated_at_ms", nowMs)
                },
                "job_id = ? AND status IN (?, ?)",
                arrayOf(jobId, STATUS_QUEUED, STATUS_PAUSED)
            )
            if (changed != 1) {
                db.setTransactionSuccessful()
                return null
            }
            db.execSQL("UPDATE jobs SET attempt = attempt + 1 WHERE job_id = ?", arrayOf(jobId))
            db.setTransactionSuccessful()
        } finally {
            db.endTransaction()
        }
        return getJob(jobId)
    }

    /** Checkpoint and progress status are committed in one SQLite transaction. */
    @Synchronized
    fun saveCheckpoint(
        checkpoint: Checkpoint,
        nextStatus: String = STATUS_PAUSED
    ) {
        validateJobId(checkpoint.jobId)
        require(checkpoint.stage.isNotBlank())
        require(checkpoint.completedUnits >= 0L)
        require(checkpoint.totalUnits == null || checkpoint.totalUnits >= checkpoint.completedUnits)
        require(nextStatus in setOf(STATUS_RUNNING, STATUS_PAUSED, STATUS_COMPLETED, STATUS_FAILED, STATUS_CANCELLED))
        val db = writableDatabase
        db.beginTransaction()
        try {
            check(jobExists(db, checkpoint.jobId)) { "Cannot checkpoint an unknown job." }
            val values = ContentValues().apply {
                put("job_id", checkpoint.jobId)
                put("stage", checkpoint.stage)
                put("completed_units", checkpoint.completedUnits)
                if (checkpoint.totalUnits == null) putNull("total_units") else put("total_units", checkpoint.totalUnits)
                put("payload_json", JSONObject(checkpoint.payload.toString()).toString())
                put("updated_at_ms", checkpoint.updatedAtMs)
            }
            db.insertWithOnConflict("checkpoints", null, values, SQLiteDatabase.CONFLICT_REPLACE)
            db.update(
                "jobs",
                ContentValues().apply {
                    put("status", nextStatus)
                    put("updated_at_ms", checkpoint.updatedAtMs)
                },
                "job_id = ?", arrayOf(checkpoint.jobId)
            )
            db.setTransactionSuccessful()
        } finally {
            db.endTransaction()
        }
    }

    @Synchronized
    fun getCheckpoint(jobId: String): Checkpoint? {
        validateJobId(jobId)
        readableDatabase.query(
            "checkpoints",
            arrayOf("job_id", "stage", "completed_units", "total_units", "payload_json", "updated_at_ms"),
            "job_id = ?", arrayOf(jobId), null, null, null
        ).use { cursor ->
            if (!cursor.moveToFirst()) return null
            return Checkpoint(
                cursor.getString(0), cursor.getString(1), cursor.getLong(2),
                if (cursor.isNull(3)) null else cursor.getLong(3),
                JSONObject(cursor.getString(4)), cursor.getLong(5)
            )
        }
    }

    /**
     * Persist a completed chunk only after its transcript artifact has been durably committed.
     * Rejects checkpoint regression and duplicate chunk sequence advancement.
     */
    @Synchronized
    fun saveCompletedChunk(
        jobId: String,
        stage: String,
        completedChunkIndex: Int,
        totalChunks: Int,
        transcriptArtifactReference: String,
        sourceFingerprint: String,
        modelId: String,
        modelVersion: String,
        modelSha256: String,
        updatedAtMs: Long = System.currentTimeMillis()
    ) {
        validateJobId(jobId)
        require(stage.isNotBlank())
        require(totalChunks > 0 && completedChunkIndex in 0 until totalChunks)
        require(transcriptArtifactReference.matches(Regex("[A-Za-z0-9][A-Za-z0-9._-]{0,180}")))
        require(sourceFingerprint.isNotBlank() && modelId.isNotBlank() && modelVersion.isNotBlank())
        require(modelSha256.matches(Regex("[A-Fa-f0-9]{64}")))
        val previous = getCheckpoint(jobId)
        val previousIndex = previous?.payload?.optInt("completedChunkIndex", -1) ?: -1
        if (previousIndex >= 0 && previous != null) {
            require(previous.totalUnits == totalChunks.toLong()) { "Chunk plan changed during transcription." }
            require(previous.payload.optString("sourceFingerprint") == sourceFingerprint) {
                "Source fingerprint changed during transcription."
            }
            require(previous.payload.optString("modelId") == modelId &&
                previous.payload.optString("modelVersion") == modelVersion &&
                previous.payload.optString("modelSha256").equals(modelSha256, ignoreCase = true)) {
                "Pinned model changed during transcription."
            }
        }
        require(completedChunkIndex >= previousIndex) { "Checkpoint cannot move backwards." }
        if (completedChunkIndex != previousIndex) {
            require(completedChunkIndex == previousIndex + 1) {
                "Chunks must be checkpointed sequentially without gaps."
            }
        }
        val committedReferences = previous?.payload?.optJSONArray("committedTranscriptReferences")
        val references = org.json.JSONArray()
        if (committedReferences != null) {
            for (index in 0 until committedReferences.length()) references.put(committedReferences.getString(index))
        }
        if (completedChunkIndex == previousIndex) {
            require(references.length() == completedChunkIndex + 1 &&
                references.optString(completedChunkIndex) == transcriptArtifactReference) {
                "Repeated checkpoint does not match the committed transcript inventory."
            }
        } else {
            require(references.length() == completedChunkIndex) {
                "Previous transcript artifact inventory is incomplete."
            }
            references.put(transcriptArtifactReference)
        }
        val payload = JSONObject().apply {
            put("checkpointSchemaVersion", 1)
            put("completedChunkIndex", completedChunkIndex)
            put("nextChunkIndex", completedChunkIndex + 1)
            put("committedTranscriptReferences", references)
            put("sourceFingerprint", sourceFingerprint)
            put("modelId", modelId)
            put("modelVersion", modelVersion)
            put("modelSha256", modelSha256.lowercase())
        }
        saveCheckpoint(
            Checkpoint(
                jobId = jobId,
                stage = stage,
                completedUnits = (completedChunkIndex + 1).toLong(),
                totalUnits = totalChunks.toLong(),
                payload = payload,
                updatedAtMs = updatedAtMs
            ),
            STATUS_RUNNING
        )
    }

    /** Build a resume point only after the host confirms every committed artifact still exists. */
    @Synchronized
    fun buildResumePoint(
        jobId: String,
        expectedSourceFingerprint: String,
        expectedModelId: String,
        expectedModelVersion: String,
        expectedModelSha256: String,
        totalChunks: Int,
        artifactIsValid: (String) -> Boolean
    ): ResumePoint {
        validateJobId(jobId)
        require(totalChunks > 0)
        val checkpoint = getCheckpoint(jobId)
            ?: return ResumePoint(0, emptyList(), false, "No checkpoint exists; start at the first chunk.")
        val payload = checkpoint.payload
        require(payload.optInt("checkpointSchemaVersion", -1) == 1) { "Unsupported checkpoint schema." }
        require(payload.optString("sourceFingerprint") == expectedSourceFingerprint) {
            "Source media changed; checkpoint cannot be reused."
        }
        require(payload.optString("modelId") == expectedModelId &&
            payload.optString("modelVersion") == expectedModelVersion &&
            payload.optString("modelSha256").equals(expectedModelSha256, ignoreCase = true)) {
            "Pinned transcription model changed; checkpoint cannot be reused."
        }
        val completedIndex = payload.optInt("completedChunkIndex", -1)
        require(completedIndex in 0 until totalChunks) { "Checkpoint chunk index is outside the current plan." }
        require(checkpoint.totalUnits == totalChunks.toLong()) { "Chunk plan size changed; checkpoint cannot be reused." }
        val references = payload.optJSONArray("committedTranscriptReferences")
            ?: error("Checkpoint transcript inventory is missing.")
        require(references.length() == completedIndex + 1) {
            "Checkpoint transcript inventory does not match its completed chunk count."
        }
        val committed = ArrayList<String>(references.length())
        for (index in 0 until references.length()) {
            val artifact = references.getString(index)
            require(artifactIsValid(artifact)) { "A committed transcript artifact is missing or invalid." }
            committed += artifact
        }
        return ResumePoint(
            nextChunkIndex = completedIndex + 1,
            committedTranscriptReferences = committed,
            complete = completedIndex + 1 == totalChunks,
            reason = "Resume after the last durably committed chunk."
        )
    }

    data class ResumePoint(
        val nextChunkIndex: Int,
        val committedTranscriptReferences: List<String>,
        val complete: Boolean,
        val reason: String
    )

    /** Persist the final transcript reference and completed state atomically. */
    @Synchronized
    fun completeWithArtifact(
        jobId: String,
        finalTranscriptArtifactReference: String,
        nowMs: Long = System.currentTimeMillis()
    ) {
        validateJobId(jobId)
        require(finalTranscriptArtifactReference.matches(Regex("[A-Za-z0-9][A-Za-z0-9._-]{0,180}")))
        val db = writableDatabase
        db.beginTransaction()
        try {
            val job = getJob(jobId) ?: error("Unknown job.")
            check(job.status == STATUS_RUNNING) { "Only a running job can be completed." }
            val payload = JSONObject(job.payload.toString()).apply {
                put("finalTranscriptArtifactReference", finalTranscriptArtifactReference)
                put("completedAtMs", nowMs)
            }
            val changed = db.update(
                "jobs",
                ContentValues().apply {
                    put("status", STATUS_COMPLETED)
                    put("updated_at_ms", nowMs)
                    put("payload_json", payload.toString())
                },
                "job_id = ? AND status = ?",
                arrayOf(jobId, STATUS_RUNNING)
            )
            check(changed == 1) { "Job state changed before final commit." }
            db.setTransactionSuccessful()
        } finally {
            db.endTransaction()
        }
    }

    /** Convert jobs left running by process death into recoverable paused jobs. */
    @Synchronized
    fun recoverInterruptedJobs(nowMs: Long = System.currentTimeMillis()): Int {
        val values = ContentValues().apply {
            put("status", STATUS_PAUSED)
            put("updated_at_ms", nowMs)
        }
        return writableDatabase.update(
            "jobs", values, "status = ?", arrayOf(STATUS_RUNNING)
        )
    }

    @Synchronized
    fun updateStatus(jobId: String, status: String, nowMs: Long = System.currentTimeMillis()) {
        validateJobId(jobId)
        require(status in ALL_STATUSES)
        val changed = writableDatabase.update(
            "jobs",
            ContentValues().apply { put("status", status); put("updated_at_ms", nowMs) },
            "job_id = ?", arrayOf(jobId)
        )
        check(changed == 1) { "Unknown job." }
    }

    private fun jobExists(db: SQLiteDatabase, jobId: String): Boolean =
        db.rawQuery("SELECT 1 FROM jobs WHERE job_id = ?", arrayOf(jobId)).use { it.moveToFirst() }

    private fun validateJobId(jobId: String) {
        require(jobId.matches(Regex("[A-Za-z0-9][A-Za-z0-9._:-]{2,127}"))) { "Invalid job ID." }
    }

    companion object {
        private const val DATABASE_NAME = "viralcut-transcription-jobs.db"
        private const val DATABASE_VERSION = 1
        const val STATUS_QUEUED = "queued"
        const val STATUS_RUNNING = "running"
        const val STATUS_PAUSED = "paused"
        const val STATUS_COMPLETED = "completed"
        const val STATUS_FAILED = "failed"
        const val STATUS_CANCELLED = "cancelled"
        val ALL_STATUSES = setOf(
            STATUS_QUEUED, STATUS_RUNNING, STATUS_PAUSED,
            STATUS_COMPLETED, STATUS_FAILED, STATUS_CANCELLED
        )
    }
}
