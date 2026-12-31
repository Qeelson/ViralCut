package app.viralcut.android

import android.annotation.SuppressLint
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.webkit.JavascriptInterface
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import android.app.Activity
import android.app.Activity.RESULT_OK
import android.content.Intent
import java.io.FileInputStream
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import androidx.webkit.WebViewAssetLoader
import org.json.JSONObject
import java.io.ByteArrayInputStream
import java.io.File

class MainActivity : Activity() {
    private lateinit var webView: WebView
    private lateinit var assetLoader: WebViewAssetLoader
    private lateinit var sourceStore: NativeSourceStore
    private var pendingSaveFilename: String? = null
    private var pendingSaveFile: File? = null
    private var pendingSaveMime = "video/mp4"
    private var downloadFile: File? = null
    private var downloadName = ""
    private var pendingFileChooser: ValueCallback<Array<Uri>>? = null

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
        // A WebChromeClient enables confirm() dialogs; file inputs also need a chooser.
        webView.webChromeClient = object : WebChromeClient() {
            override fun onShowFileChooser(view: WebView, callback: ValueCallback<Array<Uri>>, params: FileChooserParams): Boolean {
                pendingFileChooser?.onReceiveValue(null)
                pendingFileChooser = callback
                return try {
                    startActivityForResult(params.createIntent(), REQUEST_FILE_CHOOSER)
                    true
                } catch (error: Exception) {
                    pendingFileChooser = null
                    false
                }
            }
        }
        webView.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? {
                val uri = request.url
                // Only the pinned speech-model download may leave the app.
                if (request.method == "GET" && uri.toString() == MODEL_URL) return null
                if (request.method == "GET" && uri.toString() == LATEST_URL) return null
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
        if (requestCode == REQUEST_FILE_CHOOSER) {
            pendingFileChooser?.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(resultCode, data))
            pendingFileChooser = null
            return
        }
        if (requestCode == REQUEST_SAVE_CLIP) {
            val source = pendingSaveFile
            val filename = pendingSaveFilename
            pendingSaveFile = null
            pendingSaveFilename = null
            if (resultCode != RESULT_OK || source == null || filename == null) {
                dispatchSaveResult(JSONObject().put("ok", false).put("cancelled", true).put("error", "Save cancelled."))
                return
            }
            val destination = data?.data
            if (destination == null) {
                dispatchSaveResult(JSONObject().put("ok", false).put("error", "No save location was selected."))
                return
            }
            Thread {
                try {
                    val copiedBytes = contentResolver.openOutputStream(destination, "w")?.use { output ->
                        FileInputStream(source).use { input ->
                            val buffer = ByteArray(1024 * 1024)
                            var total = 0L
                            while (true) {
                                val count = input.read(buffer)
                                if (count < 0) break
                                output.write(buffer, 0, count)
                                total += count
                            }
                            output.flush()
                            total
                        }
                    } ?: error("Android could not open the selected save location.")
                    require(copiedBytes == source.length()) { "The saved clip size did not match the original. Please try again." }
                    dispatchSaveResult(JSONObject().put("ok", true).put("filename", filename).put("bytes", copiedBytes))
                } catch (error: Exception) {
                    dispatchSaveResult(JSONObject().put("ok", false).put("error", error.message ?: "Could not save the clip."))
                }
            }.start()
            return
        }
        if (requestCode != REQUEST_PICK_VIDEO) return
        val uri = if (resultCode == RESULT_OK) data?.data else null
        if (uri == null) {
            // The page is waiting for an answer, so report a closed picker too.
            dispatchSourceResult(JSONObject().put("ok", false).put("error", "No video chosen."))
            return
        }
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

    private fun dispatchSaveResult(detail: JSONObject) {
        if (!::webView.isInitialized) return
        runOnUiThread {
            webView.evaluateJavascript("window.dispatchEvent(new CustomEvent('viralcut-native-clip-saved',{detail:$detail}));", null)
        }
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
                try {
                    startActivityForResult(intent, REQUEST_PICK_VIDEO)
                } catch (error: Exception) {
                    dispatchSourceResult(JSONObject().put("ok", false).put("error", "This phone has no file picker: ${error.message}"))
                }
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
        fun nativeClips(jobId: String): String {
            return try {
                require(jobId.matches(Regex("^[A-Za-z0-9_-]{1,128}$"))) { "Invalid job id." }
                val jobRoot = File(filesDir, "processing-jobs/$jobId").canonicalFile
                require(jobRoot.isDirectory && jobRoot.parentFile == File(filesDir, "processing-jobs").canonicalFile) { "The native job output directory is unavailable." }
                val manifest = (listOf(jobRoot) + (jobRoot.listFiles()?.filter { it.isDirectory }
                    ?.sortedByDescending { File(it, "final-clips.json").lastModified() } ?: emptyList()))
                    .map { File(it, "final-clips.json").canonicalFile }
                    .firstOrNull { it.isFile && it.parentFile?.parentFile == jobRoot }
                    ?: error("No completed native clip manifest exists for this job.")
                val clipRoot = manifest.parentFile!!
                val source = JSONObject(manifest.readText(Charsets.UTF_8))
                val clips = source.optJSONArray("clips") ?: org.json.JSONArray()
                val listed = org.json.JSONArray()
                for (index in 0 until clips.length()) {
                    val clip = clips.getJSONObject(index)
                    val filename = clip.optString("relativePath")
                    require(filename.matches(Regex("^clip-[0-9]{1,4}\\.mp4$"))) { "The native clip manifest contains an invalid filename." }
                    val file = File(clipRoot, filename).canonicalFile
                    require(file.parentFile == clipRoot && file.isFile && file.length() > 0L) { "A native clip file is missing or invalid." }
                    val uri = FileProvider.getUriForFile(this@MainActivity, "$packageName.files", file)
                    listed.put(JSONObject()
                        .put("title", clip.optString("title", "Suggested clip"))
                        .put("filename", filename)
                        .put("bytes", file.length())
                        .put("durationMs", clip.optLong("durationMs"))
                        .put("sourceStartMs", clip.optLong("sourceStartMs"))
                        .put("sourceEndMs", clip.optLong("sourceEndMs"))
                        .put("audioIncluded", clip.optBoolean("audioIncluded"))
                        .put("contentUri", uri.toString()))
                }
                JSONObject().put("ok", true).put("jobId", jobId).put("clips", listed).toString()
            } catch (error: Exception) {
                JSONObject().put("ok", false)
                    .put("error", error.message ?: "Could not list native clips.").toString()
            }
        }

        @JavascriptInterface
        fun openNativeClip(jobId: String, filename: String): String {
            return launchNativeClip(jobId, filename, false)
        }

        @JavascriptInterface
        fun shareNativeClip(jobId: String, filename: String): String {
            return launchNativeClip(jobId, filename, true)
        }

        private fun launchNativeClip(jobId: String, filename: String, share: Boolean): String {
            return try {
                require(jobId.matches(Regex("^[A-Za-z0-9_-]{1,128}$"))) { "Invalid job id." }
                require(filename.matches(Regex("^clip-[0-9]{1,4}\\.mp4$"))) { "Invalid clip filename." }
                val jobRoot = File(filesDir, "processing-jobs/$jobId").canonicalFile
                require(jobRoot.isDirectory && jobRoot.parentFile == File(filesDir, "processing-jobs").canonicalFile) { "The native job output directory is unavailable." }
                val clipRoot = (listOf(jobRoot) + (jobRoot.listFiles()?.filter { it.isDirectory }
                    ?.sortedByDescending { File(it, "final-clips.json").lastModified() } ?: emptyList()))
                    .firstOrNull { directory ->
                        val manifest = File(directory, "final-clips.json").canonicalFile
                        manifest.isFile && manifest.parentFile?.parentFile == jobRoot
                    } ?: error("No completed native clip manifest exists for this job.")
                val file = File(clipRoot, filename).canonicalFile
                require(file.parentFile == clipRoot && file.isFile && file.length() > 0L) { "The requested native clip is unavailable." }
                val uri = FileProvider.getUriForFile(this@MainActivity, "$packageName.files", file)
                val intent = if (share) {
                    Intent(Intent.ACTION_SEND).apply {
                        type = "video/mp4"
                        putExtra(Intent.EXTRA_STREAM, uri)
                        clipData = android.content.ClipData.newUri(contentResolver, filename, uri)
                    }
                } else {
                    Intent(Intent.ACTION_VIEW).apply {
                        setDataAndType(uri, "video/mp4")
                        clipData = android.content.ClipData.newUri(contentResolver, filename, uri)
                    }
                }.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                runOnUiThread { startActivity(Intent.createChooser(intent, if (share) "Share ViralCut clip" else "Play ViralCut clip")) }
                JSONObject().put("accepted", true).put("filename", filename).toString()
            } catch (error: Exception) {
                JSONObject().put("accepted", false)
                    .put("error", error.message ?: "Could not open native clip.").toString()
            }
        }

        @JavascriptInterface
        fun saveNativeClip(jobId: String, filename: String): String {
            return try {
                require(jobId.matches(Regex("^[A-Za-z0-9_-]{1,128}$"))) { "Invalid job id." }
                require(filename.matches(Regex("^clip-[0-9]{1,4}\\.mp4$"))) { "Invalid clip filename." }
                val jobRoot = File(filesDir, "processing-jobs/$jobId").canonicalFile
                require(jobRoot.isDirectory && jobRoot.parentFile == File(filesDir, "processing-jobs").canonicalFile) { "The native job output directory is unavailable." }
                val clipRoot = (listOf(jobRoot) + (jobRoot.listFiles()?.filter { it.isDirectory }
                    ?.sortedByDescending { File(it, "final-clips.json").lastModified() } ?: emptyList()))
                    .firstOrNull { directory ->
                        val manifest = File(directory, "final-clips.json").canonicalFile
                        manifest.isFile && manifest.parentFile?.parentFile == jobRoot
                    } ?: error("No completed native clip manifest exists for this job.")
                val file = File(clipRoot, filename).canonicalFile
                require(file.parentFile == clipRoot && file.isFile && file.length() > 0L) { "The requested native clip is unavailable." }
                pendingSaveFile = file
                pendingSaveFilename = filename
                pendingSaveMime = "video/mp4"
                runOnUiThread {
                    val intent = Intent(Intent.ACTION_CREATE_DOCUMENT).apply {
                        addCategory(Intent.CATEGORY_OPENABLE)
                        type = "video/mp4"
                        putExtra(Intent.EXTRA_TITLE, filename)
                    }
                    startActivityForResult(intent, REQUEST_SAVE_CLIP)
                }
                JSONObject().put("accepted", true).put("filename", filename).toString()
            } catch (error: Exception) {
                JSONObject().put("accepted", false).put("error", error.message ?: "Could not save native clip.").toString()
            }
        }

        // The WebView cannot download blob: URLs, so the page streams them here.
        @JavascriptInterface
        fun beginDownload(filename: String): Boolean {
            downloadName = filename.replace(Regex("[^A-Za-z0-9._ -]"), "_").take(120).ifBlank { "viralcut-file" }
            downloadFile = File(cacheDir, "viralcut-download").apply { writeBytes(ByteArray(0)) }
            return true
        }

        @JavascriptInterface
        fun appendDownload(base64: String): Boolean {
            val file = downloadFile ?: return false
            file.appendBytes(android.util.Base64.decode(base64, android.util.Base64.DEFAULT))
            return true
        }

        @JavascriptInterface
        fun finishDownload(mimeType: String): Boolean {
            val file = downloadFile ?: return false
            downloadFile = null
            pendingSaveFile = file
            pendingSaveFilename = downloadName
            pendingSaveMime = mimeType.ifBlank { "application/octet-stream" }
            runOnUiThread {
                val intent = Intent(Intent.ACTION_CREATE_DOCUMENT).apply {
                    addCategory(Intent.CATEGORY_OPENABLE)
                    type = pendingSaveMime
                    putExtra(Intent.EXTRA_TITLE, pendingSaveFilename)
                }
                startActivityForResult(intent, REQUEST_SAVE_CLIP)
            }
            return true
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
        fun buildNumber(): Int = packageManager.getPackageInfo(packageName, 0).let {
            if (android.os.Build.VERSION.SDK_INT >= 28) it.longVersionCode.toInt() else @Suppress("DEPRECATION") it.versionCode
        }

        // Opens the phone's browser, which downloads the APK and can cancel it.
        @JavascriptInterface
        fun downloadUpdate(build: Int): Boolean {
            val url = "https://github.com/Qeelson/ViralCut/releases/download/android-build-$build/ViralCut.apk"
            runOnUiThread {
                try {
                    startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)))
                } catch (error: Exception) {
                    android.widget.Toast.makeText(this@MainActivity, "No browser can open the download.", android.widget.Toast.LENGTH_LONG).show()
                }
            }
            return true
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
        private const val REQUEST_SAVE_CLIP = 6102
        private const val REQUEST_FILE_CHOOSER = 6103
        // Must match sourceUrl in app/speech/speech-engine.js.
        private const val LATEST_URL = "https://raw.githubusercontent.com/Qeelson/ViralCut/app-version/latest.json"
        private const val MODEL_URL = "https://huggingface.co/ggerganov/whisper.cpp/resolve/5359861c739e955e79d9a303bcbc70fb988958b1/ggml-tiny.bin"
    }
}
