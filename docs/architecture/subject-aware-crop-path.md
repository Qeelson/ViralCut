# Subject-aware crop path

Phase 7, Step 63.

## Purpose

Convert sampled subject detections and temporal track assignments into a stable sequence of crop keyframes. The output is a local planning artifact for later rendering, not a rendered video.

## API

`planSubjectAwareCropPath(...)` consumes:
- A Step 62 crop geometry request and selected aspect preset.
- The matching Step 58 detection request/result.
- The matching Step 59 tracking request/result.
- Optional target track IDs, smoothing factor, maximum normalized anchor speed, and fallback anchor.

`validateCropPathResult(...)` checks job identity, strictly increasing timestamps, source bounds, safe margins, and aspect ratio for each keyframe.

## Path behavior

For each sampled frame, the planner joins detection IDs to tracker-assigned local track IDs. It selects the highest-confidence matching detection, or limits selection to explicitly requested track IDs. The detected box center becomes the desired crop anchor.

An exponential smoothing factor reduces abrupt movement. A maximum anchor speed limits how far the crop center can travel between sampled timestamps. When no matching subject is detected in a sample, the prior anchor is held. Crop geometry is recalculated and validated at every keyframe, preserving source bounds and safe margins.

The result retains timestamp, frame ID, selected track/detection ID, confidence, normalized anchor, and source-pixel crop rectangle. A missing subject is a gap in evidence, not proof that the subject left the video.

## Constraints

- Inputs must share the same job and source fingerprint.
- Detection and tracking results must pass their existing validators.
- Timestamps must be strictly increasing.
- Track IDs are local tracking labels, not real-world identities.
- No face recognition, identity inference, biometric processing, or remote calls.
- No interpolation between frames, video rendering, pixel modification, or automatic subject detector/tracker is implemented here. The renderer must interpolate keyframes carefully and preview the result before export.
- This step does not promise that the selected subject remains fully inside the crop. Subject-box containment and multi-subject composition require later refinement.

## File

`assets/js/subject-aware-crop-path.js`
