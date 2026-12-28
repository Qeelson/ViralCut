# ViralCut local AI transcription foundation

Phase 5, Step 35

## Purpose

Define the model-neutral boundary for running speech recognition locally on verified extracted audio. The same request and transcript format must work across Android, Windows, macOS, and Linux, while each platform supplies its own model runtime and resource controls.

This step establishes the request, capability, and result contracts only. It does not install or run a speech model.

## Inputs

A transcription request requires:

- A job and request ID.
- A durable reference to the verified speech-ready audio artifact.
- A reference to the timestamp manifest that maps chunks to the original source timeline.
- A pinned model ID and version.
- A task: transcription in the spoken language, or translation to English.
- A language setting: automatic detection or an explicit language tag.
- Bounded chunk duration and overlap.
- Output requirements for segment and optional word-level timestamps.

The audio artifact must come from the local extraction pipeline. The model must not read directly from a temporary browser object URL or depend on playing the source video.

## Model/runtime boundary

The shared application does not depend on a specific inference library. A local adapter reports:

- Model IDs and versions available on-device.
- Supported languages and tasks.
- Input sample rates and formats.
- Whether word-level timestamps are supported.
- Memory requirements and execution provider where known.
- Cancellation, progress, and checkpoint support.
- Whether execution is entirely local.

The model/runtime choice, quantization, and packaging must be tested on representative Android and desktop hardware before being locked. A model being downloadable does not mean it will fit or run acceptably on every device.

## Chunking and source-time alignment

Long audio is processed in bounded chunks to control memory. Adjacent chunks may overlap to avoid cutting words at boundaries. The overlap is context, not additional source duration.

Every segment and word timestamp returned by a model must be mapped through the timestamp manifest to the original source timeline before it is saved or passed to highlight analysis. Preserve genuine gaps and overlaps. When duplicate words appear in overlapping chunks, reconcile them using time and text evidence without shifting the source clock.

## Normalized transcript format

A successful result includes:

- Job/request identity and exact input artifact references.
- Model ID and version.
- Detected or selected language tag.
- Status: completed, completed with warnings, no speech, unsupported language, or failed.
- Ordered segments with text and source-relative start/end timestamps.
- Optional word records with text and source-relative timestamps.
- Warnings, including low-confidence or discontinuous audio where the adapter can identify them.

Confidence values are optional and must only be included when the runtime exposes a documented, calibrated meaning. Do not invent confidence scores or treat raw model probabilities as comparable across models.

## Privacy and resource safeguards

All inference and transcript storage stay on-device. No cloud speech API or paid processing service is used. The adapter must use bounded audio buffers, respect cancellation, report real progress, and release model/audio memory when work completes or pauses. Model files are stored in a managed local cache with version and checksum metadata, not in Git.

A low-memory device may need a smaller quantized model, shorter chunks, or a user-visible compatibility limitation. If the device cannot run the selected model, report that clearly instead of silently sending audio elsewhere.

## Failure handling

- Missing or invalid audio artifact: fail before model execution.
- Missing timestamp manifest: fail rather than emitting unaligned timestamps.
- Model unavailable or checksum mismatch: request local model installation/repair.
- Unsupported language: report the runtime's supported-language limitation.
- No speech: return a valid no-speech status, not fabricated transcript text.
- Interrupted inference: checkpoint completed chunks and safely retry only unfinished chunks.
- Corrupt or malformed output: reject it and preserve diagnostic metadata without exposing private audio.

## Not implemented by this step

The shared module `assets/js/transcription-contract.js` validates request construction, adapter capabilities, and normalized transcript results. It does not download model weights, execute inference, detect language, create real word timings, or run a native worker. Those are later steps.

## Acceptance criteria

1. Requests require verified audio and timestamp-manifest references.
2. Model identity is pinned by ID and version.
3. Local-only, non-real-time execution is mandatory.
4. Chunking limits and overlap are validated.
5. Results must preserve source-time alignment and match the requested inputs/model.
6. Segment and optional word timestamps are ordered and bounded.
7. No-speech and unsupported-language outcomes are represented honestly.
8. No audio or transcript is uploaded to a cloud service.


## Initial engine candidate and model governance

The first backend candidate is **whisper.cpp**, kept behind the shared transcription contract. The upstream project is MIT-licensed and documents offline inference, CPU execution, quantized models, and builds for Android, Windows, macOS, Linux, and WebAssembly. ViralCut still needs its own native packaging and device tests; upstream support does not mean this app is already integrated.

- Upstream: https://github.com/ggml-org/whisper.cpp

Keep **sherpa-onnx** as a secondary candidate for later language/model comparisons. It documents local speech recognition and multiple desktop/mobile/WebAssembly targets, but each model and runtime combination must be evaluated independently.

- Upstream: https://github.com/k2-fsa/sherpa-onnx

Do not bundle a model or expose a download button until the exact weight file, version, SHA-256, download origin, model-weight license, runtime license, attribution, and language coverage have been reviewed. Runtime licensing does not automatically grant rights to redistribute every model file.

The new `assets/js/transcription-models.js` module validates registry manifests, filters models by declared task/language, provides advisory quantization preferences for low/balanced/high processing modes, and creates a user-approved installation manifest. It deliberately contains no fabricated model entries, URLs, sizes, or checksums. Model selection is advisory until the native worker checks actual memory, storage, thermal state, and supported backend.

The existing `assets/js/transcription-contract.js` keeps its request API and adds `createModelBoundTranscriptionRequest`, which binds a request to a verified model manifest including backend, quantization, checksum, sample rate, and separate model/runtime licenses.
