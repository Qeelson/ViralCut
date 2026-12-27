# ViralCut source video inspection and stream metadata

Phase 4, Step 27

## Purpose

Before extracting audio or video, ViralCut must inspect the actual source container and enumerate its streams. File extensions, MIME types, and browser playback checks are hints only; they are not reliable proof of the codecs or stream layout inside a file.

## Inspection sequence

1. Resolve the durable local source reference and confirm read access without changing the source.
2. Identify the actual container and inspect its metadata.
3. Enumerate every stream, preserving its original stream index.
4. Record codec identifiers and codec profile/level when available.
5. Record stream duration, time base, start timestamp, frame rate, and whether timestamps are variable or discontinuous.
6. For video, record coded dimensions, display dimensions, sample/pixel aspect ratio, rotation/display matrix, pixel format, color primaries, transfer function, and color range when available.
7. For audio, record sample rate, channel count/layout, language, title, default/disposition flags, and start timestamp.
8. Record subtitle, data, attachment, and unknown streams without treating them as audio/video tracks.
9. Perform a small bounded packet probe when supported to detect early corruption, timestamp anomalies, or unreadable packets. A short probe cannot guarantee the entire file is healthy.
10. Return a normalized report and warnings before any extraction starts.

## Shared report contract

assets/js/source-inspection.js defines the versioned request shape, report validation, and default/explicit stream selection. It is a contract and validation layer only. A platform media adapter must supply the actual inspection report.

A report must include matching jobId and requestId, a supported contract version, a container identity, a complete stream inventory, source size/duration where available, integrity observations, and explicit warnings. Unknown metadata remains null or unknown; adapters must not guess values from filenames.

Each stream preserves its original index and includes a type (video, audio, subtitle, data, attachment, or unknown). Video and audio entries carry their relevant codec and technical metadata. Multiple audio tracks are retained, not collapsed into a single assumed track.

## Stream selection

- The default video/audio stream is selected using the container's disposition metadata, falling back to the first compatible stream only when no default is marked.
- The user or a later job setting may select a specific stream index.
- Selecting none explicitly disables that stream type for the requested operation.
- A missing requested stream is an error. Do not silently substitute another language or track after an explicit selection.
- Preserve language and title metadata so the UI can identify tracks clearly.

## Validation and safety

- Container and codec support are distinct. A recognized container does not mean its streams can be decoded on the current device.
- Browser canPlayType, MediaCapabilities, and import-page preview results remain advisory only.
- Protected/encrypted media, missing indexes, malformed headers, unsupported profiles, truncated files, and packet/timestamp errors must be surfaced before extraction where detectable.
- A bounded packet probe is not a full integrity scan. Final extraction and output verification must still detect later decode failures.
- Inspection is local-only and read-only. No source upload, remote metadata service, or paid processing API is allowed.

## Normalized metadata fields

| Area | Fields |
|---|---|
| Container | format name, MIME hint, duration, file size, bitrate, start time |
| Common stream | original index, type, codec, codec profile, language, title, default/forced flags, start time, duration, time base |
| Video | coded/display width and height, pixel format, sample aspect ratio, display aspect ratio, rotation, average/nominal frame rate, variable-frame-rate hint, color metadata |
| Audio | sample rate, channel count/layout, sample format, bitrate, language, default flag |
| Integrity | probe attempted, packet errors, timestamp discontinuities, truncation/protection hints |

Adapters may return additional namespaced metadata, but the shared meanings above must remain stable.

## Failure behavior

- Unreadable source or lost permission: stop and ask the user to reselect the file or restore access.
- Unknown container/stream layout: report unsupported or limited inspection; do not start extraction based on guesses.
- No video stream: reject a video clipping job.
- No audio stream: allow a later video-only workflow only if the job settings permit it; transcription must be skipped with a clear warning.
- Encrypted/protected source: stop if the platform adapter cannot legally and technically read it.
- Corruption: retain packet/timestamp diagnostics and allow later stages to decide whether a safe partial result is possible.

## Not implemented by this step

This step does not add an FFmpeg binary, native decoder, Android MediaExtractor integration, desktop media framework integration, full-file scan, or actual source probing. Those require platform adapters and real media fixtures in subsequent steps.

## Acceptance criteria

1. Inspection requests require a durable local source reference and are versioned.
2. Reports preserve every stream and its original index, including multiple audio tracks.
3. Validation distinguishes hard errors from incomplete/unknown metadata warnings.
4. Default and explicit stream selection are deterministic and reject missing explicit indices.
5. Container identity is not treated as proof of codec decode support.
6. Inspection remains local and read-only, and a short packet probe is never represented as a full-file integrity guarantee.
