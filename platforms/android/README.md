# ViralCut Android host

This is the first native Android host scaffold for the shared browser workspace. It targets Android 8.0 (API 26) and later and loads the existing `app/` workspace from packaged assets using AndroidX WebViewAssetLoader. It does not replace the GitHub Pages Device Lab or change the existing Pages deployment.

## Included

- Kotlin Activity with a restricted app-assets WebView origin.
- Cross-origin isolation response headers for local WASM runtime compatibility.
- JavaScript bridge methods for enqueueing and cancelling a serialized processing job.
- SQLite-backed native job metadata store.
- Foreground service declaration and Android-version-aware foreground-service type selection.
- Native processing engine interface, so the service can later run a real local decoder/encoder/AI implementation without depending on the WebView lifetime.

## Current implementation boundary

The Android service now imports and resolves a private source, demuxes compressed media, decodes audio to PCM WAV, downloads and verifies the pinned local Whisper Tiny model on first use, runs native whisper.cpp inference through JNI, ranks transcript-based highlights, analyzes representative video frames, sequentially decodes selected highlight intervals, applies crop guides, and encodes silent H.264 MP4 preview clips. It writes timestamped transcripts, highlight suggestions, visual crop guides, decoded preview frame manifests, MP4 previews and an encoding manifest into the job workspace.

The Android native job path is not yet a complete clipping pipeline. Original audio synchronization, caption burn-in, face/subject tracking, editing controls, final export packaging, a user-facing native job queue and recovery UI remain outstanding. Current MP4s are silent, low-frame-rate preview renders built from crop-guided sampled frames, not full-frame-rate final exports. The shared browser workspace does not yet provide a complete end-to-end native queue experience. This source implementation has not been built into or verified as an APK.

The next Android integration work must implement a local native media engine, connect job checkpoints and progress to the shared job contract, and wire the workspace to this bridge. Android 15+ media-processing foreground services have OS-enforced time limits; force-stop, reboot, battery restrictions, and thermal pressure also affect execution. A foreground service improves continuity but cannot guarantee completion in every condition.

## Build

Open this directory in Android Studio with JDK 17 and Android SDK Platform 35 installed. The project uses Gradle Kotlin DSL, Android Gradle Plugin 8.7.3, Kotlin 2.0.21, AndroidX Core 1.15.0, and WebKit 1.12.1. The app module includes the repository's existing `app/` folder as packaged WebView assets.

No APK is checked into Git.

## Durable job state update

The SQLite job store now has a versioned migration for stage, progress, attempt count, and optional checkpoint JSON. Jobs left running when the process ends are marked interrupted, and the native engine callback contract can persist checkpoints. Recoverable records are queryable in update order. This is groundwork only: automatic resume, a recovery UI, reboot scheduling, and the native processing engine are not implemented.

## Native source import foundation

The Android workspace now has an Android-only import control backed by the Storage Access Framework. It streams the selected video into app-private storage, hashes it, verifies the copy, and finalizes it under a content-addressed filename without loading the entire file into memory. The browser receives only source metadata and a stable source ID. The source is resolved by the native processing engine using its SHA-256 identifier. The engine currently processes audio and creates a local transcript, but does not yet render clips.


## Native offline Whisper transcription

The Android module now has an NDK build that fetches the pinned whisper.cpp v1.9.6 source at build time and compiles a JNI inference library. On first transcription, the app downloads the pinned multilingual Whisper Tiny model into app-private storage, verifies its exact byte length and SHA-256, and reuses the verified cache thereafter. The processing service decodes the imported video's audio to PCM WAV, resamples and downmixes bounded chunks to mono 16 kHz, runs local Whisper inference, and writes timestamped `transcript.json` into that job's private workspace.

The model download requires internet on the first run; inference and media processing run locally. This implementation is not yet verified by a Gradle/NDK build or on a physical device. Android foreground-service execution is still subject to OS limits and cannot guarantee survival after force-stop.


### Native highlight ranking

After local Whisper transcription, the Android processing engine now runs `NativeHighlightAnalyzer` over the timestamped transcript. It writes `highlights.json` and records its path plus candidate counts in checkpoint schema version 4 (`native-highlights-ready`). The analyzer ports the browser's transcript-based heuristic categories and weighted ranking, but it is not a semantic AI model and does not inspect video frames. Native video decoding, reframing, rendering, and export remain outstanding. This source change has not been built or device-tested.


### Native video frame analysis

After transcript-based highlight ranking, Android now uses `MediaMetadataRetriever` to decode up to 24 representative source frames at 160×90 analysis resolution. It calculates brightness, contrast, colorfulness, scene-change scores, and five visual-saliency regions per frame. It writes `video-analysis.json` and generates a smoothed crop guide for the requested aspect ratio, then records checkpoint schema version 5 (`native-video-analysis-ready`). Android face detection is explicitly marked unsupported in this implementation; saliency is a visual heuristic, not face recognition. This is representative-frame analysis, not continuous per-frame clip decoding or rendered reframing. Clip rendering and export remain outstanding. The source has not been built or device-tested.


### Native clip preview frame sampling

After highlight ranking and visual crop-guide generation, Android now samples decoded source frames inside each selected highlight using `MediaMetadataRetriever`. Each preview is bounded to 120 JPEG frames, with a minimum 500 ms interval, and writes its timestamped frame manifest to `clip-previews.json` plus image files under the job workspace. The processing checkpoint records the preview manifest and frame counts. These are local preview assets only: they are not continuous video decoding, a playable clip, or an exported video. The source has not been built or device-tested.


### Crop-guided native clip preview frames

The Android preview sampler now consumes the generated visual reframe guide. For each sampled timestamp inside a selected highlight, it selects the nearest crop-guide position, applies that crop to the decoded bitmap, and saves the cropped JPEG plus the source crop rectangle and guide timestamp in `clip-previews.json`. The manifest explicitly marks that crop guidance was applied to preview frames while still declaring continuous video decode and video export unavailable. This improves portrait/square preview framing but does not yet apply the crop to a playable or exported video. Source changes have not been built or device-tested.


### Sequential native clip decoding

Selected highlight intervals are now decoded sequentially with Android `MediaExtractor` and `MediaCodec`. The decoder processes the compressed video stream from the previous sync frame through each selected clip's end, checks cancellation during decoding, and applies the nearest timestamped crop-guide rectangle to decoded YUV frames. It persists crop-guided JPEG preview frames at a bounded 8 fps while recording the total number of decoded frames, saved frames, timestamps, and crop rectangles. The checkpoint advances to `native-clip-frames-decoded`.

This is continuous decoding of the selected intervals and produces ordered frame sequences, but it is not yet a playable video. MP4/WebM encoding, synchronized audio muxing, caption burn-in, and final export remain outstanding. Memory is bounded to one decoded image and its cropped bitmap at a time, but disk usage grows with preview duration and resolution. Source changes have not been built or device-tested; codec output formats and YUV plane layouts still require validation across Android devices.


### Native silent MP4 preview encoding

After sequentially decoding selected highlight intervals and applying the time-matched crop guide, Android now encodes the persisted crop-guided frames with a device-supported byte-buffer H.264 encoder and packages each sequence into an MP4 using `MediaMuxer`. The encoder selects a supported YUV420 planar or semiplanar input format, normalizes frame dimensions to even values, uses timestamp-derived presentation times, checks cancellation while feeding and draining codec buffers, and writes one silent MP4 preview per usable highlight. `encoded-clip-previews.json` records each file, dimensions, frame count, duration, byte size, and the explicit absence of audio. The job checkpoint advances to `native-silent-mp4-previews-ready`.

These are 8 fps silent preview renders from sampled frames. They are not final exports: source audio is not muxed, captions are not burned in, and full-rate source frames are not retained. Devices without a compatible byte-buffer H.264 encoder will report an explicit failure. The implementation has not been Gradle-built or tested on hardware; codec color-format compatibility, output playback, and timestamp behavior require device validation.
