# Visual-based highlight evidence

Phase 6, Step 51

## Purpose

`assets/js/visual-highlight-analyzer.js` adds sampled-frame visual-change evidence to existing transcript-derived candidates. It consumes the Phase 4 frame-extraction contract and requires the caller to compute simple image metrics locally for each returned frame.

## Input and trust boundary

The caller must resolve a verified frame extraction request/result and compute metrics from the returned local frame artifacts. This module validates the frame result using `validateFrameExtractionResult()`, requires one metrics record per returned frame request ID, and maps comparisons to the original source timestamps.

Required normalized metrics per frame:
- `lumaMean`: mean luminance from 0 to 1;
- `lumaStdDev`: luminance standard deviation from 0 to 1;
- `edgeDensity`: edge-pixel ratio from 0 to 1;
- optional normalized color histogram with 2 to 256 non-negative bins.

## Visual-change signal

Adjacent sampled frames are compared using luminance, texture, edge-density, and optional color-histogram differences. The weighted difference is a visual-change score between zero and one. A configurable threshold labels a comparison as a possible scene change. Candidate scores combine the peak and average comparison within the candidate's interval.

Evidence records retain both frame artifact references, source-time interval, and component measurements. Candidates with no overlapping frame comparisons receive no invented visual score.

## Editorial safeguards

A cut, camera movement, lighting shift, transition, or animated background can produce a high difference without making the content compelling. Sparse samples can miss short actions. This is not face tracking, gesture recognition, object detection, OCR, scene understanding, or emotion detection. Do not interpret a high score as a good clip by itself. Human review and transcript/audio context remain necessary.

No source media is modified, no real-time playback is used, and no remote processing occurs. The module performs metric comparison only; frame decoding and pixel-metric calculation remain platform adapter responsibilities.

## Example

```js
import { analyzeVisualHighlightEvidence } from "./visual-highlight-analyzer.js";

const result = analyzeVisualHighlightEvidence({
  highlightRequest,
  frameExtractionRequest,
  frameExtractionResult,
  frameMetricsByRequestId,
  transcriptCandidates: transcriptResult.candidates
});
```

All inputs must already be validated and resolved from trusted local storage.

## Not implemented

No native frame decoder, image pixel-metric extractor, scene-recognition model, face/gesture detector, or real-video fixture tests are included. Phase 4 Step 30 remains a request/result contract until platform decoders are connected and tested.

## Acceptance criteria

1. Validates frame extraction results before use.
2. Requires local per-frame image metrics with bounded values.
3. Compares only adjacent sampled frames with source timestamps.
4. Adds visual evidence only where comparisons overlap candidate intervals.
5. Preserves original transcript evidence and timestamps.
6. Does not equate visual change with emotional or editorial quality.
7. Uses no network, real-time playback, or source modification.
