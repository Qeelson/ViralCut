# Subject tracking contract

Phase 7, Step 59.

## Purpose

Define the local adapter boundary for associating frame-level detections into temporal subject tracks. Step 58 detects subjects in individual frames; this step describes which detections belong to the same moving subject across sampled frames.

## API

- `createSubjectTrackingRequest(...)` binds tracking to the source fingerprint and a matching Step 58 detection result.
- `validateSubjectTrackingCapabilities(...)` checks for local temporal association and bounded track capacity.
- `validateSubjectTrackingResult(...)` checks frame coverage, detection references, category consistency, track reuse, frame gaps, and model identity.

## Result rules

Each returned frame corresponds to one detection frame and carries assignments containing the original `detectionId`, a stable local `trackId`, and the matching category. A track may recur in later frames, but cannot be assigned twice within one frame or change category. Track IDs are temporary tracking identifiers, not identities of real people.

Unassigned detections are reported as warnings so downstream reframing can choose a fallback rather than silently treating missing tracks as proof that no subject exists.

## Privacy and execution

Tracking must be local and must not require real-time playback. Identity recognition, biometric identification, face embeddings, and biometric templates are outside scope. Track IDs are job-local and must not be reused as persistent user identity.

## Limits

This is a contract and validator, not a tracking implementation. It does not run optical flow, feature matching, a neural tracker, or a detector. Real adapter quality must be tested for occlusion, scene cuts, camera motion, crossing subjects, missed detections, variable frame rates, and sparse sampling. The maximum frame gap is a safety bound, not a guarantee of correct association.

## File

`assets/js/subject-tracking.js`
