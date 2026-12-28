# ViralCut video stream extraction and keyframe indexing

Phase 4, Step 29

## Purpose

Define the shared plan and result contract for locating the selected video stream's random-access points. The index lets later analysis request frames around useful timestamps without decoding the whole source in advance. This is a contract and validation layer, not a working demuxer.

## Plan

`assets/js/video-index.js` builds a plan from a matching source-inspection report and the exact original stream index. It carries the stream codec/profile, dimensions, source start and duration, time base, frame-rate hints, variable-frame-rate flag, rotation, pixel aspect ratio, and color metadata forward.

The adapter must enumerate keyframes/random-access points and preserve original presentation timestamps (PTS), decode timestamps (DTS), and the stream time base. Where supported and requested, retain packet byte offsets. Store entries in presentation order while retaining DTS separately for decoder scheduling. Do not assume a constant frame rate or derive timestamps by multiplying a frame number by an average frame duration.

## Extraction behavior

- Read the selected stream directly from the local source through a demuxer.
- Index random-access points and packet metadata without decoding every frame.
- Do not use HTML video playback, `captureStream()`, or real-time playback as the production indexing path.
- Do not transcode or rewrite the original source.
- Preserve rotation/display geometry, pixel aspect ratio, color metadata, and variable-frame-rate timing for later frame extraction and rendering.
- Treat packet offsets as adapter-specific hints, not portable file handles. The durable source reference remains the authority for reopening the media.
- Report incomplete indexes, malformed timestamps, missing random-access points, and unsupported codecs explicitly.

## Result validation

The shared validator checks matching job/request IDs, selected stream identity, dimensions, duration, time base, timestamp-preservation confirmation, index artifact reference, completeness, and each keyframe's PTS/DTS/presentation timestamp. When packet offsets were requested, each indexed keyframe must include a valid non-negative offset.

A source with no detected keyframes may still be reported as a warning, but it is not silently treated as a complete useful index. Later frame extraction must use a documented fallback or return a clear unsupported result.

## Resource and recovery rules

Indexing should use bounded packet buffers and checkpoint progress by source stream and last verified packet position/timestamp. Cancellation must stop at a safe packet boundary. Partial index files are not completed artifacts; validate and resume or discard them. Keep all work local and leave the source unchanged.

## Acceptance criteria

1. A plan requires a durable source reference and a matching inspection report.
2. The selected original video stream index is retained.
3. Source time base, PTS, DTS, and presentation timestamps are represented.
4. Keyframe entries are ordered by presentation time without assuming constant frame rate.
5. Capability validation rejects remote, real-time-playback, or timestamp-lossy adapters.
6. Result validation rejects incomplete indexes and mismatched stream/job identifiers.
7. No full-frame decode or source rewrite is required to build the index.

## Not implemented yet

No native demuxer, packet reader, keyframe scanner, frame decoder, platform adapter, or real-video fixture test is included in this step. Those are required before ViralCut can extract video frames in practice.
