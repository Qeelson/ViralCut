# ViralCut explainable AI highlight detection contract

Phase 6, Step 46

## Purpose

Define the shared, platform-neutral request and result boundary for discovering promising short clips from a long video. Android and desktop workers must produce the same candidate format while running all analysis locally.

This is a contract and validation layer. It does not yet run an AI model, select real moments, or render clips.

## Inputs

A request requires:
- stable job and request IDs;
- source fingerprint and verified transcript artifact reference;
- source duration;
- target clip duration range;
- maximum candidate count and minimum gap between candidates.

Optional evidence references can include:
- audio-quality/energy analysis from Phase 4;
- the indexed video stream and its timestamps;
- a later visual-analysis artifact.

The analyzer must validate that every referenced artifact belongs to the same source fingerprint and job before using it. A transcript alone is enough to begin text-based analysis, but it is not enough to claim visual or audio evidence.

## Candidate evidence model

Each candidate has a stable ID, source-time start/end, concise title, evidence-based explanation, normalized score, status, signal scores, and one or more evidence references.

Supported explainable signals:
- hook or opening strength;
- emotional intensity;
- surprise or unexpected development;
- story completeness;
- useful information;
- humor;
- controversy or disagreement;
- audio energy;
- visual change.

Signal scores are normalized from zero to one. They are evidence features, not calibrated probabilities. Scores from different models or devices must not be compared as if they were calibrated until measured on a shared evaluation set.

Evidence references must point to real local artifacts and time ranges that overlap the candidate. Transcript evidence should identify the relevant transcript segment or word-time range. Audio and visual evidence must point to their corresponding verified analysis artifacts. Never fabricate quotations, reactions, visual events, or confidence values.

## Candidate status and human review

- `candidate`: potentially useful clip, always requiring human review.
- `needs_review`: insufficient or conflicting evidence needs closer inspection.
- `rejected`: the analyzer retained a trace for diagnostics but does not recommend the moment.

A candidate score is a ranking aid, not a guarantee of virality or quality. The UI must let users preview and reject candidates. The system must return fewer clips rather than invent weak candidates to satisfy a requested count.

## Timing and duplicate control

All candidate timestamps use the original source timeline, not chunk-relative time. Candidate intervals must remain inside the source duration and requested clip-duration range. Candidates are ordered and separated by the configured minimum gap to reduce near-duplicate suggestions. Overlapping transcript chunks must already have been reconciled before highlight analysis.

## Local processing and privacy

The contract requires local-only processing, no network dependency, no real-time playback, and an unchanged source. Transcript and evidence artifacts remain on the device. A platform adapter must reject missing, stale, mismatched, or corrupt input artifacts before analysis.

## Implementation boundary

`assets/js/highlight-detection-contract.js` exports:
- `createHighlightDetectionRequest`: validates the input artifact references, duration bounds, signal selection, and resource limits.
- `validateHighlightDetectionCapabilities`: checks local execution and requested evidence/signal support.
- `validateHighlightDetectionResult`: checks source/request identity, candidate timing, uniqueness, separation, evidence references, normalized scores, and mandatory human review.

## Not implemented in Step 46

No highlight model, semantic classifier, audio/visual fusion, candidate ranking algorithm, native inference runtime, worker, or media preview is connected by this step. Those are subsequent Phase 6 steps. The contract alone does not make the app capable of finding highlights.

## Acceptance criteria

1. A request is pinned to a source fingerprint and verified transcript artifact.
2. Optional audio/video evidence references are explicit and independently validated by the worker.
3. Candidate timestamps remain on the original source timeline and within clip-duration bounds.
4. Every candidate has evidence references and a human-readable reason.
5. Signal scores are bounded and are not described as calibrated probabilities.
6. Duplicate/nearby candidate intervals are rejected using the configured gap.
7. Local-only, non-realtime, read-only processing is mandatory.
8. No virality guarantee is permitted, and human review remains required.
9. The system may return fewer candidates than requested rather than fabricate results.
