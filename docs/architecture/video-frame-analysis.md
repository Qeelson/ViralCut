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

## Face and visual-subject analysis

For each sampled frame, ViralCut attempts face detection through the browser's experimental `FaceDetector` API when the browser exposes it. Face boxes are stored as normalized coordinates relative to the sampled frame. Browser support is inconsistent, so the job explicitly records whether face detection was available, unsupported, or errored. An unsupported browser does not stop the rest of visual analysis.

ViralCut also calculates up to five visually prominent 25%-sized regions per frame using local luminance variation and colourfulness. These saliency regions are inexpensive visual-attention proxies. They do not identify an object, person, or semantic subject and should not be treated as face detections.

## Limits

Face detection depends on browser API support and is not yet backed by a bundled cross-browser neural model. The saliency pass is heuristic, not object recognition. Neither technique tracks a subject between frames or computes a crop. A scene change or face can be missed between sample timestamps, and fast edits can be underrepresented. Browser codec support, seek reliability, memory, battery, and thermal limits vary by device. The next stage builds temporal subject tracking before automatic reframing.

Tests and device checks have not been run.
