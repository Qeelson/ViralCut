#include <jni.h>
#include <android/log.h>
#include <algorithm>
#include <memory>
#include <string>
#include <vector>
#include "whisper.h"

#define VC_LOGE(...) __android_log_print(ANDROID_LOG_ERROR, "ViralCutWhisper", __VA_ARGS__)

namespace {
struct ContextDeleter {
    void operator()(whisper_context * context) const {
        if (context) whisper_free(context);
    }
};
std::unique_ptr<whisper_context, ContextDeleter> g_context;

std::string fromJava(JNIEnv * env, jstring value) {
    if (!value) return "auto";
    const char * chars = env->GetStringUTFChars(value, nullptr);
    if (!chars) return "auto";
    std::string result(chars);
    env->ReleaseStringUTFChars(value, chars);
    return result;
}
}

extern "C" JNIEXPORT jboolean JNICALL
Java_app_viralcut_android_NativeWhisper_loadModel(JNIEnv * env, jobject, jstring modelPath) {
    const std::string path = fromJava(env, modelPath);
    if (path.empty()) return JNI_FALSE;
    g_context.reset();
    whisper_context_params params = whisper_context_default_params();
    params.use_gpu = false;
    whisper_context * context = whisper_init_from_file_with_params(path.c_str(), params);
    if (!context) {
        VC_LOGE("Could not initialize local Whisper model");
        return JNI_FALSE;
    }
    g_context.reset(context);
    return JNI_TRUE;
}

extern "C" JNIEXPORT jstring JNICALL
Java_app_viralcut_android_NativeWhisper_transcribe(JNIEnv * env, jobject,
                                                    jfloatArray pcmArray, jint sampleRate,
                                                    jstring languageValue, jint threads) {
    if (!g_context || !pcmArray || sampleRate != 16000) {
        return env->NewStringUTF("{\"ok\":false,\"error\":\"Whisper is not loaded or PCM must be mono 16 kHz.\"}");
    }
    const jsize count = env->GetArrayLength(pcmArray);
    if (count <= 0 || count > 16000 * 120) {
        return env->NewStringUTF("{\"ok\":false,\"error\":\"Whisper chunks must contain between 1 sample and 120 seconds.\"}");
    }
    std::vector<float> pcm(static_cast<size_t>(count));
    env->GetFloatArrayRegion(pcmArray, 0, count, pcm.data());
    if (env->ExceptionCheck()) return nullptr;

    whisper_full_params params = whisper_full_default_params(WHISPER_SAMPLING_GREEDY);
    params.n_threads = std::max(1, std::min(4, static_cast<int>(threads)));
    params.language = nullptr;
    const std::string language = fromJava(env, languageValue);
    params.language = language == "auto" ? nullptr : language.c_str();
    params.translate = false;
    params.no_context = true;
    params.print_progress = false;
    params.print_realtime = false;
    params.print_timestamps = false;
    params.single_segment = false;

    const int status = whisper_full(g_context.get(), params, pcm.data(), count);
    if (status != 0) {
        return env->NewStringUTF("{\"ok\":false,\"error\":\"whisper.cpp inference failed.\"}");
    }
    const int segments = whisper_full_n_segments(g_context.get());
    std::string json = "{\"ok\":true,\"language\":\"";
    const char * detected = whisper_lang_str(whisper_full_lang_id(g_context.get()));
    json += detected ? detected : "unknown";
    json += "\",\"segments\":[";
    for (int i = 0; i < segments; ++i) {
        if (i) json += ",";
        const char * rawText = whisper_full_get_segment_text(g_context.get(), i);
        std::string text = rawText ? rawText : "";
        std::string escaped;
        escaped.reserve(text.size());
        for (char ch : text) {
            if (ch == '\\' || ch == '"') { escaped.push_back('\\'); escaped.push_back(ch); }
            else if (ch == '\n') escaped += "\\n";
            else if (ch == '\r') escaped += "\\r";
            else if (ch == '\t') escaped += "\\t";
            else if (static_cast<unsigned char>(ch) >= 0x20) escaped.push_back(ch);
        }
        const long long startMs = whisper_full_get_segment_t0(g_context.get(), i) * 10LL;
        const long long endMs = whisper_full_get_segment_t1(g_context.get(), i) * 10LL;
        json += "{\"text\":\"" + escaped + "\",\"startMs\":" + std::to_string(startMs) +
                ",\"endMs\":" + std::to_string(endMs) + "}";
    }
    json += "]}";
    return env->NewStringUTF(json.c_str());
}

extern "C" JNIEXPORT void JNICALL
Java_app_viralcut_android_NativeWhisper_unloadModel(JNIEnv *, jobject) {
    g_context.reset();
}
