# Multimodal highlight evidence fusion

Phase 6, Step 52

## Purpose

`assets/js/highlight-evidence-fusion.js` combines transcript-derived candidates with optional audio-energy and visual-change evidence. It produces one platform-neutral candidate list for ranking and review.

## Inputs and validation

The required transcript result and each supplied optional analyzer result are validated against the same highlight request using `validateHighlightDetectionResult()`. This enforces matching job/request identity, source fingerprint, transcript reference, original source-time bounds, evidence references, signal bounds, and candidate limits.

Audio and visual results are optional. A result cannot be supplied unless its signal was enabled in the request. The caller must resolve all artifacts from trusted local storage before invoking fusion.

## Matching and fusion

Audio and visual evidence are joined to transcript candidates by stable candidate ID and exact source-time interval. This step deliberately does not create standalone candidates from audio or video alone. Each modality may contribute bounded signals and evidence records.

Evidence is deduplicated by type, artifact reference, time interval, and modality-specific segment/window/frame identifiers. When multiple analyzers supply the same signal, the strongest bounded measured value is retained. The final score is a normalized weighted average over signals that are actually present. Missing modalities are excluded, never silently converted to zero.

The result records the available signals, evidence modalities, signal coverage, and whether audio/visual evidence was included. Candidates are sorted by score, filtered by the request's minimum separation, and returned in original source-time order.

## Safety and editorial limits

This is evidence fusion, not a trained multimodal model. Audio energy is not emotion. Visual change is not semantic scene understanding. Their presence may reflect music, noise, lighting, cuts, or camera movement. No virality or quality prediction is claimed. All candidates remain `needs_review` with `humanReviewRequired: true`.

The fusion limit and minimum gap may be made stricter than the original request, but never relaxed. The function may return fewer suggestions than requested.

## Example

```js
import { fuseHighlightEvidence } from "./highlight-evidence-fusion.js";

const fused = fuseHighlightEvidence({
  request,
  transcriptResult,
  audioResult: validatedAudioResult,
  visualResult: validatedVisualResult
});
```

Pass `null` for unavailable modalities. All inputs must already be loaded and verified locally.

## Not implemented

This module does not connect to a job queue, UI, native media decoder, model runtime, or persistent artifact store. Actual PCM/frame analysis and end-to-end fixture tests remain outstanding.

## Acceptance criteria

1. Rejects any input analyzer result that fails shared request validation.
2. Requires transcript evidence as the candidate discovery base.
3. Matches optional modalities by candidate identity and exact interval.
4. Deduplicates evidence while preserving its source references.
5. Recalculates scores using only available bounded signals.
6. Never weakens request candidate limits or minimum separation.
7. Preserves source timestamps and requires human review.
8. Makes no network, virality, or automatic-approval claims.
