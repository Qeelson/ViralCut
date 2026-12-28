package com.viralcut.whisper

import android.content.ContentValues
import android.content.Context
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper
import org.json.JSONArray
import org.json.JSONObject

/**
 * Durable, render-specific Android queue and checkpoint store.
 *
 * Render checkpoints are intentionally separate from the transcription store:
 * their progress units, immutable render-plan identity and committed output
 * inventory have different validation rules.
 */
class AndroidRenderJobStore(context: Context) :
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

    data class ResumePoint(
        val nextUnit: Long,
        val committedOutputReferences: List<String>,
        val complete: Boolean,
        val reason: String
    )

    override fun onConfigure(db: SQLiteDatabase) {
        super.onConfigure(db)
        db.setForeignKeyConstraintsEnabled(true)
        db.enableWriteAheadLogging()
    }

    override fun onCreate(db: SQLiteDatabase) {
        db.execSQL(
            """
            CREATE TABLE render_jobs (
                job_id TEXT PRIMARY KEY NOT NULL,
                status TEXT NOT NULL,
                created_at_ms INTEGER NOT NULL,
                updated_at_ms INTEGER NOT NULL,
                attempt INTEGER NOT NULL DEFAULT 0,
                payload_json TEXT NOT NULL
            )
            """.trimIndent()
        )
        db.execSQL("CREATE INDEX render_jobs_status_updated ON render_jobs(status, updated_at_ms)")
        db.execSQL(
            """
            CREATE TABLE render_checkpoints (
                job_id TEXT PRIMARY KEY NOT NULL,
                stage TEXT NOT NULL,
                completed_units INTEGER NOT NULL,
                total_units INTEGER,
                payload_json TEXT NOT NULL,
                updated_at_ms INTEGER NOT NULL,
                FOREIGN KEY(job_id) REFERENCES render_jobs(job_id) ON DELETE CASCADE
            )
            """.trimIndent()
        )
    }

    override fun onUpgrade(db: SQLiteDatabase, oldVersion: Int, newVersion: Int) {
        throw IllegalStateException("No migration path from render database version $oldVersion to $newVersion.")
    }

    /** Idempotent by job ID. Payload must contain stable source and render-plan fingerprints. */
    @Synchronized
    fun enqueue(
        jobId: String,
        payload: JSONObject,
        nowMs: Long = System.currentTimeMillis()
    ): Boolean {
        validateJobId(jobId)
        val sourceFingerprint = payload.optString("sourceFingerprint")
        val planFingerprint = payload.optString("renderPlanFingerprint")
        require(sourceFingerprint.isNotBlank() && planFingerprint.isNotBlank()) {
            "Render job requires sourceFingerprint and renderPlanFingerprint."
        }
        val values = ContentValues().apply {
            put("job_id", jobId)
            put("status", STATUS_QUEUED)
            put("created_at_ms", nowMs)
            put("updated_at_ms", nowMs)
            put("attempt", 0)
            put("payload_json", JSONObject(payload.toString()).toString())
        }
        return writableDatabase.insertWithOnConflict(
            "render_jobs", null, values, SQLiteDatabase.CONFLICT_IGNORE
        ) != -1L
    }

    @Synchronized
    fun getJob(jobId: String): Job? {
        validateJobId(jobId)
        readableDatabase.query(
            "render_jobs",
            arrayOf("job_id", "status", "created_at_ms", "updated_at_ms", "attempt", "payload_json"),
            "job_id = ?", arrayOf(jobId), null, null, null
        ).use { cursor ->
            if (!cursor.moveToFirst()) return null
            return Job(
                cursor.getString(0), cursor.getString(1), cursor.getLong(2),
                cursor.getLong(3), cursor.getInt(4), JSONObject(cursor.getString(5))
            )
        }
    }

    @Synchronized
    fun listJobs(
        statuses: Set<String> = ALL_STATUSES,
        limit: Int = 100
    ): List<Job> {
        require(limit in 1..500)
        require(statuses.isNotEmpty() && statuses.all { it in ALL_STATUSES })
        val placeholders = statuses.joinToString(",") { "?" }
        val result = ArrayList<Job>()
        readableDatabase.query(
            "render_jobs",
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

    /** Atomically claim a queued or paused job, preventing duplicate render workers. */
    @Synchronized
    fun claimJob(jobId: String, nowMs: Long = System.currentTimeMillis()): Job? {
        validateJobId(jobId)
        val db = writableDatabase
        db.beginTransaction()
        try {
            val changed = db.update(
                "render_jobs",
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
            db.execSQL("UPDATE render_jobs SET attempt = attempt + 1 WHERE job_id = ?", arrayOf(jobId))
            db.setTransactionSuccessful()
        } finally {
            db.endTransaction()
        }
        return getJob(jobId)
    }

    /**
     * Commits a safe render boundary and job status together. Progress cannot
     * regress, and the source/plan fingerprints cannot change across checkpoints.
     */
    @Synchronized
    fun saveCheckpoint(
        checkpoint: Checkpoint,
        nextStatus: String = STATUS_PAUSED
    ) {
        validateJobId(checkpoint.jobId)
        require(checkpoint.stage.isNotBlank())
        require(checkpoint.completedUnits >= 0L)
        require(checkpoint.totalUnits == null || checkpoint.totalUnits >= checkpoint.completedUnits)
        require(nextStatus in setOf(STATUS_RUNNING, STATUS_PAUSED, STATUS_FAILED, STATUS_CANCELLED))
        val job = getJob(checkpoint.jobId) ?: error("Cannot checkpoint an unknown render job.")
        check(job.status == STATUS_RUNNING || job.status == STATUS_PAUSED) {
            "Only a claimed render job can be checkpointed."
        }
        val sourceFingerprint = checkpoint.payload.optString("sourceFingerprint")
        val planFingerprint = checkpoint.payload.optString("renderPlanFingerprint")
        require(sourceFingerprint == job.payload.optString("sourceFingerprint")) {
            "Source fingerprint changed during rendering."
        }
        require(planFingerprint == job.payload.optString("renderPlanFingerprint")) {
            "Render plan changed during rendering."
        }
        val previous = getCheckpoint(checkpoint.jobId)
        if (previous != null) {
            require(checkpoint.completedUnits >= previous.completedUnits) {
                "Render checkpoint cannot move backwards."
            }
            require(checkpoint.totalUnits == previous.totalUnits) {
                "Render work-unit plan changed during rendering."
            }
            require(checkpoint.updatedAtMs >= previous.updatedAtMs) {
                "Checkpoint timestamp cannot move backwards."
            }
        }
        val db = writableDatabase
        db.beginTransaction()
        try {
            val values = ContentValues().apply {
                put("job_id", checkpoint.jobId)
                put("stage", checkpoint.stage)
                put("completed_units", checkpoint.completedUnits)
                if (checkpoint.totalUnits == null) putNull("total_units")
                else put("total_units", checkpoint.totalUnits)
                put("payload_json", JSONObject(checkpoint.payload.toString()).toString())
                put("updated_at_ms", checkpoint.updatedAtMs)
            }
            db.insertWithOnConflict(
                "render_checkpoints", null, values, SQLiteDatabase.CONFLICT_REPLACE
            )
            val changed = db.update(
                "render_jobs",
                ContentValues().apply {
                    put("status", nextStatus)
                    put("updated_at_ms", checkpoint.updatedAtMs)
                },
                "job_id = ? AND status IN (?, ?)",
                arrayOf(checkpoint.jobId, STATUS_RUNNING, STATUS_PAUSED)
            )
            check(changed == 1) { "Render job state changed before checkpoint commit." }
            db.setTransactionSuccessful()
        } finally {
            db.endTransaction()
        }
    }

    @Synchronized
    fun getCheckpoint(jobId: String): Checkpoint? {
        validateJobId(jobId)
        readableDatabase.query(
            "render_checkpoints",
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
     * Resume only if source, plan, work-unit count and every committed output
     * reference still validate in the host's app-private artifact store.
     */
    @Synchronized
    fun buildResumePoint(
        jobId: String,
        expectedSourceFingerprint: String,
        expectedRenderPlanFingerprint: String,
        expectedTotalUnits: Long,
        artifactIsValid: (String) -> Boolean
    ): ResumePoint {
        validateJobId(jobId)
        require(expectedTotalUnits > 0L)
        val job = getJob(jobId) ?: error("Unknown render job.")
        require(job.payload.optString("sourceFingerprint") == expectedSourceFingerprint) {
            "Source media changed; render checkpoint cannot be reused."
        }
        require(job.payload.optString("renderPlanFingerprint") == expectedRenderPlanFingerprint) {
            "Render settings changed; render checkpoint cannot be reused."
        }
        val checkpoint = getCheckpoint(jobId)
            ?: return ResumePoint(0L, emptyList(), false, "No checkpoint exists; begin at the first work unit.")
        val payload = checkpoint.payload
        require(payload.optString("sourceFingerprint") == expectedSourceFingerprint)
        require(payload.optString("renderPlanFingerprint") == expectedRenderPlanFingerprint)
        require(checkpoint.totalUnits == expectedTotalUnits) {
            "Render work-unit count changed; checkpoint cannot be reused."
        }
        require(checkpoint.completedUnits in 0L..expectedTotalUnits)
        val refs = payload.optJSONArray("committedOutputReferences") ?: JSONArray()
        val committed = ArrayList<String>(refs.length())
        for (index in 0 until refs.length()) {
            val reference = refs.getString(index)
            require(isSafeArtifactReference(reference)) { "Unsafe output artifact reference in checkpoint." }
            require(artifactIsValid(reference)) { "A committed render artifact is missing or invalid." }
            committed += reference
        }
        return ResumePoint(
            nextUnit = checkpoint.completedUnits,
            committedOutputReferences = committed,
            complete = checkpoint.completedUnits == expectedTotalUnits,
            reason = "Resume after the last safely checkpointed render work unit."
        )
    }

    /** Call only after the host has verified all output files and committed them to its artifact store. */
    @Synchronized
    fun completeWithOutputs(
        jobId: String,
        outputArtifactReferences: List<String>,
        nowMs: Long = System.currentTimeMillis()
    ) {
        validateJobId(jobId)
        require(outputArtifactReferences.isNotEmpty()) { "At least one verified output is required." }
        require(outputArtifactReferences.all(::isSafeArtifactReference))
        require(outputArtifactReferences.distinct().size == outputArtifactReferences.size) {
            "Output artifact references must be unique."
        }
        val db = writableDatabase
        db.beginTransaction()
        try {
            val job = getJob(jobId) ?: error("Unknown render job.")
            check(job.status == STATUS_RUNNING) { "Only a running render job can be completed." }
            val payload = JSONObject(job.payload.toString()).apply {
                put("outputArtifactReferences", JSONArray(outputArtifactReferences))
                put("completedAtMs", nowMs)
            }
            val changed = db.update(
                "render_jobs",
                ContentValues().apply {
                    put("status", STATUS_COMPLETED)
                    put("updated_at_ms", nowMs)
                    put("payload_json", payload.toString())
                },
                "job_id = ? AND status = ?",
                arrayOf(jobId, STATUS_RUNNING)
            )
            check(changed == 1) { "Render job state changed before final output commit." }
            db.setTransactionSuccessful()
        } finally {
            db.endTransaction()
        }
    }

    /** Interrupted workers become paused, never silently marked complete or auto-restarted. */
    @Synchronized
    fun recoverInterruptedJobs(nowMs: Long = System.currentTimeMillis()): Int {
        return writableDatabase.update(
            "render_jobs",
            ContentValues().apply {
                put("status", STATUS_PAUSED)
                put("updated_at_ms", nowMs)
            },
            "status = ?",
            arrayOf(STATUS_RUNNING)
        )
    }

    @Synchronized
    fun updateStatus(
        jobId: String,
        status: String,
        nowMs: Long = System.currentTimeMillis()
    ) {
        validateJobId(jobId)
        require(status in ALL_STATUSES)
        val changed = writableDatabase.update(
            "render_jobs",
            ContentValues().apply {
                put("status", status)
                put("updated_at_ms", nowMs)
            },
            "job_id = ?", arrayOf(jobId)
        )
        check(changed == 1) { "Unknown render job." }
    }

    private fun validateJobId(jobId: String) {
        require(jobId.matches(Regex("[A-Za-z0-9][A-Za-z0-9._:-]{2,127}"))) {
            "Invalid render job ID."
        }
    }

    private fun isSafeArtifactReference(reference: String): Boolean =
        reference.matches(Regex("[A-Za-z0-9][A-Za-z0-9._-]{0,180}"))

    companion object {
        private const val DATABASE_NAME = "viralcut-render-jobs.db"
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
