# ViralCut on-demand video frame extraction

Phase 4, Step 30

## Purpose

Define a bounded request contract for extracting selected frames from a video after source inspection and keyframe indexing. This enables visual analysis to sample meaningful moments without decoding or retaining every frame of a long video. This step defines request and result validation only; it does not include a working decoder.

## Request contract

`assets/js/frame-extraction.js` requires a durable local source reference, job/request identifiers, the original video stream index, and a completed keyframe-index result for that same stream. Callers provide explicit source-timeline timestamps.

Each batch accepts 1–500 unique timestamps within the indexed duration. Requests are sorted by presentation time to reduce unnecessary seeks while preserving a stable request ID for every requested frame. Frame dimensions are bounded to 4096 pixels per side; normal analysis should request much smaller frames based on the active processing mode. Output formats are JPEG, PNG, or WebP.

## Decode strategy

1. Resolve the source and verified keyframe index locally.
2. For each requested timestamp, seek to the preceding random-access point.
3. Decode forward in presentation order until the closest frame to the requested timestamp is found.
4. Enforce the requested timestamp tolerance and stop decoding that seek segment.
5. Apply display rotation and aspect-ratio handling without stretching the image.
6. Write the frame to managed local temporary storage and return an opaque artifact reference plus actual source timestamp and dimensions.
7. Release decoder surfaces and bounded buffers before processing the next batch.

The adapter must use source PTS/time-base information. Do not calculate frame timestamps from average FPS, especially for variable-frame-rate sources. Packet offsets may accelerate seeking but are adapter-specific and must not replace the durable source reference.

## Resource limits

- Never decode the complete long video just to satisfy a sparse frame request.
- Keep a strict per-batch frame count and output-dimension limit.
- Process frames sequentially or with a small platform-controlled concurrency limit.
- Check available storage and memory before writing outputs; discard incomplete temporary files.
- Allow cancellation between safe seek/decode units and checkpoint completed frame references.
- Do not hold all decoded pixel buffers in memory at once.
- The requested frame timestamps and actual returned timestamps must remain traceable.

## Validation

The shared validator checks matching job/request IDs, source stream identity, successful completion, one result per requested frame, local artifact references, actual timestamps within tolerance, output dimensions within the request bounds, and display rotation. Missing frames, duplicates, unknown request IDs, oversized images, and source modification are rejected. Color metadata and decode-start details are surfaced as warnings when unavailable.

## Privacy and platform behavior

All source reads and frame writes are local. No remote processing or real-time playback is allowed. Android and desktop adapters may use different native decoders, but they must return the same normalized result shape. A browser preview implementation is not a substitute for the native extraction path or background worker.

## Acceptance criteria

1. Requests require a completed index for the exact selected video stream.
2. Timestamps are validated against source duration and deduplicated.
3. Seeking begins at a preceding random-access point and decodes only toward requested frames.
4. Returned frames preserve actual source timestamps and remain within a declared tolerance.
5. Output dimensions, rotation, and local artifact references are validated.
6. Batches are bounded and cancellation-safe.
7. The source remains unchanged and the entire video is not decoded by default.

## Not implemented yet

No native timestamp seek, frame decoder, image encoder, storage adapter, platform-specific implementation, or real-video fixture test is included. Actual extraction must be implemented and tested in the native media engine before this contract can be considered operational.
