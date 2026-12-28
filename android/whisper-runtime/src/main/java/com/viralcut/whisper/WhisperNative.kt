package com.viralcut.whisper

/**
 * Thin JNI surface for the packaged whisper.cpp library.
 * Call from a worker thread, never from Android's main thread.
 */
internal object WhisperNative {
    init {
        System.loadLibrary("viralcut_whisper_jni")
    }

    external fun nativeCreate(modelPath: String, threads: Int): Long
    external fun nativeTranscribe(
        handle: Long,
        pcm16kMonoFloat: FloatArray,
        language: String,
        translateToEnglish: Boolean,
        threads: Int
    ): String?

    external fun nativeResetAbort(handle: Long)
    external fun nativeAbort(handle: Long)
    external fun nativeFree(handle: Long)
}
