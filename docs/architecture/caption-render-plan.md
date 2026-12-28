# Caption and subtitle rendering plan

Phase 8, Step 72.

## Purpose

Convert a verified, timestamped transcript into clip-relative caption cues that a native renderer can burn into frames or export as subtitle sidecars. All cue times are derived from the original source interval and rebased to the clip's zero point.

## API

- `createCaptionRenderPlan({ request, transcriptArtifact, style, mode })` clips transcript segments to the selected source interval and creates ordered caption cues.
- `validateCaptionRenderPlan(plan, request)` validates identity, cue timing, order, and execution constraints.
- `exportCaptionSidecar(plan, format)` serializes a sidecar plan as SRT or WebVTT.

## Timing and layout

- Transcript artifact reference and source fingerprint must match the render request.
- Segments outside the clip are ignored; intersecting segments are clipped to the selected source boundaries.
- Cue times are rebased to clip-relative milliseconds.
- Long speech segments are split into readable timed cues, with configurable line width and maximum lines.
- Cues are ordered and non-overlapping. No speech is invented when transcript data is absent.
- Style settings include font family, size, weight, foreground/background colors, alignment, and vertical position.

## Output modes

- `burn_in`: returns timed overlay-ready cues for the frame compositor.
- `sidecar`: enables SRT and WebVTT serialization.

## Limits

This is cue and subtitle planning only. It does not perform speech recognition, word-level alignment, font shaping, line measurement, text rasterization, subtitle-stream muxing, or burned-in caption rendering. If the transcript has only segment-level timestamps, text splitting is an even division of that segment's duration, not precise word synchronization. Native renderer integration and visual testing remain necessary.

## File

`assets/js/caption-render-plan.js`
