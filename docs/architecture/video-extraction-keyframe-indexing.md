# ViralCut video extraction and keyframe indexing

Phase 4, Step 29

## Purpose

Define how the selected video stream is indexed locally so later stages can inspect representative frames and decode exact clip ranges without first decoding the entire recording. This step adds a shared plan and validators. It does not add a media decoder or claim that video extraction is operational.

## Processing sequence

1. Resolve the durable platform-managed source reference.
2. Use the original video stream index selected from the matching source-inspection report.
3. Read the selected stream through a local demuxer and preserve its original time base, presentation timestamps, stream start time, and duration.
4. Build a keyframe index, recording source-relative timestamps and packet positions or byte offsets when the adapter exposes reliable values.
5. Optionally build a packet index for efficient seeking. Do not copy the entire compressed video stream into a second file unless a later operation explicitly requires it.
6. Decode frames on demand for analysis and preview. The indexer must not decode every frame by default.
7. Preserve rotation, display and pixel aspect ratios, frame-rate/VFR information, and color metadata for downstream rendering.
8. Verify index readability, timestamp ordering, stream identity, duration, and source immutability before committing artifact references.

## Keyframe and packet index semantics

A keyframe is a decoder entry point, not necessarily a good highlight boundary. Keyframe timestamps are used to seek efficiently; later analysis and rendering must still use presentation timestamps to select accurate frame ranges.

Index entries use timestamps relative to the source timeline and retain original stream/time-base information in the adapter metadata. Byte offsets and packet positions are optional because some containers and platform APIs do not expose stable offsets. An adapter must not fabricate them.

The shared result contract requires strictly increasing timestamps and explicit keyframe markers. A separate packet-index artifact is required only when requested and supported. The initial default is a keyframe index with packet-index support requested so adapters can report whether the efficient seek path is available.

## Variable frame rate and timing

- Do not assume a constant frame rate from nominal or average frame-rate metadata.
- Preserve per-frame presentation timestamps when frames are decoded.
- Keep non-zero stream start times and discontinuities visible.
- Do not derive exact clip boundaries by multiplying frame numbers by a nominal frame duration.
- If timestamps are missing, duplicated, or non-monotonic, report the affected range and use a documented recovery path; never silently rewrite the source timeline.
- A keyframe index may be sparse or incomplete for damaged media. Report coverage and warnings rather than claiming a complete index.

## Rotation, aspect ratio, and color

The index plan carries the inspection metadata for rotation, display aspect ratio, pixel aspect ratio, color primaries, transfer characteristics, color space, and bit depth. Indexing must not bake rotation or crop into source packets. Downstream preview and rendering can apply display transforms while preserving the original source.

## Resource limits

Indexing must use bounded packet buffers and incremental writes. The maximum entry count and probe interval are explicit plan limits, not promises that every source can be indexed within a fixed time. Large files, unusual containers, and damaged indexes may require more work or may be unsupported. The adapter must support cancellation at safe packet boundaries and leave interrupted output marked partial.

## Adapter responsibilities

Android and desktop adapters must expose the same normalized result while using platform-appropriate local media APIs. They report supported containers/codecs, keyframe and packet-index capability, timestamp preservation, cancellation behavior, and tested limits. Browser playback support is not proof that an adapter can index or decode the source.

## Not implemented by this step

This contract does not demux packets, create an actual index file, decode frames, extract thumbnails, implement seeking, package FFmpeg, or provide platform workers. Those remain native media-engine work and require real fixture tests on Android, Windows, macOS, and Linux.

## Acceptance criteria

1. A plan requires a matching inspection report and an existing selected video stream.
2. Invalid stream dimensions, output modes, and index limits are rejected.
3. Adapter capability checks require local processing, keyframe indexing, and timestamp preservation.
4. Result validation checks identifiers, artifact references, ordered keyframe timestamps, and source immutability.
5. The contract requests on-demand frame decoding and explicitly rejects a full decode as the default indexing operation.
6. Timing, VFR, rotation, aspect ratio, and color metadata remain available to later stages.
