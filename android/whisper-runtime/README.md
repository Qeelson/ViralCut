# ViralCut Android whisper.cpp runtime

Phase 5, Step 40

This directory is an Android native-library integration module, not a complete Android application. The repository's current deployed app remains GitHub Pages. The module is intended to be included by the future Android host app.

## Build prerequisite

Provide a separately checked-out, licence-reviewed whisper.cpp source tree and pass its absolute path as `WHISPER_CPP_DIR` to CMake. The project intentionally does not vendor third-party source or download dependencies during an Android build.

Example CMake configuration argument:

`-DWHISPER_CPP_DIR=/absolute/path/to/whisper.cpp`

Use Android NDK and CMake through the Android Gradle Plugin. Build only ABIs supported by the target device and tested release matrix. The default CMake configuration disables upstream examples, tests, server, and native-host CPU tuning.

## Native API

- Resolve an opaque model inventory reference through `AndroidManagedModelStore`; it verifies app-private location, exact size, and SHA-256 before returning a `VerifiedModelFile` token.
- Load only that verified token. Arbitrary paths and external/shared storage paths are rejected.
- Transcribe 16 kHz mono float32 PCM chunks.
- Return detected language and source-chunk-relative segment timestamps as JSON.
- Request cancellation through whisper.cpp's abort callback.
- Free native model memory explicitly.

The Kotlin wrapper does not download models, accept arbitrary URLs, or expose model paths to the web UI. The host must obtain a `VerifiedModelFile` from `AndroidManagedModelStore.resolveVerifiedModel()` before calling `loadModel`. The runtime no longer accepts a raw `File`.

## Important integration constraints

- Run native inference on a dedicated worker executor, never the Android main thread.
- Keep one inference call per context at a time.
- Use bounded audio chunks. Do not pass an entire long recording as one FloatArray.
- Call `requestAbort` before waiting for a running inference task to finish.
- Keep the native model context alive only while jobs need it, then call `releaseModel`.
- `AndroidTranscriptionJobStore` persists queued/running/paused/completed/failed/cancelled jobs and chunk-level checkpoints in a private SQLite database. It supports atomic claims, transactional checkpoint updates, ordered committed transcript artifact references, source/model fingerprint validation, and recovery of interrupted `running` jobs to `paused`.
- `AndroidTranscriptionResumeCoordinator` provides the host's chunk commit, resume validation, and safe-boundary pause helper. The host must commit only after the transcript artifact is durably written.
- `AndroidTranscriptionService` provides a single-job foreground worker with an ongoing notification, a cancel action, and a dedicated single-thread executor. Before running a requested job it calls the host's interrupted-job recovery hook. Start it only from a direct user action while the app is visible.
- The Android `Application` class must implement `AndroidTranscriptionJobHost`. Its `recoverInterruptedJobs` hook should call `AndroidTranscriptionJobStore.recoverInterruptedJobs()`. Its `runTranscriptionJob` implementation must atomically claim the job, restore and validate the latest checkpoint, resolve local source/audio artifacts, acquire the verified model token, call the native runtime, and persist progress/checkpoints. Its cancellation method must call the runtime abort path and persist a safe checkpoint.
- On Android 15+, the service declares the `mediaProcessing` foreground-service type. Android limits this type to six hours total per app in a 24-hour period while backgrounded; the service handles the timeout by requesting cancellation and stopping. The host must make cancellation/checkpointing prompt. On earlier Android versions, no equivalent timeout callback is available.
- This service improves screen-off processing while it remains an allowed foreground service. It cannot guarantee continuation after force-stop, device shutdown, system termination, or exhausted OS limits. Durable recovery requires the host's job store.
- Native build and device tests are still required. No ABI binary or model is committed here.

## Upstream

whisper.cpp: https://github.com/ggml-org/whisper.cpp
Android example: https://github.com/ggml-org/whisper.cpp/tree/master/examples/whisper.android
