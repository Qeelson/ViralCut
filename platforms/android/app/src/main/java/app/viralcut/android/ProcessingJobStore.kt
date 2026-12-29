package app.viralcut.android

import android.content.ContentValues
import android.content.Context
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper

internal class ProcessingJobStore(context: Context) :
    SQLiteOpenHelper(context, "viralcut-jobs.db", null, 1) {

    override fun onCreate(db: SQLiteDatabase) {
        db.execSQL(
            """CREATE TABLE jobs (
                job_id TEXT PRIMARY KEY NOT NULL,
                payload TEXT NOT NULL,
                state TEXT NOT NULL,
                updated_at INTEGER NOT NULL,
                last_error TEXT
            )""".trimIndent()
        )
        db.execSQL("CREATE INDEX jobs_state_updated ON jobs(state, updated_at)")
    }

    override fun onUpgrade(db: SQLiteDatabase, oldVersion: Int, newVersion: Int) {
        // Future migrations must preserve queued jobs and their original payloads.
    }

    fun upsert(jobId: String, payload: String, state: String, error: String? = null) {
        val values = ContentValues().apply {
            put("job_id", jobId)
            put("payload", payload)
            put("state", state)
            put("updated_at", System.currentTimeMillis())
            put("last_error", error)
        }
        writableDatabase.insertWithOnConflict("jobs", null, values, SQLiteDatabase.CONFLICT_REPLACE)
    }

    fun updateState(jobId: String, state: String, error: String? = null) {
        val values = ContentValues().apply {
            put("state", state)
            put("updated_at", System.currentTimeMillis())
            put("last_error", error)
        }
        writableDatabase.update("jobs", values, "job_id=?", arrayOf(jobId))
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
