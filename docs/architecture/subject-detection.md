# Subject detection contract

Phase 7, Step 58.

## Purpose

Define the local-only interface for detecting people, faces, and optionally generic objects in sampled video frames. Later tracking and crop-planning stages consume these timestamped detections.

## API

- `createSubjectDetectionRequest(...)` binds a detection request to a job, source fingerprint, and existing frame-extraction request.
- `validateSubjectDetectionCapabilities(...)` checks whether a local adapter can satisfy the requested categories and output limits.
- `validateSubjectDetectionResult(...)` validates model identity, frame/timestamp correspondence, confidence thresholds, and normalized bounding boxes.

## Coordinate format

Each subject box uses normalized frame-relative coordinates:

- `x`, `y`: top-left corner from 0 to 1.
- `width`, `height`: positive dimensions from 0 to 1.
- The box must remain fully inside the frame.

The frame's original display rotation must already have been applied by the frame extraction adapter. Detection IDs are local to one frame. A later tracking stage may provide a stable track ID across frames.

## Privacy and safety

Detection is not identity recognition. Results containing names, identity labels, face embeddings, or biometric templates are rejected. The adapter must report local execution and no network use. No face images or biometric data are persisted by this contract.

## Limits

This file defines and validates the adapter contract only. It does not include a detector model, decode frames, infer boxes, track subjects, or perform reframing. Detection quality and model compatibility still require testing against varied people, camera angles, lighting, resolutions, and devices.

## File

`assets/js/subject-detection.js`
