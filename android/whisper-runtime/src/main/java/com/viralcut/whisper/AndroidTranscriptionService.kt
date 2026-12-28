package com.viralcut.whisper

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Implement this interface on the Android Application class. The host must load the
 * durable job/checkpoint, resolve local media and verified model references, and
 * invoke AndroidWhisperRuntime from this service's worker thread.
 *
 * cancelTranscriptionJob must be non-blocking: signal the native abort immediately.
 * The running job must persist its safe checkpoint as it unwinds from the cancelled chunk.
 */
interface AndroidTranscriptionJobHost {
    /** Mark jobs left running by a dead process as paused before attempting a resume. */
    fun recoverInterruptedJobs()
    fun runTranscriptionJob(jobId: String, reportProgress: (String) -> Unit)
    fun cancelTranscriptionJob(jobId: String)
}

class AndroidTranscriptionService : Service() {
    private val executor: ExecutorService = Executors.newSingleThreadExecutor { runnable ->
        Thread(runnable, "ViralCut-ASR").apply { isDaemon = false }
    }
    private val stopping = AtomicBoolean(false)
    @Volatile private var activeJobId: String? = null
    @Volatile private var foregroundStarted = false

    override fun onCreate() {
        super.onCreate()
        createNotificationChannel()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_CANCEL -> {
                cancelActiveJob()
                return START_NOT_STICKY
            }
            ACTION_START -> {
                val jobId = intent.getStringExtra(EXTRA_JOB_ID)
                if (jobId.isNullOrBlank() || !jobId.matches(Regex("[A-Za-z0-9][A-Za-z0-9._:-]{2,127}"))) {
                    stopSelf(startId)
                    return START_NOT_STICKY
                }
                if (activeJobId != null) {
                    // This service intentionally runs one native inference job at a time.
                    stopSelf(startId)
                    return START_NOT_STICKY
                }
                activeJobId = jobId
                stopping.set(false)
                startProcessingForeground()
                executor.execute {
                    try {
                        val host = application as? AndroidTranscriptionJobHost
                            ?: error("Android Application must implement AndroidTranscriptionJobHost.")
                        host.recoverInterruptedJobs()
                        host.runTranscriptionJob(jobId) { message ->
                            if (!stopping.get()) updateNotification(message)
                        }
                    } catch (error: Exception) {
                        updateNotification("Processing paused or failed. Your saved checkpoint can be recovered.")
                    } finally {
                        activeJobId = null
                        if (foregroundStarted) {
                            stopForeground(STOP_FOREGROUND_REMOVE)
                            foregroundStarted = false
                        }
                        stopSelf(startId)
                    }
                }
            }
            else -> {
                stopSelf(startId)
                return START_NOT_STICKY
            }
        }
        return START_NOT_STICKY
    }

    private fun startProcessingForeground() {
        val notification = buildNotification("Preparing local transcription…")
        if (Build.VERSION.SDK_INT >= 35) {
            startForeground(
                NOTIFICATION_ID,
                notification,
                ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROCESSING
            )
        } else {
            startForeground(NOTIFICATION_ID, notification)
        }
        foregroundStarted = true
    }

    private fun cancelActiveJob() {
        val jobId = activeJobId ?: return
        if (stopping.compareAndSet(false, true)) {
            (application as? AndroidTranscriptionJobHost)?.cancelTranscriptionJob(jobId)
            updateNotification("Cancelling. Saving the latest safe checkpoint…")
        }
    }

    private fun createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val channel = NotificationChannel(
                CHANNEL_ID, "ViralCut processing", NotificationManager.IMPORTANCE_LOW
            ).apply { description = "Shows active local video and transcription processing." }
            getSystemService(NotificationManager::class.java).createNotificationChannel(channel)
        }
    }

    private fun buildNotification(message: String): Notification {
        val cancelIntent = Intent(this, AndroidTranscriptionService::class.java).apply {
            action = ACTION_CANCEL
        }
        val cancelPending = PendingIntent.getService(
            this, 2, cancelIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(android.R.drawable.stat_sys_download)
            .setContentTitle("ViralCut is processing locally")
            .setContentText(message.take(120))
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .addAction(0, "Cancel", cancelPending)
            .build()
    }

    private fun updateNotification(message: String) {
        if (!foregroundStarted) return
        getSystemService(NotificationManager::class.java)
            .notify(NOTIFICATION_ID, buildNotification(message))
    }

    /** Android 15 mediaProcessing FGS timeout callback. Stop promptly; host checkpoint is mandatory. */
    override fun onTimeout(startId: Int, fgsType: Int) {
        cancelActiveJob()
        if (foregroundStarted) {
            stopForeground(STOP_FOREGROUND_REMOVE)
            foregroundStarted = false
        }
        stopSelf(startId)
    }

    override fun onDestroy() {
        stopping.set(true)
        activeJobId?.let { (application as? AndroidTranscriptionJobHost)?.cancelTranscriptionJob(it) }
        executor.shutdownNow()
        super.onDestroy()
    }

    override fun onBind(intent: Intent?): IBinder? = null

    companion object {
        private const val CHANNEL_ID = "viralcut-local-processing"
        private const val NOTIFICATION_ID = 4102
        private const val ACTION_START = "com.viralcut.whisper.action.START_TRANSCRIPTION"
        private const val ACTION_CANCEL = "com.viralcut.whisper.action.CANCEL_TRANSCRIPTION"
        private const val EXTRA_JOB_ID = "com.viralcut.whisper.extra.JOB_ID"

        /** Call directly from an explicit user action while the app is visible. */
        fun start(context: Context, jobId: String) {
            require(jobId.isNotBlank())
            val intent = Intent(context, AndroidTranscriptionService::class.java).apply {
                action = ACTION_START
                putExtra(EXTRA_JOB_ID, jobId)
            }
            ContextCompat.startForegroundService(context, intent)
        }

        fun cancel(context: Context) {
            context.startService(Intent(context, AndroidTranscriptionService::class.java).apply {
                action = ACTION_CANCEL
            })
        }
    }
}
