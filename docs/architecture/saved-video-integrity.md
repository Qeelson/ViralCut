# Saved video integrity verification

Phase 10, Step 100.

## Structural MP4 verification

The shared delivery core now provides `verify_mp4_integrity`. It reads the saved file incrementally and checks:

- The file is non-empty.
- Every top-level ISO-BMFF box has a complete header and a valid size within the file boundary.
- Extended-size and size-to-end boxes are handled.
- Required top-level `ftyp`, `moov`, and `mdat` boxes are present.
- The returned report includes file size, top-level box count, and required-box flags.

This catches truncation, invalid box boundaries, and incomplete container layouts without loading the full video into RAM. It is suitable as a lightweight post-export check on constrained devices.

## Important limitation

This is not a full MP4 decoder. It does not validate codec bitstreams, every nested atom, timestamps, audio/video synchronization, or successful playback. A production host should additionally use a locally available, licence-reviewed media probe/decoder where available and optionally decode representative frames and audio samples. The integrity report must not be presented as proof that the video plays correctly.

## Integration guidance

Run structural verification against the final saved path after export and before showing a strong “verified” status. If verification fails, keep the file available for diagnosis or retry rather than silently deleting a previously completed export. Record the error against that clip and preserve other successful exports.

## Verification status

Unit tests cover a valid minimal box layout, empty files, truncated/invalid boxes, and missing required boxes. Tests have been added but not executed here. Real MP4 samples from Android and desktop encoders still need cross-platform validation.
