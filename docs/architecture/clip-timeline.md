# Clip timeline assembly

Phase 8, Step 68.

## Purpose

Assemble a single selected clip into a shared, platform-neutral timeline that Android and desktop render adapters can consume. The timeline uses the original media's millisecond presentation-time axis and maps the selected interval to a zero-based clip timeline.

## API

- `assembleClipTimeline(...)` combines one render request with the matching Phase 7 reframing workflow result.
- `validateClipTimeline(timeline, renderRequest)` verifies source identity, exact interval, duration, audio policy, track boundaries, and crop-keyframe coverage.

## Approval and aspect ratio

The Phase 7 workflow deliberately returns `review_required` and never authorizes automatic export. Timeline assembly therefore requires `userApproved: true` and an explicit approved-plan reference. The selected crop preset must match the output aspect ratio: vertical 9:16, square 1:1, or landscape 16:9. This function does not convert an unreviewed analysis into export permission.

## Tracks and timing

The video track references the original source interval and includes crop keyframes mapped to clip-relative time. The audio track, when requested, uses the exact same source interval and zero-based timeline boundaries. Source presentation timestamps remain the canonical clock so variable-frame-rate media and audio/video synchronization are not silently flattened to an assumed constant frame rate.

Crop keyframes at the clip boundaries are synthesized by holding the nearest preceding planned crop. The renderer is responsible for any later interpolation between keyframes; this step does not invent motion or render pixels.

## Limits

This is a data-only timeline. It does not decode frames, interpolate crop transforms, composite overlays, mix audio, or encode output. Actual timestamp and crop behavior must be tested against variable-frame-rate and rotated source fixtures on each platform.

## File

`assets/js/clip-timeline.js`
