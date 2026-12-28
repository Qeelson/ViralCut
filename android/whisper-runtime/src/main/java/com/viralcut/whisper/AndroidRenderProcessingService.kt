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
 * User-started Android foreground service for local ViralCut video rendering.
 *
 * The Application host owns durable render jobs, source/artifact validation,
 * checkpoint persistence, the MediaCodec compositor/muxer pipeline, resource
 * rechecks and verified publication. This service only supplies lifecycle,
 * notification and cooperative-cancellation boundaries.
 */
interface AndroidRenderJobHost {
    fun recoverInterruptedRenderJobs()
    fun runRenderJob(jobId: String, reportProgress: (String) -> Unit)
    /** Must return promptly after signalling the active encoder/compositor to stop at a safe boundary. */
    fun requestRenderCancellation(jobId: String)
}

class AndroidRenderProcessingService : Service() {
    private val executor: ExecutorService = Executors.newSingleThreadExecutor { runnable ->
        Thread(runnable, "ViralCut-Render").apply { isDaemon = false }
    }
    private val cancellationRequested = AtomicBoolean(false)
    @Volatile private var activeJobId: String? = null
    @Volatile private var foregroundStarted = false

    override fun onCreate() {
        super.onCreate()
        createNotificationChannel()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_CANCEL -> {
                cancelActiveRender()
                return START_NOT_STICKY
            }
            ACTION_START -> {
                val jobId = intent.getStringExtra(EXTRA_JOB_ID)
                if (jobId.isNullOrBlank() ||
                    !jobId.matches(Regex("[A-Za-z0-9][A-Za-z0-9._:-]{2,127}"))) {
                    stopSelf(startId)
                    return START_NOT_STICKY
                }
                if (activeJobId != null) {
                    updateNotification("Another render is already active. This job remains queued.")
                    return START_NOT_STICKY
                }
                activeJobId = jobId
                cancellationRequested.set(false)
                try {
                    startRenderForeground()
                } catch (error: Exception) {
                    activeJobId = null
                    stopSelf(startId)
                    throw error
                }
                executor.execute {
                    try {
                        val host = application as? AndroidRenderJobHost
                            ?: error("Android Application must implement AndroidRenderJobHost.")
                        host.recoverInterruptedRenderJobs()
                        check(!cancellationRequested.get()) { "Render cancelled before startup." }
                        host.runRenderJob(jobId) { message ->
                            if (!cancellationRequested.get()) updateNotification(message)
                        }
                    } catch (error: Exception) {
                        updateNotification("Render paused or failed. Check the job for a recoverable checkpoint.")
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

    private fun startRenderForeground() {
        val notification = buildNotification("Preparing local video render…")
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

    private fun cancelActiveRender() {
        val jobId = activeJobId ?: return
        if (cancellationRequested.compareAndSet(false, true)) {
            (application as? AndroidRenderJobHost)?.requestRenderCancellation(jobId)
            updateNotification("Cancelling at a safe render boundary and saving progress…")
        }
    }

    private fun createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val channel = NotificationChannel(
                CHANNEL_ID,
                "ViralCut video rendering",
                NotificationManager.IMPORTANCE_LOW
            ).apply { description = "Shows active local video rendering and cancellation controls." }
            getSystemService(NotificationManager::class.java).createNotificationChannel(channel)
        }
    }

    private fun buildNotification(message: String): Notification {
        val cancelIntent = Intent(this, AndroidRenderProcessingService::class.java).apply {
            action = ACTION_CANCEL
        }
        val cancelPending = PendingIntent.getService(
            this,
            3,
            cancelIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(android.R.drawable.stat_sys_download)
            .setContentTitle("ViralCut is rendering locally")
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

    /** Android mediaProcessing foreground-service time limit: request a safe checkpoint and stop. */
    override fun onTimeout(startId: Int, fgsType: Int) {
        cancelActiveRender()
        if (foregroundStarted) {
            stopForeground(STOP_FOREGROUND_REMOVE)
            foregroundStarted = false
        }
        stopSelf(startId)
    }

    override fun onDestroy() {
        cancellationRequested.set(true)
        activeJobId?.let { (application as? AndroidRenderJobHost)?.requestRenderCancellation(it) }
        executor.shutdownNow()
        super.onDestroy()
    }

    override fun onBind(intent: Intent?): IBinder? = null

    companion object {
        private const val CHANNEL_ID = "viralcut-local-rendering"
        private const val NOTIFICATION_ID = 4103
        private const val ACTION_START = "com.viralcut.whisper.action.START_RENDER"
        private const val ACTION_CANCEL = "com.viralcut.whisper.action.CANCEL_RENDER"
        private const val EXTRA_JOB_ID = "com.viralcut.whisper.extra.RENDER_JOB_ID"

        /** Invoke only from a clear user action while the application is eligible to start an FGS. */
        fun start(context: Context, jobId: String) {
            require(jobId.matches(Regex("[A-Za-z0-9][A-Za-z0-9._:-]{2,127}"))) {
                "Invalid render job ID."
            }
            val intent = Intent(context, AndroidRenderProcessingService::class.java).apply {
                action = ACTION_START
                putExtra(EXTRA_JOB_ID, jobId)
            }
            ContextCompat.startForegroundService(context, intent)
        }

        fun cancel(context: Context) {
            context.startService(Intent(context, AndroidRenderProcessingService::class.java).apply {
                action = ACTION_CANCEL
            })
        }
    }
}
