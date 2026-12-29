package app.viralcut.android

import android.annotation.SuppressLint
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.webkit.JavascriptInterface
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import androidx.webkit.WebViewAssetLoader
import org.json.JSONObject
import java.io.ByteArrayInputStream

class MainActivity : AppCompatActivity() {
    private lateinit var webView: WebView
    private lateinit var assetLoader: WebViewAssetLoader

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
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

    override fun onDestroy() {
        webView.removeJavascriptInterface("ViralCutNative")
        webView.destroy()
        super.onDestroy()
    }

    private inner class AndroidProcessingBridge {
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
            ContextCompat.startForegroundService(this@MainActivity, intent)
            return JSONObject().put("accepted", true).put("jobId", jobId).toString()
        }

        @JavascriptInterface
        fun capabilities(): String = JSONObject()
            .put("platform", "android-native")
            .put("foregroundService", true)
            .put("nativeMediaEngine", NativeProcessingEngineProvider.create(this@MainActivity) != null)
            .put("screenOffProcessing", false)
            .toString()
    }

    companion object {
        private const val ASSET_HOST = "appassets.androidplatform.net"
    }
}
