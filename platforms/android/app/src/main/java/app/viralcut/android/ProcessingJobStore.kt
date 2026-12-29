package app.viralcut.android

import android.content.ContentValues
import android.content.Context
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper

internal data class StoredProcessingJob(
    val jobId: String,
    val payload: String,
    val state: String,
    val stage: String,
    val progress: Int,
    val updatedAt: Long,
    val attemptCount: Int,
    val checkpointJson: String?,
    val lastError: String?
)

internal class ProcessingJobStore(context: Context) :
    SQLiteOpenHelper(context, "viralcut-jobs.db", null, 2) {

    override fun onCreate(db: SQLiteDatabase) {
        db.execSQL(
            """CREATE TABLE jobs (
                job_id TEXT PRIMARY KEY NOT NULL,
                payload TEXT NOT NULL,
                state TEXT NOT NULL,
                updated_at INTEGER NOT NULL,
                last_error TEXT,
                stage TEXT NOT NULL DEFAULT 'queued',
                progress INTEGER NOT NULL DEFAULT 0,
                attempt_count INTEGER NOT NULL DEFAULT 0,
                checkpoint_json TEXT
            )""".trimIndent()
        )
        db.execSQL("CREATE INDEX jobs_state_updated ON jobs(state, updated_at)")
    }

    override fun onUpgrade(db: SQLiteDatabase, oldVersion: Int, newVersion: Int) {
        if (oldVersion < 2) {
            db.execSQL("ALTER TABLE jobs ADD COLUMN stage TEXT NOT NULL DEFAULT 'queued'")
            db.execSQL("ALTER TABLE jobs ADD COLUMN progress INTEGER NOT NULL DEFAULT 0")
            db.execSQL("ALTER TABLE jobs ADD COLUMN attempt_count INTEGER NOT NULL DEFAULT 0")
            db.execSQL("ALTER TABLE jobs ADD COLUMN checkpoint_json TEXT")
        }
    }

    fun enqueue(jobId: String, payload: String) {
        val values = ContentValues().apply {
            put("job_id", jobId)
            put("payload", payload)
            put("state", "queued")
            put("updated_at", System.currentTimeMillis())
            putNull("last_error")
            put("stage", "queued")
            put("progress", 0)
            put("attempt_count", 0)
            putNull("checkpoint_json")
        }
        writableDatabase.insertWithOnConflict("jobs", null, values, SQLiteDatabase.CONFLICT_REPLACE)
    }

    fun updateState(jobId: String, state: String, error: String? = null) {
        val values = ContentValues().apply {
            put("state", state)
            put("updated_at", System.currentTimeMillis())
            if (error == null) putNull("last_error") else put("last_error", error)
        }
        writableDatabase.update("jobs", values, "job_id=?", arrayOf(jobId))
    }

    fun updateProgress(jobId: String, percent: Int, stage: String) {
        val values = ContentValues().apply {
            put("progress", percent.coerceIn(0, 100))
            put("stage", stage.take(120))
            put("updated_at", System.currentTimeMillis())
        }
        writableDatabase.update("jobs", values, "job_id=?", arrayOf(jobId))
    }

    fun saveCheckpoint(jobId: String, checkpointJson: String, stage: String, progress: Int) {
        val values = ContentValues().apply {
            put("checkpoint_json", checkpointJson)
            put("stage", stage.take(120))
            put("progress", progress.coerceIn(0, 100))
            put("updated_at", System.currentTimeMillis())
        }
        writableDatabase.update("jobs", values, "job_id=?", arrayOf(jobId))
    }

    fun beginAttempt(jobId: String) {
        writableDatabase.execSQL(
            "UPDATE jobs SET attempt_count=attempt_count+1, state='running', updated_at=? WHERE job_id=?",
            arrayOf(System.currentTimeMillis(), jobId)
        )
    }

    /** Jobs left running by process death are made visible for explicit recovery. */
    fun markInterrupted() {
        val values = ContentValues().apply {
            put("state", "interrupted")
            put("last_error", "The app process ended before this job reported completion.")
            put("updated_at", System.currentTimeMillis())
        }
        writableDatabase.update("jobs", values, "state=?", arrayOf("running"))
    }

    fun recoverableJobs(): List<StoredProcessingJob> =
        readableDatabase.query(
            "jobs",
            arrayOf("job_id", "payload", "state", "stage", "progress", "updated_at", "attempt_count", "checkpoint_json", "last_error"),
            "state IN (?, ?, ?)",
            arrayOf("queued", "interrupted", "paused"),
            null, null, "updated_at ASC"
        ).use { cursor ->
            buildList {
                while (cursor.moveToNext()) {
                    add(
                        StoredProcessingJob(
                            jobId = cursor.getString(0),
                            payload = cursor.getString(1),
                            state = cursor.getString(2),
                            stage = cursor.getString(3),
                            progress = cursor.getInt(4),
                            updatedAt = cursor.getLong(5),
                            attemptCount = cursor.getInt(6),
                            checkpointJson = if (cursor.isNull(7)) null else cursor.getString(7),
                            lastError = if (cursor.isNull(8)) null else cursor.getString(8)
                        )
                    )
                }
            }
        }

    /** Recent native jobs for the on-device recovery panel. Large checkpoint payloads are omitted. */
    fun recentJobs(limit: Int = 50): List<StoredProcessingJob> =
        readableDatabase.query(
            "jobs",
            arrayOf("job_id", "payload", "state", "stage", "progress", "updated_at", "attempt_count", "checkpoint_json", "last_error"),
            null, null, null, null, "updated_at DESC", limit.coerceIn(1, 100).toString()
        ).use { cursor ->
            buildList {
                while (cursor.moveToNext()) {
                    add(
                        StoredProcessingJob(
                            jobId = cursor.getString(0),
                            payload = cursor.getString(1),
                            state = cursor.getString(2),
                            stage = cursor.getString(3),
                            progress = cursor.getInt(4),
                            updatedAt = cursor.getLong(5),
                            attemptCount = cursor.getInt(6),
                            checkpointJson = if (cursor.isNull(7)) null else cursor.getString(7),
                            lastError = if (cursor.isNull(8)) null else cursor.getString(8)
                        )
                    )
                }
            }
        }

    fun payload(jobId: String): String? =
        readableDatabase.query(
            "jobs", arrayOf("payload"), "job_id=?", arrayOf(jobId),
            null, null, null
        ).use { cursor -> if (cursor.moveToFirst()) cursor.getString(0) else null }

    fun state(jobId: String): String? =
        readableDatabase.query(
            "jobs", arrayOf("state"), "job_id=?", arrayOf(jobId),
            null, null, null
        ).use { cursor -> if (cursor.moveToFirst()) cursor.getString(0) else null }
}
