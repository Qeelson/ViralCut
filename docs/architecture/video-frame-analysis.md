# ViralCut local video frame analysis

## Scope

This stage samples the source video locally and extracts compact visual descriptors. It does not upload media or retain sampled frame images.

## Sampling

The workspace uses the browser's native video decoder with a local object URL. It samples between 2 and 24 evenly spaced timestamps, draws each decoded frame to a 160 × 90 canvas, and reads the resulting pixels. The sampling cap bounds the amount of retained descriptor data, while the browser remains responsible for codec support and seeking performance.

## Descriptors

Each frame stores:
- Timestamp on the source-video timeline.
- Average luma brightness.
- Luma standard deviation as a simple contrast estimate.
- Average RGB channel range as a colorfulness estimate.
- A 64-value 8 × 8 luma grid.
- Mean absolute grid difference from the previous sampled frame as a scene-change score.

The job stores source dimensions, sampling dimensions, duration, aggregate descriptor averages, all sampled descriptors, and up to eight strongest sampled scene changes.

## Limits

This is deterministic frame sampling, not semantic visual understanding. It does not detect faces, identify people or objects, track subjects, assess gestures, or compute a crop. A scene change can be missed between sample timestamps, and fast edits can be underrepresented. Browser codec support, seek reliability, memory, battery, and thermal limits vary by device. The next stages add subject detection and tracking before automatic reframing.

Tests and device checks have not been run.
