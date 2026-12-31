package app.viralcut.android

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import androidx.core.app.NotificationCompat

class ViralCutProcessingService : Service() {
    private lateinit var store: ProcessingJobStore
    private var engine: NativeProcessingEngine? = null

    override fun onCreate() {
        super.onCreate()
        store = ProcessingJobStore(this)
        createNotificationChannel()
        engine = NativeProcessingEngineProvider.create(this)
        store.markInterrupted()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_ENQUEUE -> enqueue(intent, startId)
            ACTION_CANCEL -> cancel(intent, startId)
            else -> stopSelf(startId)
        }
        return START_NOT_STICKY
    }

    private fun enqueue(intent: Intent, startId: Int) {
        val jobId = intent.getStringExtra(EXTRA_JOB_ID)?.takeIf { it.isNotBlank() }
        val payload = intent.getStringExtra(EXTRA_JOB_PAYLOAD)
        if (jobId == null || payload.isNullOrBlank()) {
            stopSelf(startId)
            return
        }

        store.enqueue(jobId, payload)
        startForegroundCompat(notification("Preparing local processing", "Saving job $jobId"))
        val processor = engine
        if (processor == null) {
            val reason = "Native media engine is not installed in this build. The browser worker cannot guarantee screen-off processing."
            store.updateState(jobId, "blocked", reason)
            updateNotification(notification("Background processing unavailable", reason))
            stopForeground(STOP_FOREGROUND_REMOVE)
            stopSelf(startId)
            return
        }

        store.beginAttempt(jobId)
        processor.run(jobId, payload, object : NativeProcessingEngine.Callbacks {
            override fun onProgress(percent: Int, stage: String) {
                store.updateProgress(jobId, percent, stage)
                updateNotification(notification("Processing $percent%", stage))
            }

            override fun onCheckpoint(checkpointJson: String, stage: String, percent: Int) {
                store.saveCheckpoint(jobId, checkpointJson, stage, percent)
            }

            override fun onOutputsReady(message: String) {
                store.updateProgress(jobId, 100, "Playable MP4 clips ready")
                store.updateState(jobId, "clips-ready", message)
                updateNotification(notification("ViralCut clips ready", message))
                stopForeground(STOP_FOREGROUND_REMOVE)
                stopSelf(startId)
            }

            override fun onCompleted() {
                store.updateState(jobId, "succeeded")
                updateNotification(notification("Clip processing complete", "Your local job has finished."))
                stopForeground(STOP_FOREGROUND_REMOVE)
                stopSelf(startId)
            }

            override fun onFailed(message: String) {
                // The engine reports a user cancellation as a failure; keep it cancelled.
                if (store.state(jobId) != "cancelled") {
                    store.updateState(jobId, "failed", message)
                    updateNotification(notification("Processing failed", message))
                }
                stopForeground(STOP_FOREGROUND_REMOVE)
                stopSelf(startId)
            }
        })
    }

    private fun cancel(intent: Intent, startId: Int) {
        val jobId = intent.getStringExtra(EXTRA_JOB_ID)
        if (jobId != null) {
            engine?.cancel(jobId)
            store.updateState(jobId, "cancelled")
        }
        stopSelf(startId)
    }

    private fun startForegroundCompat(notification: Notification) {
        if (Build.VERSION.SDK_INT >= 35) {
            startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROCESSING)
        } else if (Build.VERSION.SDK_INT >= 29) {
            startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC)
        } else {
            startForeground(NOTIFICATION_ID, notification)
        }
    }

    private fun notification(title: String, message: String): Notification {
        val openApp = PendingIntent.getActivity(
            this, 0, Intent(this, MainActivity::class.java),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(android.R.drawable.stat_sys_upload)
            .setContentTitle(title)
            .setContentText(message.take(180))
            .setStyle(NotificationCompat.BigTextStyle().bigText(message))
            .setContentIntent(openApp)
            .setOngoing(title.startsWith("Processing") || title.startsWith("Preparing"))
            .setOnlyAlertOnce(true)
            .build()
    }

    private fun updateNotification(notification: Notification) {
        getSystemService(NotificationManager::class.java).notify(NOTIFICATION_ID, notification)
    }

    private fun createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= 26) {
            val channel = NotificationChannel(CHANNEL_ID, "Video processing", NotificationManager.IMPORTANCE_LOW)
            getSystemService(NotificationManager::class.java).createNotificationChannel(channel)
        }
    }

    override fun onBind(intent: Intent?): IBinder? = null

    companion object {
        const val ACTION_ENQUEUE = "app.viralcut.android.ENQUEUE"
        const val ACTION_CANCEL = "app.viralcut.android.CANCEL"
        const val EXTRA_JOB_ID = "job_id"
        const val EXTRA_JOB_PAYLOAD = "job_payload"
        private const val CHANNEL_ID = "viralcut_processing"
        private const val NOTIFICATION_ID = 4102
    }
}
