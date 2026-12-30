# Android background processing lifecycle

## Current native scaffold

The Android source lives in `platforms/android/`. It contains a Kotlin Activity, a WebView that loads the existing `app/` workspace from packaged assets, a JavaScript bridge, a SQLite job metadata store, a foreground-service entry point, and a narrow `NativeProcessingEngine` interface.

The bridge exposes:
- `ViralCutNative.capabilities()`
- `ViralCutNative.enqueueJob(serializedJob)`
- `ViralCutNative.cancelJob(jobId)`

The WebView is restricted to the app-assets HTTPS origin. Cross-origin isolation headers are attached to packaged resources so the local WASM runtime can use SharedArrayBuffer when the Android WebView supports the required features.

## Deliberate implementation boundary

The current `NativeProcessingEngineProvider` returns no engine. The service therefore persists a job as blocked with an explicit explanation and stops. This is intentional: a foreground notification is not itself a processing engine, and keeping a WebView alive does not guarantee that JavaScript will continue after the Activity is suspended or destroyed.

The browser workspace now loads app/platform-bridge.js, reads native capabilities, and displays whether it is running in browser mode or inside the Android host. The adapter exposes getCapabilities(), enqueueJob(job), and cancelJob(jobId), but refuses to submit jobs unless nativeMediaEngine is explicitly true. Since the current native provider returns no engine, the workspace reports that background processing is unavailable and does not start a foreground service. This is bridge integration and capability reporting, not working Android background processing or a verified APK.

## Required native engine integration

The next implementation work must supply a local `NativeProcessingEngine` and connect it to the shared job contract:

1. Validate and migrate incoming job payloads against processing-job schema v1.
2. Copy or open the source through Android's Storage Access Framework and persist a durable content URI/permission grant. Do not depend on a transient WebView Blob URL.
3. Demux and decode locally, with bounded buffers and cancellation checks.
4. Run local transcription and highlight analysis using the selected on-device model/runtime, or explicitly report unsupported capability.
5. Render and mux clips locally, writing to app-private temporary storage before atomic finalization.
6. Persist stage checkpoints, progress, output metadata, errors, and resumability in the native job store.
7. Send progress/state events to the UI when it is present; the service must not require a live WebView.
8. Add recovery for process death and reboot, plus explicit retry/cancel semantics.

The interface callback reports progress, checkpoints, pause, completion and failure. The implementation must not hold the entire source video or output in memory.

## Foreground-service policy

- Android 8.0 (API 26) is the initial minimum. The host requests a foreground service for user-initiated long-running work.
- Android 10+ uses the declared `dataSync` foreground-service type for the compatibility path.
- Android 15+ uses `mediaProcessing` for media transformation, with its corresponding manifest permission.
- Android 13+ notification permission should be requested in the user-facing flow. A denied notification permission does not mean the app may hide ongoing work.
- Respect Android's foreground-service start restrictions. Start from a clear user action while the app is visible.
- Android 15 imposes a time budget on media-processing foreground services. Persist checkpoints and handle timeout callbacks; do not assume unlimited runtime.
- Force-stop, device shutdown, battery restrictions, thermal throttling, storage exhaustion, and codec limitations can interrupt or prevent completion. A foreground service is best-effort continuity, not an unconditional guarantee.

## Data and privacy

All source media, model data, checkpoints, and rendered outputs remain on device. The native SQLite database stores job metadata and serialized job payloads, not large video or model blobs. Large media must use file/content-URI storage. No hosted processing endpoint or paid API is part of this design.

## Build and verification status

Gradle Kotlin DSL scaffold targets SDK 35, min SDK 26, Android Gradle Plugin 8.7.3, and Kotlin 2.0.21. The browser app folder is packaged as WebView assets. No APK has been built, installed, or tested as part of this change. Before release, build on JDK 17, install on Android 8 through current Android, test screen-off/resume/cancel/reboot scenarios, and benchmark low-, mid-, and high-range hardware including tablets.


## Browser workspace bridge integration

The shared workspace now detects the packaged Android JavaScript bridge and reads its capability response. Browser mode is handled without throwing. In Android mode, the UI reports the host and whether a native media engine is available. The adapter provides getCapabilities(), enqueueJob(job), and cancelJob(jobId).

Enqueue is deliberately gated on an explicit nativeMediaEngine: true capability. The native provider now reports an available demux-only engine. The adapter requires a source imported during the current WebView session, adds its SHA-256 sourceId to the job payload, and submits the job to the foreground service. The service demuxes the local source, stores its output paths and track counts in the SQLite checkpoint, then pauses the job because decoding, Whisper inference, highlight analysis and rendering are not yet integrated. The low-level bridge can submit this job contract, but the main workspace does not yet expose a user-facing queue action or restore native job status into the UI.

The UI status is informational; native queue state and progress events are not yet bridged back into the browser. Source-video transfer from IndexedDB/WebView Blob storage to durable Android content URIs is also still outstanding.


## Durable checkpoints and interruption recovery

The native SQLite store is now schema version 2. Its migration preserves existing job rows and adds a stage label, bounded progress percentage, attempt count, and optional checkpoint JSON. New enqueue operations initialize a clean job record. The engine callback contract includes a checkpoint callback so a future native engine can persist resumable stage state without relying on the WebView.

On service creation, records left in the running state are marked interrupted with an explanatory error. Queued, interrupted, and paused records can be queried in update order for a recovery screen or a future native scheduler. Progress and checkpoint updates are written to SQLite as the engine reports them.

This is durable job-state infrastructure, not yet automatic resume. No native engine currently emits checkpoints, the UI does not yet expose a recovery screen, and no reboot receiver or WorkManager scheduler is configured. A future engine must define versioned checkpoint contents, validate them before resuming, and make each stage idempotent. The app must never resume from a checkpoint that references temporary files that no longer exist.


## Durable Android source-video import

The installed Android host now exposes a document-picker action through the WebView bridge. The picker uses Android's Storage Access Framework and accepts video documents. The selected content is streamed in 1 MiB blocks into app-private filesDir/source-media storage, hashed with SHA-256, checked for empty or inconsistent copies, written to a temporary file, synced, and renamed into its final content-addressed filename. It does not load the complete video into memory.

The workspace shows an Android-only import control when the native host advertises source-picker support. On completion it reports the copied file name and size. The platform bridge retains the imported sourceId for the current WebView session so a future queue action can associate it with a job. The private copy is durable across WebView reloads and does not depend on a temporary browser Blob URL or an open document-picker grant.

Important boundary: this is source acquisition only. The imported native file is not yet added to the browser IndexedDB video library, linked to a processing job, or consumed by a native decoder. The job-to-sourceId contract is now connected for the current WebView session. A future source-library lookup is still needed to queue imported media after a WebView reload. The import runs on a background thread, but there is no transfer progress UI yet. No APK build or device test has been run.


## Native Android compressed-media demux foundation

A native `NativeMediaDemuxer` now uses Android `MediaExtractor` against the app-private imported source. It selects the available media tracks and writes compressed samples into separate per-track packet files. Each packet's byte offset, byte length, source timestamp, and extractor flags are written as JSON Lines alongside a small track manifest. Packet payloads and packet-index records are streamed to disk rather than accumulated as a full-video byte array or an in-memory per-packet JSON array.

The demux operation reports duration-based progress where the container exposes track duration, checks cancellation between samples, rejects empty/unreadable samples and declared sample buffers above 32 MiB, syncs output streams, and deletes partial output on failure. The result includes track MIME types, packet counts, byte counts, duration, packet files, and packet-index files.

The native engine now invokes this demuxer from a worker thread after resolving the SHA-256 sourceId to an app-private file. It persists the resulting output directory, index path, packet count, byte count and track count in the durable SQLite checkpoint, then marks the job paused rather than succeeded. It still does not decode video/audio, run Whisper or highlight analysis, or render clips. The next integration must call it from a real engine worker, persist its output directory in a job checkpoint, then feed supported compressed tracks into native decoders. Large packet indexes are stored as JSONL specifically to avoid keeping one JSON object per sample in RAM.


## Native Android audio decoding

The demux job now continues into a local audio decode stage using Android `MediaExtractor` and `MediaCodec`. It selects the first audio track, feeds compressed samples to the platform decoder, and writes signed 16-bit little-endian PCM inside a WAV container. PCM float and 8-bit decoder output are converted to 16-bit; unsupported output encodings fail with a clear job error. The WAV header is finalized only after a successful decode, and incomplete output is deleted on cancellation or failure.

The durable checkpoint now records the WAV path, sample rate, channel count, frame count, duration and PCM byte count. The service pauses after this stage. The browser Whisper model is not yet connected to this native WAV output, and native video decoding, highlight analysis and clip rendering remain outstanding. This implementation has not been Gradle-built or tested on physical Android devices.


## Native PCM access for local transcription

The Android WebView bridge exposes job-scoped PCM metadata and bounded byte-range reads. It accepts a validated job ID only, locates the unique `audio-pcm.wav` inside that job's private workspace, validates the RIFF/WAVE PCM16 header and file length, and returns at most 256 KiB per read as Base64. It does not expose arbitrary file paths.

`ViralCutPlatform.readNativePcmChunks(jobId)` converts the PCM16 stream into bounded Float32 chunks with source-relative timestamps. `ViralCutPlatform.transcribeNativePcmChunks(jobId, callback)` defines the adapter contract for passing each chunk to an initialized local Whisper worker and merges timestamped segments while trimming overlap boundaries. The callback must return the worker's chunk result. The Android app still does not package or initialize the Whisper WebAssembly runtime, and the main workspace does not yet call this adapter. This is a bridge foundation, not a claim that Android transcription is currently running end to end.


## Android local Whisper stage

The Android NDK target now builds a JNI bridge against pinned whisper.cpp v1.9.6. The native runner downloads the pinned 77,691,713-byte multilingual Whisper Tiny model into app-private storage on first use, validates SHA-256 before atomic promotion, and uses only the verified local model for inference. It reads the native PCM WAV in 30-second chunks with overlap, downmixes and resamples to mono 16 kHz, merges timestamped segments, and writes `transcript.json` in the processing job directory. The processing service stores the transcript path in its checkpoint and pauses at `native-transcript-ready`.

The first model download requires internet access. No audio is uploaded for inference. The JNI/NDK build and physical-device inference have not yet been run, so this is implemented source code, not a verified APK capability. The Android stage still stops before highlight analysis and video rendering.


## Native highlight checkpoint

The Android native pipeline now continues from the Whisper transcript into `NativeHighlightAnalyzer`, writing a local `highlights.json` file. The checkpoint advances to schema version 4 and `native-highlights-ready`, including the candidate count and selected count. This is a deterministic transcript heuristic port, not semantic model inference. Native video decoding, subject-aware reframing, clip rendering, and export are still not integrated. Build and device verification remain outstanding.


## Native representative-frame analysis

The Android job now continues after highlight ranking and uses `MediaMetadataRetriever` to decode up to 24 representative frames. At 160×90, it computes luma-grid metrics, brightness, contrast, colorfulness, scene-change scores, and visual-saliency regions. It writes `video-analysis.json`, creates a smoothed crop guide for the job's requested aspect ratio, and stores checkpoint schema version 5 (`native-video-analysis-ready`). Face detection remains unsupported and is reported as such. This stage samples representative frames only. It does not yet decode every frame in selected clips, apply the crop during encoding, or render/export clips. Build and device verification are outstanding.


## Native job history and explicit retry

The Android bridge exposes a bounded recent-job query. It returns job ID, state, stage, progress, attempt count, update time, checkpoint presence, and the last error without exposing serialized source payloads or checkpoint contents to the WebView. The workspace displays these records in a native job-history panel and refreshes when the app regains focus.

Paused, interrupted, and failed jobs can be submitted again using their saved payload. This action is explicitly labelled **Retry from beginning**: the service creates a fresh queued record and reruns preparation from its first stage. Existing checkpoint metadata is retained for diagnosis only until a stage-specific resume contract is implemented. This avoids pretending that a saved checkpoint is safe to resume when temporary outputs, codec state, or stage inputs may have changed.

Queued or active jobs can be cancelled from the panel. Job history is local to the installed Android app and is not synchronized with the browser's IndexedDB jobs or another device. The panel and bridge have not been built into an APK or device-tested.


## Native Android MP4 audio synchronization

The Android processing pipeline now takes the decoded 16-bit PCM WAV and the source start/end timestamps for each selected highlight. It slices the matching PCM interval, encodes it locally as AAC-LC, and muxes that audio track with the crop-guided H.264 preview video into an MP4 file. The output manifest records the clip's source interval, byte size, H.264/AAC codecs, and audio-included state.

This is a playable audio/video clip foundation, not yet the complete editing/export experience. Captions are not burned into these Android clips, the app does not yet expose the final MP4 files through its user-facing Clips library, and the engine intentionally remains paused after writing the outputs. AAC support is currently limited to mono/stereo 16-bit PCM WAV at supported sample rates. Device codec compatibility, A/V sync, and long-video resource use have not been verified on hardware.

## Android native clip library, playback, and sharing

The native job-history panel now checks each job for a validated final-clips.json manifest. When clips are present, it displays the title, filename, duration, file size, and whether original audio is included. Play and Share actions call the Android host, which validates the job ID and clip filename, verifies the file remains inside that job's private output directory, and grants temporary read access through the app's FileProvider. The UI does not accept arbitrary file paths or content URIs.

Jobs with finished native clips no longer show the restart action, avoiding an accidental full rerun after output already exists. The existing native Android clip manifest is the source of truth; these clips remain in app-private storage and are not copied into the browser IndexedDB Clips library. Android playback and sharing intents, storage lifecycle, and end-to-end export have not been device-tested.

## Native Android output-ready job state

When the native encoder and AAC muxer have written the final MP4 files and the clip manifest, the service now records the job as terminal **clips-ready** rather than paused. The job progress is set to 100%, the final checkpoint records clipsReady=true, and the native history panel labels the state “Clips ready”. These outputs can be played or shared from the job panel. This state does not claim the broader editing experience or release verification is complete: finalExportReady remains false, and the app does not automatically restart a job whose outputs are already present. Jobs interrupted before the output-ready checkpoint remain recoverable only through the explicitly labelled restart-from-beginning action. 


## Android user-selected clip export

The native Android clip library now exposes **Save to device** alongside Play and Share. The action validates the job and clip filename against the native job workspace, opens Android's Storage Access Framework save dialog with an MP4 filename, and streams the private output file to the user-selected destination using a bounded 1 MiB copy buffer. It does not request broad media or storage permissions and works through the document provider on supported Android versions. The WebView receives a completion or cancellation event and displays the result. The app retains its own private copy. This implementation is committed source code; Android build, provider compatibility, and physical-device save/playback have not been verified.


## Save native MP4 clips to a user-selected location

Each completed Android clip has a **Save to device** action in native job history. The host opens Android's Storage Access Framework document-creation picker, proposes the original MP4 filename, and streams the private clip file to the destination in 1 MiB blocks. It does not request broad storage permission or expose a raw filesystem path to the WebView. The host verifies that the number of bytes copied matches the source file before reporting success; cancellation and copy errors are returned to the UI. The user chooses the destination, which may be device storage or a document provider they have connected. This export path is separate from Play and Share. Android document-provider behavior and large-file saves still require physical-device testing.
