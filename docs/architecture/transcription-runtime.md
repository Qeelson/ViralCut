# Native transcription runtime integration

Phase 5, Step 39

## Purpose

Connect the shared transcription request and verified model store to a platform-native local inference engine. The initial backend candidate is whisper.cpp. Android and desktop packages may implement different adapters, but they must return the same normalized transcript contract.

## Shared runtime boundary

`assets/js/transcription-runtime.js` defines:

- A versioned native runtime descriptor with platform, backend, runtime version, and build identity.
- Adapter validation for capability inspection, model loading, chunk inference, and model release.
- Exact manifest and installed-file identity checks before loading.
- A model-use lease tied to the transcription job.
- Sequential chunk execution with cancellation checks and bounded progress reporting.
- Per-chunk identity, local-only, language, timestamp-range, and sample-rate validation.
- Normalized transcript validation before results can leave the runtime boundary.

The host must supply already-extracted local audio chunks with durable artifact references and source-relative time bounds. The ASR adapter must not reopen or play the source video.

## Native adapter responsibilities

Each platform adapter must:

1. Report the exact backend build and supported model IDs, versions, tasks, languages, sample rates, and timestamp capabilities.
2. Resolve a managed model reference without exposing raw filesystem paths to the shared UI.
3. Revalidate the installed model's exact size and SHA-256 before loading, or consume a store attestation that binds those values to the immutable installed version.
4. Load and unload model memory explicitly.
5. Accept one local audio chunk at a time by default, preserve chunk/source time mapping, and return normalized segment and optional word timestamps.
6. Support cancellation, release native buffers, and report genuine progress.
7. Never make network requests during inference or silently fall back to a cloud service.

Android can package a JNI/native whisper.cpp adapter and run it through the app's native processing service. Desktop builds can package a platform-specific whisper.cpp library/worker for Windows, macOS, and Linux. These are implementation targets, not claims that those binaries are already present.

## Safety and lifecycle

- A model-use lease prevents removal while a job is using that model version.
- Default inference concurrency is one until memory and thermal benchmarks justify otherwise.
- The adapter loads the exact pinned model version and releases it in a finally path.
- Cancellation is checked before loading and between chunks. Native adapters must also implement interruption within a long-running inference call where their engine supports it.
- A failed chunk fails the transcription job; it must not fabricate text or silently skip an unprocessed time range.
- Overlap reconciliation and timestamp-manifest mapping remain explicit downstream responsibilities. The runtime bridge sorts validated source-time segments but does not invent shifts or merge words.

## Platform implementation still required

This step does not add whisper.cpp source, JNI bindings, Android foreground-service code, desktop binaries, native build scripts, or a real model file. It does not establish performance or accuracy. The current catalogue candidate remains non-installable until its exact distribution metadata and licensing are approved.

## Acceptance criteria

1. Native runtime identity and backend match the pinned model manifest.
2. Model load requires an installed, checksum-verified exact version.
3. The adapter consumes local extracted chunks, not real-time video playback.
4. Requests execute sequentially by default with cancellation and progress.
5. Chunk output is validated against job, request, model, language, sample rate, and source-time bounds.
6. Final transcript passes the existing shared result validator.
7. Model memory is released after success or failure.
8. No cloud inference or silent remote fallback exists.
