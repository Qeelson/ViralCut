# Camera-motion analysis contract

Phase 7, Step 61.

## Purpose

Define the local adapter boundary for estimating camera movement and stability within each shot. These signals help later crop planning distinguish subject movement from camera movement and avoid unnecessary crop jitter.

## API

- `createCameraMotionRequest(...)` binds sampled frames, source dimensions, and scene/shot intervals to one source job.
- `validateCameraMotionCapabilities(...)` requires local sampled-frame analysis and per-shot motion estimation.
- `validateCameraMotionResult(...)` checks model identity, sample/frame references, shot assignment, motion labels, finite transforms, and stability scores.

## Motion evidence

Supported labels include static, pan, tilt, zoom, dolly, handheld, mixed, and unknown. Samples may report global translation (`dx`, `dy`), scale change, rotation, confidence, and a normalized stability score. The result is an estimate, not a camera-control command.

Motion is evaluated within scene intervals so a cut is not mistaken for a large camera movement. Uncertain or missing estimates must lead to conservative crop behavior rather than aggressive compensation.

## Execution and limits

Analysis must be local, sampled-frame based, and independent of real-time playback. This contract does not implement optical flow, feature matching, camera calibration, stabilization, or crop movement. It does not prove that motion came from the camera rather than moving objects or parallax. Accuracy requires testing with pans, tilts, zooms, handheld footage, moving subjects, scene transitions, and low-light clips.

## File

`assets/js/camera-motion-analysis.js`
