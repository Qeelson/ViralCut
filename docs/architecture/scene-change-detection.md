# ViralCut scene-change detection

Phase 4, Step 31

## Purpose

Identify likely visual scene boundaries from the timestamped frame samples produced in Step 30. Scene changes can help later highlight analysis understand when the setting, camera shot, or activity changes. A cut is not automatically an interesting moment and must not be treated as a clip recommendation by itself.

## Inputs and outputs

Input is a verified local frame manifest containing frame artifact references, source-relative presentation timestamps, dimensions, and stream identity. The plan identifies the manifest by durable opaque reference and sets a bounded candidate limit.

Output is an ordered list of candidate boundaries. Each entry contains a source-relative timestamp, normalized change score from 0 to 1, and a boundary type such as hard_cut, fade, dissolve, or uncertain. The adapter should retain evidence references to the adjacent sampled frames so later stages can inspect why a boundary was proposed.

## Initial detection methods

- Histogram difference: compare normalized color/luminance distributions between adjacent samples. Useful for broad visual changes, but can be fooled by lighting flashes or large motion.
- Mean absolute difference: compare normalized pixel values after consistent resize and color conversion. Useful as a simple baseline, but camera movement can produce large scores.
- Combined: combine normalized histogram and pixel-difference signals with documented weights. This is the initial default contract method.

The contract accepts a normalized score and threshold but does not prescribe a universal threshold as optimal. The default 0.32 is a starting value that must be calibrated against a varied local test set. Different content types, sample intervals, frame sizes, and compression levels can change score distributions.

## Detection behavior

- Compare frames in timestamp order, not by assumed constant frame rate.
- Use the actual timestamps in the frame manifest.
- Support hard cuts and gradual transitions where sampling density permits.
- Suppress isolated flash-like changes when adjacent evidence suggests a brief lighting event rather than a lasting scene change.
- Apply a configurable minimum scene duration to reduce duplicate or overly dense boundaries.
- When a transition occurs between sparse samples, report an approximate interval or uncertainty rather than inventing an exact frame timestamp.
- A missing or unreadable frame must be reported and must not silently shift later timestamps.

## Resource and privacy rules

Scene detection operates on already downscaled local analysis frames. Process in bounded batches, avoid retaining every decoded image in memory, and enforce the candidate limit. It must not play the source video in real time, upload frames, or call paid cloud services.

## Relationship to highlight detection

Scene boundaries are supporting evidence only. A quiet scene change may be irrelevant, while an important statement or action may occur within one continuous shot. Later highlight scoring should combine scene structure with transcript meaning, audio cues, motion/activity, and user settings. Do not fill a requested clip count with weak candidates merely because enough scene boundaries exist.

## Adapter contract and validation

The shared module `assets/js/scene-detection.js` defines a versioned plan, normalized boundary-score classifier, capability checks, and result validation. Adapters must confirm local processing, frame-manifest input, bounded memory, and support for the requested method. Result timestamps must be ordered and scores normalized.

## Not implemented by this step

This contract does not calculate image histograms, compare pixels, classify transitions with a trained model, or decode frames. A real local algorithm and platform worker must be connected and evaluated on varied footage before scene detection is considered operational.

## Acceptance criteria

1. A plan requires job/request IDs and a durable frame-manifest reference.
2. Method, threshold, minimum scene duration, and candidate limits are validated.
3. Boundary classification is deterministic for a supplied normalized score.
4. Result validation enforces ordered timestamps, normalized scores, matching manifest identity, and candidate limits.
5. The architecture clearly distinguishes scene boundaries from highlight quality and forbids real-time playback or network processing.
