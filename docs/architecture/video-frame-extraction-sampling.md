# ViralCut video frame extraction and sampling

Phase 4, Step 30

## Purpose

Define a bounded, repeatable way to select frames from long videos for later AI analysis. The goal is to avoid decoding every frame while retaining enough temporal coverage to find meaningful moments. This step creates a shared sampling plan and result validators; it does not implement a decoder.

## Pipeline

1. Require a matching source-inspection report and selected original video stream index.
2. Use the keyframe index and source timestamps from Step 29 where available.
3. Build a deterministic sample schedule using uniform time intervals, optionally augmented with keyframe timestamps.
4. Include the first and last decodable frames when the adapter can locate them.
5. Seek and decode only the requested timestamps through the local media adapter.
6. Apply display rotation and scale down while preserving aspect ratio. Do not upscale.
7. Store each extracted frame as a managed local artifact with its source-relative timestamp and dimensions.
8. Verify timestamps, image readability, output dimensions, frame count, and source immutability before committing the frame manifest.

## Sampling strategy

The initial strategies are:

- `uniform`: sample at a fixed time interval across the source duration.
- `uniform_plus_keyframes`: combine uniform samples with timestamps from the keyframe index.

The schedule is deterministic and bounded by `maxFrames`. If the combined candidate list exceeds the limit, the schedule is reduced evenly while retaining the timeline endpoints. This fallback is intentionally predictable; a later AI scene-analysis stage may request additional targeted frames within separate resource limits.

The default interval in the shared plan is two seconds, with a default maximum of 1,200 frames. These are starting policy values, not guarantees of highlight quality or processing speed. Later device runtime guardrails may lower the frame budget for constrained devices. The plan supports an explicit maximum long-side dimension; the default is 640 pixels for initial analysis.

## Timestamp accuracy

- Use presentation timestamps, not frame-number arithmetic based on nominal frame rate.
- Keep source-relative timestamps and preserve the stream start-time relationship.
- Variable-frame-rate sources must be sampled by timestamp-aware seeking.
- If a requested timestamp falls between decodable frames, return the actual decoded presentation timestamp and report the seek deviation.
- Duplicate, missing, or non-monotonic timestamps must be reported, not silently concealed.
- Keyframes are seek anchors, not assumed highlight boundaries.

## Image handling

Frames are analysis artifacts, not replacements for the source video. Preserve aspect ratio, apply rotation as a display transform, and retain relevant color metadata. JPEG or WebP may be used for compact analysis images; PNG is available when lossless pixel data is required. The source is never overwritten.

The adapter must respect the configured long-side limit and avoid upscaling. It should record the actual output dimensions and image format. Any color conversion or orientation transform must be documented in the frame manifest.

## Resource and storage controls

- Decode one frame or a small bounded batch at a time.
- Enforce the plan's maximum frame count and dimensions.
- Write incrementally to local managed storage.
- Check available storage before and during extraction.
- Support cancellation at safe seek/decode boundaries.
- Keep completed frame artifacts when a later frame fails; mark the batch partial and checkpoint progress.
- Never hold all decoded full-resolution frames in memory.

## Adapter capability requirements

A platform adapter must confirm local processing, timestamp seeking, on-demand frame decoding, and requested image format support. Real-time playback capture is not an acceptable production extraction path. Browser playback or codec hints alone do not establish native frame extraction support.

## Not implemented by this step

This contract does not perform timestamp seeking, decode images, create thumbnails, run scene detection, choose highlights, or connect the Android/desktop native media engines. Those require native adapters and real video-fixture tests on each supported platform.

## Acceptance criteria

1. A sampling plan requires a matching inspection report and a real selected video stream.
2. Schedule generation is deterministic and bounded by the configured frame limit.
3. Uniform sampling can be augmented with keyframe timestamps.
4. Capability checks reject real-time playback dependencies and require timestamp seeking and on-demand decode.
5. Result validation checks identifiers, unique timestamps, artifact references, dimensions, frame limits, and source immutability.
6. Source timestamps and aspect ratio remain available for later AI analysis.
