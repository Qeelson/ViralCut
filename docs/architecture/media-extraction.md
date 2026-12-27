# ViralCut video and audio extraction architecture

Phase 4, Step 26

## Purpose

Define one platform-neutral extraction contract so the same job can be processed on Android, Windows, macOS, and Linux without making the shared UI depend on a particular decoder or media library. This step defines the boundary only; it does not claim that extraction is implemented.

## Pipeline boundary

1. Resolve the durable source reference through the platform adapter.
2. Inspect the actual container and enumerate streams before extraction.
3. Select the required audio and video streams, including language and default-track metadata where available.
4. Extract audio directly from the source timeline through a demuxer/decoder path. Do not play the source in real time or use HTMLMediaElement captureStream as the production extraction path.
5. Build a timestamped video index and decode frames on demand for later analysis. Do not decode every frame by default.
6. Write intermediate artifacts to managed local temporary storage.
7. Verify timestamps, duration, stream metadata, file size, and artifact readability.
8. Commit artifact references and a recoverable checkpoint to the job record.

## Shared contract

`assets/js/media-extraction-contract.js` defines versioned request construction, supported intermediate-format identifiers, capability validation, and result validation. It deliberately does not contain a media decoder, file system implementation, queue, or worker.

Every request contains a durable opaque source reference, job and request identifiers, requested extraction mode, intermediate formats, and explicit local-only/non-realtime requirements. A browser object URL is not a durable source reference and must not be passed as the native source reference.

## Audio extraction

- Audio extraction must be independent of playback speed and source video duration in wall-clock time, subject to device performance.
- Preserve source timestamps and channel layout metadata.
- Support sample-rate conversion only when required by the downstream transcription model, and record the conversion.
- Prefer an intermediate PCM WAV format for a simple initial transcription path; FLAC may be used where lossless storage reduction is beneficial.
- Split long audio into bounded chunks with overlap managed by the transcription stage. Extraction must not silently truncate long sources.
- Handle silent audio, multiple audio tracks, variable sample rate, timestamp discontinuities, and corrupted packets explicitly.

## Video extraction

- Preserve the original source and its timestamps.
- Build a stream and keyframe index first; decode selected frames on demand for visual analysis.
- Frame sampling intervals and maximum dimensions are controlled by later analysis stages and device runtime guardrails.
- Avoid producing a full-resolution duplicate of the source unless a later stage requires it.
- Keep rotation, display aspect ratio, pixel aspect ratio, frame rate, color metadata, and variable-frame-rate timing available to downstream stages.

## Adapter responsibilities

Each native adapter reports supported containers, audio/video codecs, extraction formats, timestamp behavior, maximum tested stream properties, cancellation support, and whether extraction requires real-time playback. The adapter must fail closed when a requested path is unsupported.

Android may use MediaExtractor/MediaCodec and app-managed content URI grants. Desktop adapters may use a packaged and licence-reviewed FFmpeg build or native platform media frameworks. The final engine choice remains open until licensing, packaging, performance, and codec coverage are tested on each platform.

## Failure and recovery

- Missing source access: stop before extraction and request the user to reselect the file.
- Unsupported or encrypted stream: report a specific unsupported-stream error; do not claim success from browser playback hints.
- Insufficient storage: estimate required intermediate space before writing, then monitor actual writes.
- Decode error or timestamp discontinuity: record stream and timestamp context, attempt only a documented recoverable path, and preserve earlier verified artifacts.
- Cancellation: stop at a safe packet/chunk boundary and retain a valid checkpoint.
- Interrupted process: verify partial artifacts before resuming; never treat an incomplete file as completed.

## Privacy and resource rules

All source reads and intermediate writes are local. No network upload or paid cloud processing is permitted. Use bounded buffers, bounded chunk sizes, temporary-file cleanup after verified commit, and runtime checks for memory, storage, and thermal pressure. Do not rely on the Phase 3 browser compatibility report to approve an extraction workload.

## Not included in this step

Actual demuxing/decoding, codec implementation, audio resampling, chunk generation, media engine packaging, platform adapters, transcription, frame analysis, and background workers are later steps.

## Acceptance criteria

1. The shared request contract rejects missing durable source references and unsupported modes/formats.
2. Audio-only, video-only, and combined extraction are represented without platform-specific fields changing shared semantics.
3. Capability validation rejects adapters that require real-time playback or do not confirm local processing.
4. Result validation requires matching job/request IDs and artifact references for every requested stream.
5. The architecture explicitly avoids real-time video playback as the production audio extraction mechanism.
6. The source file is never modified and all intermediate artifacts are locally managed.
