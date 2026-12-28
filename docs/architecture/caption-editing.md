# Timed caption editing model

Phase 11, Step 102.

ViralCut now provides a shared timed-caption model in `desktop/renderer/src/caption_edit.rs`.

## Supported editing operations

- Create a caption track associated with a clip and its duration.
- Add caption segments with text and source-relative start/end times.
- Edit a segment's text independently from its timing.
- Adjust the start and end times of a segment.
- Remove a segment.
- Retrieve the caption segment or segments active at a preview playhead position.
- Keep segments sorted by start time for timeline presentation.

Validation rejects blank clip/segment IDs, blank caption text, text longer than 240 characters, zero-length/reversed timing, timing beyond the clip duration, and duplicate segment IDs.

## Integration boundary

This is the shared editing data model. The existing browser editor's single caption text field is not yet wired to this multi-segment model, and caption segments are not yet burned into exported MP4 files. Timeline UI, persistence, styling controls, transcription import, and renderer integration remain separate work.

## Tests

Unit tests cover sorting, text edits, timing edits, playhead lookup, invalid values, duplicate IDs, and deletion. Tests have been added but have not been executed in this change.
