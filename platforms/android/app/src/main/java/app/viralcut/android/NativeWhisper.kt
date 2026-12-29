package app.viralcut.android

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest
import java.util.Locale

internal class NativeWhisperModelStore(context: Context) {
    private val modelFile = File(File(context.filesDir, "models"), MODEL_FILE)

    fun ensureModel(cancelled: () -> Boolean, progress: (Int, String) -> Unit): File {
        if (modelFile.isFile && modelFile.length() == MODEL_BYTES && sha256(modelFile) == MODEL_SHA256) {
            progress(100, "Verified cached Whisper Tiny model")
            return modelFile
        }
        modelFile.parentFile?.let { check(it.exists() || it.mkdirs()) { "Could not create local model storage." } }
        val partial = File(modelFile.parentFile, "$MODEL_FILE.download")
        partial.delete()
        val connection = (URL(MODEL_URL).openConnection() as HttpURLConnection).apply {
            connectTimeout = 20_000
            readTimeout = 60_000
            instanceFollowRedirects = true
        }
        try {
            connection.connect()
            check(connection.responseCode in 200..299) { "Whisper model download failed with HTTP ${connection.responseCode}." }
            val expectedLength = connection.contentLengthLong
            if (expectedLength > 0L) check(expectedLength == MODEL_BYTES) { "The model server returned an unexpected file size." }
            var total = 0L
            connection.inputStream.use { input ->
                FileOutputStream(partial).use { output ->
                    val buffer = ByteArray(256 * 1024)
                    while (true) {
                        if (cancelled()) throw InterruptedException("Whisper model download cancelled.")
                        val read = input.read(buffer)
                        if (read < 0) break
                        output.write(buffer, 0, read)
                        total += read
                        if (total > MODEL_BYTES) error("The downloaded Whisper model exceeds its pinned size.")
                        progress((total * 95 / MODEL_BYTES).toInt(), "Downloading Whisper Tiny model")
                    }
                    output.fd.sync()
                }
            }
            check(total == MODEL_BYTES) { "The downloaded Whisper model is incomplete." }
            check(sha256(partial) == MODEL_SHA256) { "The downloaded Whisper model failed its SHA-256 integrity check." }
            if (modelFile.exists()) modelFile.delete()
            check(partial.renameTo(modelFile)) { "Could not finalize the verified Whisper model." }
            progress(100, "Whisper Tiny model is ready")
            return modelFile
        } catch (error: Exception) {
            partial.delete()
            throw error
        } finally {
            connection.disconnect()
        }
    }

    private fun sha256(file: File): String {
        val digest = MessageDigest.getInstance("SHA-256")
        file.inputStream().use { input ->
            val buffer = ByteArray(256 * 1024)
            while (true) {
                val count = input.read(buffer)
                if (count < 0) break
                digest.update(buffer, 0, count)
            }
        }
        return digest.digest().joinToString("") { "%02x".format(Locale.ROOT, it) }
    }

    companion object {
        private const val MODEL_FILE = "ggml-tiny.bin"
        private const val MODEL_BYTES = 77_691_713L
        private const val MODEL_SHA256 = "be07e048e1e599ad46341c8d2a135645097a538221678b7acdd1b1919c6e1b21"
        private const val MODEL_URL = "https://huggingface.co/ggerganov/whisper.cpp/resolve/5359861c739e955e79d9a303bcbc70fb988958b1/ggml-tiny.bin"
    }
}

internal class NativeWhisper {
    external fun loadModel(modelPath: String): Boolean
    external fun transcribe(pcm: FloatArray, sampleRate: Int, language: String, threads: Int): String
    external fun unloadModel()

    companion object {
        init { System.loadLibrary("viralcut_whisper") }
    }
}

internal class NativeWhisperRunner(private val context: Context) {
    interface Callbacks {
        fun onProgress(percent: Int, stage: String)
        fun isCancelled(): Boolean
    }

    fun transcribeWav(
        wavFile: File,
        outputDirectory: File,
        language: String = "auto",
        callbacks: Callbacks
    ): File {
        val info = NativePcmAudioStore(context.filesDir).infoFromFile(wavFile)
        val model = NativeWhisperModelStore(context).ensureModel(callbacks::isCancelled, callbacks::onProgress)
        check(!callbacks.isCancelled()) { "Whisper transcription cancelled." }
        val runtime = try {
            NativeWhisper()
        } catch (error: LinkageError) {
            throw IllegalStateException("The Android Whisper native library is not packaged in this build. Build the app with the Android NDK enabled.", error)
        }
        check(runtime.loadModel(model.absolutePath)) { "whisper.cpp could not initialize the verified local model." }
        val allSegments = JSONArray()
        var detectedLanguage = if (language == "auto" || language.matches(Regex("^[a-z]{2,3}$"))) language else "auto"
        val chunkSeconds = 30
        val overlapSeconds = 3
        val chunkFrames = info.sampleRate.toLong() * chunkSeconds
        val overlapFrames = info.sampleRate.toLong() * overlapSeconds
        val stepFrames = chunkFrames - overlapFrames
        val chunks = maxOf(1L, kotlin.math.ceil(maxOf(0L, info.frames - overlapFrames).toDouble() / stepFrames).toLong())
        var chunkIndex = 0L
        try {
            NativePcmAudioStore(context.filesDir).openPcm(wavFile).use { pcm ->
                while (chunkIndex < chunks) {
                    check(!callbacks.isCancelled()) { "Whisper transcription cancelled." }
                    val startFrame = chunkIndex * stepFrames
                    val endFrame = minOf(info.frames, startFrame + chunkFrames)
                    val samples = readMono16k(pcm, info, startFrame, endFrame)
                    val response = JSONObject(runtime.transcribe(samples, 16_000, detectedLanguage, 2))
                    check(response.optBoolean("ok")) { response.optString("error", "Whisper inference failed.") }
                    if (detectedLanguage == "auto") detectedLanguage = response.optString("language", "auto")
                    val incoming = response.optJSONArray("segments") ?: JSONArray()
                    val localDurationMs = (endFrame - startFrame) * 1000L / info.sampleRate
                    for (i in 0 until incoming.length()) {
                        val segment = incoming.getJSONObject(i)
                        val startMs = segment.optLong("startMs", -1L)
                        val endMs = segment.optLong("endMs", -1L)
                        if (startMs < 0 || endMs < startMs || endMs > localDurationMs + 500L) continue
                        val midpoint = (startMs + endMs) / 2
                        if (chunkIndex > 0 && midpoint < overlapSeconds * 500L) continue
                        if (chunkIndex < chunks - 1 && midpoint >= localDurationMs - overlapSeconds * 500L) continue
                        allSegments.put(JSONObject()
                            .put("index", allSegments.length())
                            .put("text", segment.optString("text"))
                            .put("startMs", startFrame * 1000L / info.sampleRate + startMs)
                            .put("endMs", startFrame * 1000L / info.sampleRate + endMs))
                    }
                    chunkIndex++
                    callbacks.onProgress((chunkIndex * 100 / chunks).toInt(), "Transcribing audio part $chunkIndex of $chunks locally")
                }
            }
        } finally {
            runtime.unloadModel()
        }
        check(allSegments.length() > 0) { "Whisper completed but did not detect speech in this audio." }
        val text = buildString {
            for (i in 0 until allSegments.length()) {
                if (isNotEmpty()) append(' ')
                append(allSegments.getJSONObject(i).optString("text").trim())
            }
        }.replace(Regex("\\s+"), " ").trim()
        val result = JSONObject()
            .put("schemaVersion", 1)
            .put("timebase", "milliseconds")
            .put("timelineOrigin", "source-video")
            .put("engine", "whisper.cpp")
            .put("modelId", "whisper-tiny")
            .put("language", detectedLanguage)
            .put("sampleRate", 16_000)
            .put("channels", 1)
            .put("durationMs", info.frames * 1000L / info.sampleRate)
            .put("segmentCount", allSegments.length())
            .put("segments", allSegments)
            .put("text", text)
            .put("source", "android-native-whisper")
        val transcript = File(outputDirectory, "transcript.json")
        transcript.writeText(result.toString(), Charsets.UTF_8)
        return transcript
    }

    private fun readMono16k(
        pcm: java.io.RandomAccessFile,
        info: NativePcmAudioStore.WavInfo,
        startFrame: Long,
        endFrame: Long
    ): FloatArray {
        val inputFrames = (endFrame - startFrame).toInt()
        val outputFrames = maxOf(1, (inputFrames.toLong() * 16_000L / info.sampleRate).toInt())
        val source = ByteArray(inputFrames * info.blockAlign)
        pcm.seek(44L + startFrame * info.blockAlign)
        pcm.readFully(source)
        val view = java.nio.ByteBuffer.wrap(source).order(java.nio.ByteOrder.LITTLE_ENDIAN).asShortBuffer()
        val channels = info.channels
        val mono = FloatArray(inputFrames)
        for (frame in 0 until inputFrames) {
            var sum = 0f
            for (channel in 0 until channels) sum += view.get(frame * channels + channel) / 32768f
            mono[frame] = sum / channels
        }
        if (info.sampleRate == 16_000) return mono
        val output = FloatArray(outputFrames)
        val ratio = info.sampleRate / 16_000.0
        for (i in output.indices) {
            val position = i * ratio
            val left = minOf(inputFrames - 1, position.toInt())
            val right = minOf(inputFrames - 1, left + 1)
            val fraction = (position - left).toFloat()
            output[i] = mono[left] + (mono[right] - mono[left]) * fraction
        }
        return output
    }
}
