package app.viralcut.android

import android.annotation.SuppressLint
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.webkit.JavascriptInterface
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import android.app.Activity
import android.app.Activity.RESULT_OK
import android.content.Intent
import androidx.core.content.ContextCompat
import androidx.webkit.WebViewAssetLoader
import org.json.JSONObject
import java.io.ByteArrayInputStream

class MainActivity : Activity() {
    private lateinit var webView: WebView
    private lateinit var assetLoader: WebViewAssetLoader
    private lateinit var sourceStore: NativeSourceStore

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        sourceStore = NativeSourceStore(this)
        assetLoader = WebViewAssetLoader.Builder()
            .addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(this))
            .build()
        webView = WebView(this)
        webView.settings.javaScriptEnabled = true
        webView.settings.domStorageEnabled = true
        webView.settings.allowFileAccess = false
        webView.settings.allowContentAccess = false
        webView.addJavascriptInterface(AndroidProcessingBridge(), "ViralCutNative")
        webView.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? {
                val uri = request.url
                if (uri.scheme != "https" || uri.host != ASSET_HOST) {
                    return WebResourceResponse("text/plain", "UTF-8", 403, "Blocked", emptyMap(), ByteArrayInputStream(ByteArray(0)))
                }
                val response = assetLoader.shouldInterceptRequest(uri) ?: return null
                val headers = HashMap(response.responseHeaders ?: emptyMap())
                headers["Cross-Origin-Opener-Policy"] = "same-origin"
                headers["Cross-Origin-Embedder-Policy"] = "require-corp"
                headers["Cross-Origin-Resource-Policy"] = "same-origin"
                response.responseHeaders = headers
                return response
            }

            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                return request.url.host != ASSET_HOST || request.url.scheme != "https"
            }
        }
        setContentView(webView)
        webView.loadUrl("https://$ASSET_HOST/assets/index.html")
    }

    @Deprecated("Use Activity Result APIs when the host migrates to ComponentActivity.")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        if (requestCode != REQUEST_PICK_VIDEO || resultCode != RESULT_OK) return
        val uri = data?.data ?: return
        Thread {
            try {
                val imported = sourceStore.copyFromUri(uri)
                val detail = JSONObject()
                    .put("ok", true)
                    .put("sourceId", imported.sourceId)
                    .put("name", imported.displayName)
                    .put("mimeType", imported.mimeType)
                    .put("bytes", imported.byteSize)
                runOnUiThread { dispatchSourceResult(detail) }
            } catch (error: Exception) {
                val detail = JSONObject().put("ok", false)
                    .put("error", error.message ?: "Could not import the selected video.")
                runOnUiThread { dispatchSourceResult(detail) }
            }
        }.start()
    }

    private fun dispatchSourceResult(detail: JSONObject) {
        if (!::webView.isInitialized) return
        webView.evaluateJavascript(
            "window.dispatchEvent(new CustomEvent('viralcut-native-source-selected',{detail:$detail}));",
            null
        )
    }

    override fun onDestroy() {
        webView.removeJavascriptInterface("ViralCutNative")
        webView.destroy()
        super.onDestroy()
    }

    private inner class AndroidProcessingBridge {
        @JavascriptInterface
        fun pickVideo(): Boolean {
            runOnUiThread {
                val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
                    addCategory(Intent.CATEGORY_OPENABLE)
                    type = "video/*"
                    addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                }
                startActivityForResult(intent, REQUEST_PICK_VIDEO)
            }
            return true
        }

        @JavascriptInterface
        fun enqueueJob(serializedJob: String): String {
            return try {
                val job = JSONObject(serializedJob)
                val jobId = job.optString("id")
                require(jobId.isNotBlank()) { "Job id is required." }
                val intent = Intent(this@MainActivity, ViralCutProcessingService::class.java).apply {
                    action = ViralCutProcessingService.ACTION_ENQUEUE
                    putExtra(ViralCutProcessingService.EXTRA_JOB_ID, jobId)
                    putExtra(ViralCutProcessingService.EXTRA_JOB_PAYLOAD, serializedJob)
                }
                ContextCompat.startForegroundService(this@MainActivity, intent)
                JSONObject().put("accepted", true).put("jobId", jobId).toString()
            } catch (error: Exception) {
                JSONObject().put("accepted", false).put("error", error.message ?: "Could not queue job.").toString()
            }
        }

        @JavascriptInterface
        fun cancelJob(jobId: String): String {
            val intent = Intent(this@MainActivity, ViralCutProcessingService::class.java).apply {
                action = ViralCutProcessingService.ACTION_CANCEL
                putExtra(ViralCutProcessingService.EXTRA_JOB_ID, jobId)
            }
            startService(intent)
            return JSONObject().put("accepted", true).put("jobId", jobId).toString()
        }

        @JavascriptInterface
        fun nativePcmAudioInfo(jobId: String): String {
            return try {
                NativePcmAudioStore(filesDir).info(jobId).toString()
            } catch (error: Exception) {
                JSONObject().put("ok", false).put("error", error.message ?: "Could not read native PCM audio information.").toString()
            }
        }

        @JavascriptInterface
        fun readNativePcmAudioChunk(jobId: String, byteOffset: Long, byteLength: Int): String {
            return try {
                NativePcmAudioStore(filesDir).readChunk(jobId, byteOffset, byteLength).toString()
            } catch (error: Exception) {
                JSONObject().put("ok", false).put("error", error.message ?: "Could not read native PCM audio chunk.").toString()
            }
        }

        @JavascriptInterface
        fun nativeJobs(): String {
            return try {
                val jobs = org.json.JSONArray()
                ProcessingJobStore(this@MainActivity).recentJobs().forEach { job ->
                    jobs.put(JSONObject()
                        .put("jobId", job.jobId)
                        .put("state", job.state)
                        .put("stage", job.stage)
                        .put("progress", job.progress)
                        .put("updatedAt", job.updatedAt)
                        .put("attemptCount", job.attemptCount)
                        .put("hasCheckpoint", job.checkpointJson != null)
                        .put("lastError", job.lastError ?: JSONObject.NULL))
                }
                JSONObject().put("ok", true).put("jobs", jobs).toString()
            } catch (error: Exception) {
                JSONObject().put("ok", false)
                    .put("error", error.message ?: "Could not read native job history.").toString()
            }
        }

        @JavascriptInterface
        fun retryNativeJob(jobId: String): String {
            return try {
                require(jobId.matches(Regex("^[A-Za-z0-9_-]{1,128}$"))) { "Invalid job id." }
                val store = ProcessingJobStore(this@MainActivity)
                val state = store.state(jobId)
                require(state in setOf("paused", "interrupted", "failed")) {
                    "Only paused, interrupted, or failed jobs can be retried."
                }
                val payload = store.payload(jobId) ?: error("The saved job payload is unavailable.")
                val intent = Intent(this@MainActivity, ViralCutProcessingService::class.java).apply {
                    action = ViralCutProcessingService.ACTION_ENQUEUE
                    putExtra(ViralCutProcessingService.EXTRA_JOB_ID, jobId)
                    putExtra(ViralCutProcessingService.EXTRA_JOB_PAYLOAD, payload)
                }
                ContextCompat.startForegroundService(this@MainActivity, intent)
                JSONObject().put("accepted", true).put("jobId", jobId)
                    .put("retryMode", "restart-from-beginning").toString()
            } catch (error: Exception) {
                JSONObject().put("accepted", false)
                    .put("error", error.message ?: "Could not retry native job.").toString()
            }
        }

        @JavascriptInterface
        fun capabilities(): String = JSONObject()
            .put("platform", "android-native")
            .put("foregroundService", true)
            .put("sourcePicker", true)
            .put("nativeMediaEngine", NativeProcessingEngineProvider.isAvailable())
            .put("nativeMediaDemux", true)
            .put("nativePcmAudioRead", true)
            .put("nativeWhisper", true)
            .put("screenOffProcessing", false)
            .toString()
    }

    companion object {
        private const val ASSET_HOST = "appassets.androidplatform.net"
        private const val REQUEST_PICK_VIDEO = 6101
    }
}
