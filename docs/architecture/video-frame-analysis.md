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

Face detection depends on browser API support and is not yet backed by a bundled cross-browser neural model. The saliency pass is heuristic, not object recognition. Temporal tracking now associates face boxes and heuristic visual regions between consecutive sampled frames. It uses bounding-box overlap, center distance, and size similarity, then records track IDs, timestamps, frame coverage, and average signal. Face tracks only exist when the browser actually returns face detections. Visual-region tracks remain heuristic regions, not semantic object or person identities. This is box association across sparse samples, not identity recognition; crossings, occlusion, camera cuts, and large movements can split or incorrectly join tracks. No crop is computed yet. Browser codec support, seek reliability, memory, battery, and thermal limits vary by device. The next stage uses these tracks to guide automatic vertical reframing.

Tests and device checks have not been run.


## Temporal subject tracking

After frame sampling, the local analyzer associates detections only between adjacent sampled frames. Candidate matches are ranked using intersection-over-union, normalized center distance, and bounding-box area similarity. Greedy one-to-one matching prevents two detections in one frame from being assigned to one track. Unmatched detections start new tracks.

Each track stores a stable per-analysis ID, kind (face or visual-region), first and last observed timestamps, per-frame normalized boxes, observation count, frame coverage, and average signal. Face signal is detector confidence when supplied. Visual-region signal is the saliency score.

These are temporal box associations, not proof of persistent real-world identity. Sparse sampling, occlusion, scene cuts, crossing subjects, and detector instability can split or merge tracks. Visual-region tracks do not identify objects or people. Tracking results are persisted in analysis.videoFrameAnalysis.subjectTracks.


## Automatic vertical reframing guide

The analyzer now derives a crop guide for the project's selected aspect ratio (9:16, 1:1, or 16:9). It calculates a crop window that fits inside the source dimensions, prioritizes detected face centers, falls back to the strongest salient region, and finally uses the frame center. A lightweight temporal smoothing pass reduces abrupt crop-position changes between sampled frames.

The saved plan contains normalized crop coordinates, dimensions, focus coordinates, timestamps, and the focus source for each sampled frame. This is a planning artifact only. It does not yet track continuously between samples, guarantee that every subject remains in frame, or render/export a cropped video. Face detection may be unsupported; visual saliency is a heuristic.
