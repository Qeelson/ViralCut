# Scene and shot analysis contract

Phase 7, Step 60.

## Purpose

Describe the local adapter interface for detecting scene transitions and dividing a source video into timestamped shot intervals. Shot boundaries help later reframing avoid carrying a subject crop across a cut into a different camera view.

## API

- `createSceneAnalysisRequest(...)` binds sampled frames to the source fingerprint and duration.
- `validateSceneAnalysisCapabilities(...)` checks local sampled-frame analysis support.
- `validateSceneAnalysisResult(...)` validates transition evidence, ordering, timestamps, confidence, and shot coverage.

## Boundary evidence

Each boundary includes a source timestamp, a type (`hard_cut`, `fade`, `dissolve`, or `uncertain`), confidence, and sampled frame IDs immediately before and after the transition. Shot intervals are ordered, source-relative ranges with job-local IDs.

## Downstream use

A later reframing stage can reset or reinitialize subject tracking at scene boundaries. A scene cut is not itself a highlight, and a visual change does not establish semantic importance. Sparse sampling can miss fast cuts; the adapter should report uncertainty rather than invent precise timestamps.

## Execution and limits

Analysis must run locally, use timestamped sampled frames, and avoid real-time playback or full-video decoding where possible. This contract does not include a scene detector, decode frames, estimate camera motion, or alter the source. Accuracy must be tested on hard cuts, fades, dissolves, flashes, fast edits, static shots, and variable-frame-rate media.

## File

`assets/js/scene-analysis.js`
