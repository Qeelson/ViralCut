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

The Android service now imports and resolves a private source, demuxes compressed media, decodes audio to PCM WAV, downloads and verifies the pinned local Whisper Tiny model on first use, runs native whisper.cpp inference through JNI, ranks transcript-based highlights, analyzes representative video frames, sequentially decodes selected highlight intervals, applies crop guides, and encodes H.264 MP4 video with source-timestamped AAC audio. It writes timestamped transcripts, highlight suggestions, visual crop guides, decoded preview frame manifests, silent video intermediates, audio-muxed MP4 clips and a final clip manifest into the job workspace.

The native path now produces individual MP4 clip files with synchronized source audio and basic timestamp-matched burned-in captions. It is still an early preview/export pipeline: video is generated from crop-guided frames sampled at 8 fps, caption styling and editing are not exposed, there are no native editing controls or user-facing clip library, and final release packaging is not complete. The shared browser workspace does not yet provide a complete end-to-end native queue and recovery experience. This source implementation has not been built into or verified as an APK.

The next Android integration work must implement a local native media engine, connect job checkpoints and progress to the shared job contract, and wire the workspace to this bridge. Android 15+ media-processing foreground services have OS-enforced time limits; force-stop, reboot, battery restrictions, and thermal pressure also affect execution. A foreground service improves continuity but cannot guarantee completion in every condition.

## Build

Open this directory in Android Studio with JDK 17 and Android SDK Platform 35 installed. The project uses Gradle Kotlin DSL, Android Gradle Plugin 8.7.3, Kotlin 2.0.21, AndroidX Core 1.15.0, and WebKit 1.12.1. The app module includes the repository's existing `app/` folder as packaged WebView assets.

No APK is checked into Git.

## Durable job state update

The SQLite job store now has a versioned migration for stage, progress, attempt count, and optional checkpoint JSON. Jobs left running when the process ends are marked interrupted, and the native engine callback contract can persist checkpoints. Recoverable records are queryable in update order. This is groundwork only: automatic resume, a recovery UI, reboot scheduling, and the native processing engine are not implemented.

## Native source import foundation

The Android workspace now has an Android-only import control backed by the Storage Access Framework. It streams the selected video into app-private storage, hashes it, verifies the copy, and finalizes it under a content-addressed filename without loading the entire file into memory. The browser receives only source metadata and a stable source ID. The source is resolved by the native processing engine using its SHA-256 identifier. The engine now continues beyond transcription to create crop-guided MP4 clips with AAC audio; see the current implementation boundary and native audio muxing section below.


### Native clip library

Completed native jobs expose their generated MP4 clips in the Android job history. The bridge validates each job ID and clip filename, resolves files only inside that job's private `processing-jobs/<jobId>` directory, and returns metadata plus a FileProvider content URI. The workspace provides Play and Share actions; Android grants temporary read access to the selected external player or sharing target. The FileProvider is not exported and exposes only the app-private processing-jobs directory.

The Android video path now retains every decoded frame in each selected interval, applies the nearest timestamped crop guide and burns active transcript captions into each frame. H.264 encoding uses source presentation timestamps and a frame-rate estimate derived from decoded frame intervals, then AAC audio is muxed against the source timeline. Intermediate JPEG frames are removed after successful encoding to reduce retained storage. This removes the former 8 fps sampling cap, but it still uses disk-backed intermediate frames and has not been verified on devices with variable-frame-rate, high-resolution, or long-form footage. It is not yet an editable, release-ready final export. Native clip playback and sharing are implemented in source but have not been Gradle-built or device-tested.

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


### Native H.264 MP4 video encoding

After sequentially decoding selected highlight intervals and applying the time-matched crop guide, Android now encodes the persisted crop-guided frames with a device-supported byte-buffer H.264 encoder and packages each sequence into an MP4 using `MediaMuxer`. The encoder selects a supported YUV420 planar or semiplanar input format, normalizes frame dimensions to even values, uses timestamp-derived presentation times, checks cancellation while feeding and draining codec buffers, and writes one silent MP4 preview per usable highlight. `encoded-clip-previews.json` records each file, dimensions, frame count, duration, byte size, and the explicit absence of audio. The job checkpoint advances to `native-silent-mp4-previews-ready`.

These are 8 fps video renders from sampled frames. Source audio is added in the subsequent AAC muxing stage. Captions are not burned in and full-rate source frames are not retained. Devices without a compatible byte-buffer H.264 encoder will report an explicit failure. The implementation has not been Gradle-built or tested on hardware; codec color-format compatibility, output playback, and timestamp behavior require device validation.


### Native AAC audio muxing

After the H.264 video preview is encoded, Android reads the selected source interval from the locally decoded PCM WAV, encodes that interval with the device AAC-LC encoder, and muxes the AAC track with the H.264 video using MediaMuxer. Both tracks use clip-relative presentation timestamps derived from the original source timeline. The pipeline writes one MP4 per selected highlight and records source start/end times, byte size, codecs, and audio inclusion in final-clips.json. The audio-only intermediate is removed after successful muxing, and partial output files are cleaned up when a clip fails.

The current AAC path supports mono or stereo PCM WAV input and sample rates from 8 kHz to 96 kHz, subject to device encoder support. The video track remains an 8 fps render from sampled crop-guided frames. Caption burn-in is now performed during frame encoding using the active timestamped Whisper segment, with a simple two-line white-on-dark bottom overlay. Caption style editing, full-rate frame export, and the native clip library are still outstanding, so the manifest deliberately keeps finalExportReady false. The source has not been Gradle-built or tested on physical devices; audio/video synchronization, AAC codec compatibility, MP4 playback and long-video resource behavior still require validation.


### Native transcript caption burn-in

The H.264 frame encoder now reads the native Whisper timestamped transcript alongside the crop-guided frame manifest. For each saved frame it selects the source-timeline transcript segment active at that frame timestamp, draws a readable two-line white caption with a dark rounded background near the bottom, and encodes the captioned bitmap into the H.264 stream. Per-clip manifests record how many frames received captions and whether burn-in occurred. The engine checkpoint includes the caption status, and the following AAC mux stage preserves the audio/video timeline.

This is a first native caption renderer, not the full browser caption editor: it currently uses one fixed style, Whisper segment timing rather than word-level timing, and the video remains limited to 8 fps sampled frames. Caption font, colour, position and timing controls are not yet connected to the Android UI. The implementation has not been built or tested on a device.


### Full-frame-rate rendering update

The native sampler now persists every decoded frame in each selected clip interval rather than saving one frame every 125 ms. The H.264 encoder derives a nominal rate from the initial presentation timestamp intervals, checks the device encoder against that rate, and queues each frame using its source-relative presentation timestamp. Caption burn-in is applied per retained frame. Intermediate JPEGs are deleted after each clip encodes successfully. This increases temporary disk use and encode time, especially for long or high-resolution clips. Frame-rate preservation, audio sync, device codec compatibility, and cancellation behavior still require a real Gradle build and device testing; no such verification is claimed.
