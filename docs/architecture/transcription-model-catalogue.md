# ViralCut local transcription model catalogue

Phase 5, Step 36

## Scope

This step adds a small, source-backed catalogue and a user preference for a transcription model. Catalogue selection is advisory. It does not download weights, install a runtime, or claim that a model is suitable for a particular phone or desktop.

## Current catalogue candidate

### Whisper Base multilingual (whisper.cpp)

- Backend: whisper.cpp
- File: `ggml-base.bin`
- Format: GGML, unquantized base model
- Approximate download size: 148 MB (source display value; not an exact byte count)
- Model repository revision: `0b364b566045a405be7225ee1e415a073e04da77`
- SHA-256: `60ed5bc3dd14eea856493d334349b405782ddcaf0028d4b5df4088345fba2efe`
- Model repository license label: MIT
- Runtime project: whisper.cpp, MIT
- Source model card: https://huggingface.co/ggerganov/whisper.cpp
- Pinned file: https://huggingface.co/ggerganov/whisper.cpp/blob/0b364b566045a405be7225ee1e415a073e04da77/ggml-base.bin

The upstream whisper.cpp model documentation describes multilingual Whisper variants and provides model sizes and model-file checksums. The pinned Hugging Face file page provides the file SHA-256 and displayed size. The catalogue records the size as approximate because an exact byte count has not yet been captured for the installation manifest.

## Selection behavior

`assets/js/transcription-model-catalogue.js` exports the catalogue and `resolveTranscriptionModelPreference()`. It supports an automatic preference or an explicit catalogue ID, checks declared task/language compatibility, and returns advisory/runtime-validation flags. A multilingual marker means the model family is multilingual; it is not a promise of equal accuracy for every language.

App settings now allow the user to choose automatic selection or the Whisper Base candidate. The preference is stored locally with the existing application settings. It is not yet injected into a native inference worker.

## Why installation remains disabled

The current entry is a catalogue candidate, not a verified installation manifest. ViralCut has not yet completed the exact byte-size capture, model/runtime integration test, memory and thermal benchmark, or accuracy evaluation on representative Android and desktop hardware. The catalogue therefore sets `installEnabled: false` and `runtimeTested: false`. No download button is exposed and no model is downloaded.

Before enabling installation, the next implementation work must:
1. Capture exact file size and revalidate SHA-256 against the downloaded bytes.
2. Review the upstream weight and runtime licensing/attribution for redistribution.
3. Check free storage and actual device/runtime compatibility.
4. Obtain explicit user approval before downloading.
5. Verify the checksum before moving a file into the managed model store.
6. Benchmark transcription speed, peak memory, thermal behavior, and language quality on representative devices.

## Limits

The model is a candidate for testing, not a claim that ViralCut currently supports transcription. No model has been downloaded, installed, or run by this step. Offline inference remains the target after installation; a network connection would only be needed for a user-approved model download.
