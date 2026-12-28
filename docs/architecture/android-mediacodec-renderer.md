# Android MediaCodec rendering adapter groundwork

Phase 8, Step 76.

## Added source

`android/whisper-runtime/src/main/java/com/viralcut/whisper/AndroidMediaCodecAdapter.kt`

## Scope

- Queries Android's regular codec list for an H.264 encoder.
- Checks declared surface-input, output-size/frame-rate and bitrate support.
- Configures a MediaCodec H.264 surface encoder using the requested dimensions, frame rate and bitrate.
- Creates an MP4 MediaMuxer in app-private storage.
- Exposes the encoder input Surface and muxer track/sample methods for the future compositor and audio pipeline.
- Writes to a temporary output and refuses to overwrite an existing export. The final file is published only after the caller drains end-of-stream and calls `finish()`.

## Safety and limitations

This adapter does not decode source video, composite crop/caption/overlay layers, drive timestamped frames, encode audio, drain the encoder output loop, or coordinate audio/video end-of-stream. The renderer host must provide those parts and preserve presentation timestamps. The muxer requires all output tracks to be registered before it starts.

Codec declarations are capability hints, not a sustained performance test. Hardware acceleration is not guaranteed by the class name. It supports only MP4/H.264 at this stage; VP9, AV1, WebM, AAC encoding, adaptive thermal throttling and native job-store integration remain separate work.

The class has not been compiled against an Android SDK or run on a device. Validate API behavior, codec quirks, orientation, timestamp monotonicity, audio/video sync, thermal behavior and storage failure handling before enabling it in the app.

## Build placement

The source is placed alongside the existing Android whisper runtime under the package `com.viralcut.whisper` so the future Android host can include the same native module. No app module, Gradle wrapper, native binary, third-party dependency download, or GitHub Pages deployment is added by this step.
