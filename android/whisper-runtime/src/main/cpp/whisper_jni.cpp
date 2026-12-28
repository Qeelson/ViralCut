#include <jni.h>
#include <whisper.h>

#include <algorithm>
#include <atomic>
#include <cstdint>
#include <memory>
#include <mutex>
#include <sstream>
#include <string>

namespace {
struct RuntimeContext {
    whisper_context * whisper = nullptr;
    std::atomic<bool> abortRequested{false};
    std::mutex executionMutex;
};

bool shouldAbort(void * userData) {
    auto * context = static_cast<RuntimeContext *>(userData);
    return context == nullptr || context->abortRequested.load(std::memory_order_relaxed);
}

std::string escapeJson(const char * value) {
    std::string out;
    if (value == nullptr) return out;
    for (const unsigned char ch : std::string(value)) {
        switch (ch) {
            case '"': out += "\\\""; break;
            case '\\': out += "\\\\"; break;
            case '\b': out += "\\b"; break;
            case '\f': out += "\\f"; break;
            case '\n': out += "\\n"; break;
            case '\r': out += "\\r"; break;
            case '\t': out += "\\t"; break;
            default:
                if (ch < 0x20) {
                    const char hex[] = "0123456789abcdef";
                    out += "\\u00";
                    out += hex[(ch >> 4) & 0xf];
                    out += hex[ch & 0xf];
                } else {
                    out += static_cast<char>(ch);
                }
        }
    }
    return out;
}

RuntimeContext * fromHandle(jlong handle) {
    return reinterpret_cast<RuntimeContext *>(static_cast<intptr_t>(handle));
}
}

extern "C" JNIEXPORT jlong JNICALL
Java_com_viralcut_whisper_WhisperNative_nativeCreate(JNIEnv * env, jobject, jstring modelPath, jint threads) {
    if (modelPath == nullptr) return 0;
    const char * path = env->GetStringUTFChars(modelPath, nullptr);
    if (path == nullptr) return 0;

    auto context = std::make_unique<RuntimeContext>();
    whisper_context_params params = whisper_context_default_params();
    params.use_gpu = false; // CPU is the portable baseline until a device backend is validated.
    context->whisper = whisper_init_from_file_with_params(path, params);
    env->ReleaseStringUTFChars(modelPath, path);
    (void) std::clamp(threads, 1, 4); // Thread count is applied per inference request.
    if (context->whisper == nullptr) return 0;
    return static_cast<jlong>(reinterpret_cast<intptr_t>(context.release()));
}

extern "C" JNIEXPORT jstring JNICALL
Java_com_viralcut_whisper_WhisperNative_nativeTranscribe(
    JNIEnv * env, jobject, jlong handle, jfloatArray pcm, jstring language, jboolean translate, jint threads) {
    RuntimeContext * runtime = fromHandle(handle);
    if (runtime == nullptr || runtime->whisper == nullptr || pcm == nullptr || language == nullptr) return nullptr;

    std::lock_guard<std::mutex> lock(runtime->executionMutex);

    const jsize sampleCount = env->GetArrayLength(pcm);
    if (sampleCount <= 0) return nullptr;
    jboolean isCopy = JNI_FALSE;
    jfloat * samples = env->GetFloatArrayElements(pcm, &isCopy);
    if (samples == nullptr) return nullptr;
    const char * languageChars = env->GetStringUTFChars(language, nullptr);
    if (languageChars == nullptr) {
        env->ReleaseFloatArrayElements(pcm, samples, JNI_ABORT);
        return nullptr;
    }

    whisper_full_params params = whisper_full_default_params(WHISPER_SAMPLING_GREEDY);
    params.n_threads = std::clamp(threads, 1, 4);
    params.translate = translate == JNI_TRUE;
    params.no_context = true;
    params.no_timestamps = false;
    params.print_progress = false;
    params.print_realtime = false;
    params.print_timestamps = false;
    params.print_special = false;
    params.token_timestamps = false;
    params.language = (std::string(languageChars) == "auto") ? nullptr : languageChars;
    params.detect_language = (params.language == nullptr);
    params.abort_callback = shouldAbort;
    params.abort_callback_user_data = runtime;

    const int status = whisper_full(runtime->whisper, params, samples, sampleCount);
    env->ReleaseStringUTFChars(language, languageChars);
    env->ReleaseFloatArrayElements(pcm, samples, JNI_ABORT);

    if (status != 0 || runtime->abortRequested.load(std::memory_order_relaxed)) {
        return env->NewStringUTF("{\"status\":\"cancelled_or_failed\",\"segments\":[]}");
    }

    const int languageId = whisper_full_lang_id(runtime->whisper);
    const char * detectedLanguage = whisper_lang_str(languageId);
    std::ostringstream json;
    json << "{\"status\":\"completed\",\"language\":\""
         << escapeJson(detectedLanguage) << "\",\"segments\":[";
    const int count = whisper_full_n_segments(runtime->whisper);
    for (int i = 0; i < count; ++i) {
        if (i) json << ",";
        const int64_t startMs = whisper_full_get_segment_t0(runtime->whisper, i) * 10;
        const int64_t endMs = whisper_full_get_segment_t1(runtime->whisper, i) * 10;
        json << "{\"startMs\":" << startMs
             << ",\"endMs\":" << endMs
             << ",\"text\":\"" << escapeJson(whisper_full_get_segment_text(runtime->whisper, i))
             << "\"}";
    }
    json << "]}";
    return env->NewStringUTF(json.str().c_str());
}

extern "C" JNIEXPORT void JNICALL
Java_com_viralcut_whisper_WhisperNative_nativeResetAbort(JNIEnv *, jobject, jlong handle) {
    RuntimeContext * runtime = fromHandle(handle);
    if (runtime == nullptr) return;
    std::lock_guard<std::mutex> lock(runtime->executionMutex);
    runtime->abortRequested.store(false, std::memory_order_relaxed);
}

extern "C" JNIEXPORT void JNICALL
Java_com_viralcut_whisper_WhisperNative_nativeAbort(JNIEnv *, jobject, jlong handle) {
    RuntimeContext * runtime = fromHandle(handle);
    if (runtime != nullptr) runtime->abortRequested.store(true, std::memory_order_relaxed);
}

extern "C" JNIEXPORT void JNICALL
Java_com_viralcut_whisper_WhisperNative_nativeFree(JNIEnv *, jobject, jlong handle) {
    RuntimeContext * runtime = fromHandle(handle);
    if (runtime == nullptr) return;
    {
        std::lock_guard<std::mutex> lock(runtime->executionMutex);
        if (runtime->whisper != nullptr) {
            whisper_free(runtime->whisper);
            runtime->whisper = nullptr;
        }
    }
    delete runtime;
}
