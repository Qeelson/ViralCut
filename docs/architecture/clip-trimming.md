# Clip trimming model

Phase 11, Step 101.

ViralCut now has a platform-neutral trim model in `desktop/renderer/src/clip_edit.rs`.

## Behavior

- Stores trim-in and trim-out as integer milliseconds relative to the original source.
- Starts with the full source selected, or accepts an explicit valid range.
- Rejects empty sources, zero-length/reversed ranges, and trim-out values beyond the source duration.
- Supports moving either trim handle without allowing the handles to cross.
- Keeps the preview playhead inside the selected range when seeking or changing trim boundaries.
- Exposes the selected duration and trim-relative preview offset for timeline labels and renderer adapters.

The existing desktop render request already accepts source-relative start/end milliseconds. The host/editor adapter can pass this model's `start_ms` and `end_ms` directly to that request.

## Scope and limits

This step adds the shared editing contract and its validation, not a finished visual timeline or a completed browser-to-native render bridge. The existing editor page has trim sliders, but those settings are not yet guaranteed to alter the exported MP4. Platform UI wiring, draggable timeline handles, frame-accurate snapping, and persistence of edits are later integration work.

## Tests

Unit tests cover full-source selection, custom ranges, invalid bounds, handle movement, preview clamping, and clip identity. Tests were added but have not been executed in this change.
