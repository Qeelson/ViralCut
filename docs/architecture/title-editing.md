# Title editing model

Phase 11, Step 103.

ViralCut now provides a shared timed title-overlay model in `desktop/renderer/src/title_edit.rs`.

## Supported operations

- Add and remove title overlays associated with a clip.
- Edit title text and source-relative start/end times.
- Choose top, center, or bottom placement.
- Set a bounded font size and six-digit hexadecimal text color.
- Query which title overlays are active at a preview playhead position.
- Keep overlays ordered by start time.

Validation rejects blank IDs/text, titles longer than 120 characters, invalid or out-of-clip timing, duplicate IDs, font sizes outside 12–120 logical pixels, and malformed hex colors.

## Integration boundary

This is a shared title-editing data model, not a finished title editor screen. The browser editor does not yet expose these title controls, and the title overlays are not yet burned into exported MP4 files. Persistence, typography choices beyond the initial style fields, animation, and renderer integration remain follow-up work.

## Tests

Unit tests cover ordering, text/timing/style edits, active-at-playhead lookup, validation, duplicate IDs, and removal. Tests have been added but have not been executed in this change.
