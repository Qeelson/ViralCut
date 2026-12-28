#!/usr/bin/env python3
"""Expose safe transcript result accessors in the pinned whisper.cpp WASM binding."""
from pathlib import Path

source = Path("upstream-whisper/examples/whisper.wasm/emscripten.cpp")
text = source.read_text(encoding="utf-8")
if "#include <string>" not in text:
    text = "#include <string>\n" + text
marker = 'EMSCRIPTEN_BINDINGS(whisper) {'
if marker not in text:
    raise SystemExit("Pinned whisper.cpp Emscripten binding was not found; refusing an unverified patch.")
if 'EMSCRIPTEN_BINDINGS(viralcut_transcript_results)' in text:
    raise SystemExit("ViralCut transcript binding patch is already applied.")
addition = r"""

// ViralCut extension: wait for the upstream async inference thread and expose
// the stable segment text/timestamp accessors after inference has completed.
EMSCRIPTEN_BINDINGS(viralcut_transcript_results) {
    emscripten::function("wait_for_completion", emscripten::optional_override([](size_t) {
        if (g_worker.joinable()) {
            g_worker.join();
        }
        return 0;
    }));

    emscripten::function("get_segment_count", emscripten::optional_override([](size_t index) {
        if (index == 0 || index > g_contexts.size() || g_contexts[index - 1] == nullptr) {
            return -1;
        }
        return whisper_full_n_segments(g_contexts[index - 1]);
    }));

    emscripten::function("get_segment_text", emscripten::optional_override([](size_t index, int segment) {
        if (index == 0 || index > g_contexts.size() || g_contexts[index - 1] == nullptr ||
            segment < 0 || segment >= whisper_full_n_segments(g_contexts[index - 1])) {
            return std::string();
        }
        const char * text = whisper_full_get_segment_text(g_contexts[index - 1], segment);
        return text == nullptr ? std::string() : std::string(text);
    }));

    emscripten::function("get_segment_t0", emscripten::optional_override([](size_t index, int segment) {
        if (index == 0 || index > g_contexts.size() || g_contexts[index - 1] == nullptr ||
            segment < 0 || segment >= whisper_full_n_segments(g_contexts[index - 1])) {
            return int64_t(0);
        }
        return whisper_full_get_segment_t0(g_contexts[index - 1], segment);
    }));

    emscripten::function("get_detected_language", emscripten::optional_override([](size_t index) {
        if (index == 0 || index > g_contexts.size() || g_contexts[index - 1] == nullptr) {
            return std::string();
        }
        const char * language = whisper_lang_str(whisper_full_lang_id(g_contexts[index - 1]));
        return language == nullptr ? std::string() : std::string(language);
    }));

    emscripten::function("get_segment_t1", emscripten::optional_override([](size_t index, int segment) {
        if (index == 0 || index > g_contexts.size() || g_contexts[index - 1] == nullptr ||
            segment < 0 || segment >= whisper_full_n_segments(g_contexts[index - 1])) {
            return int64_t(0);
        }
        return whisper_full_get_segment_t1(g_contexts[index - 1], segment);
    }));
}
"""
source.write_text(text + addition, encoding="utf-8")
