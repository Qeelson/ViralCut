# ViralCut render speed optimization policy

Phase 12, Step 114

## Implemented

Each validated clip in a render workflow now receives a performance policy based on its output dimensions, frame rate, duration, layer count, caption use, selected processing mode, and supplied memory budget.

The policy guides native renderers to:
- Reuse frame buffers and compositing surfaces.
- Keep at most two decoded/composited frames in flight and render clips serially.
- Process short bounded frame chunks and release chunk resources at safe boundaries.
- Composite only dirty layers where the renderer supports it.
- Precompute static caption layout and cache static overlays.
- Stream encoded packets to the muxer instead of retaining a complete clip in memory.
- Validate the estimated workspace against the supplied budget.

## Native renderer obligations

Android and desktop encoders must consume the policy, reuse compatible codec surfaces, avoid redundant conversions/copies when the platform API safely permits it, and release temporary resources on completion, cancellation, and failure. They must preserve source timestamps, audio/video synchronization, output quality settings, and atomic publication.

## Limits

This change produces scheduling and allocation guidance only. It does not modify codec implementations or guarantee zero-copy operation. Actual speed depends on codec support, device memory bandwidth, GPU/CPU behavior, and media complexity. Native adapters must be profiled before claiming a throughput gain.
