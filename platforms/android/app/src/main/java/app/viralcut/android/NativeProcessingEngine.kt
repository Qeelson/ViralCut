package app.viralcut.android

import android.content.Context

/**
 * Native media engines implement this boundary. The browser/WebView engine is deliberately
 * not treated as a background engine because it can be suspended with its Activity.
 */
interface NativeProcessingEngine {
    fun run(jobId: String, serializedJob: String, callbacks: Callbacks)
    fun cancel(jobId: String)

    interface Callbacks {
        fun onProgress(percent: Int, stage: String)
        fun onCheckpoint(checkpointJson: String, stage: String, percent: Int)
        fun onCompleted()
        fun onFailed(message: String)
    }
}

/**
 * No native codec/AI engine is bundled yet. Returning null makes the service report that
 * background execution is unavailable instead of pretending a WebView task is continuing.
 */
object NativeProcessingEngineProvider {
    fun create(context: Context): NativeProcessingEngine? = null
}
