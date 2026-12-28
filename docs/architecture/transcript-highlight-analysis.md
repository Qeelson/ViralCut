# Transcript-based highlight analysis

Phase 6, Step 47

## Scope

`assets/js/transcript-highlight-analyzer.js` implements the first working candidate-discovery pass using a verified, timestamped transcript artifact. It is platform-neutral JavaScript and does not require network access, real-time playback, or modification of the source video.

This is a deterministic heuristic baseline, not a trained AI model or genuine semantic understanding. It is deliberately explicit about that limitation.

## Required transcript artifact

The caller supplies an artifact already resolved and verified by the platform's private local artifact store:

```js
{
  artifactReference: "opaque-local-transcript-reference",
  sourceFingerprint: "fingerprint-for-the-original-source",
  segments: [
    { startMs: 1200, endMs: 4200, text: "A timestamped transcript segment." }
  ]
}
```

Every segment must have non-empty text, positive ordered source-time bounds, and an end time within the source duration. The artifact reference and source fingerprint must exactly match the highlight request. Chunk-relative timestamps must have been reconciled to the original source timeline before this module is called.

## Analysis performed

The analyzer creates bounded windows within the requested clip duration and scores text using explainable lexical features:
- hook-like opening phrases and question/attention patterns;
- contrast and surprise wording;
- emotion-related vocabulary;
- instructional and explanatory wording;
- explicit humor and debate vocabulary;
- sentence endings and sequence length as weak structural clues;
- lexical diversity as a simple text variation feature.

Each returned candidate includes its original source-time interval, a short transcript-derived title, a reason naming the detected wording patterns, normalized heuristic signal values, and references to the exact transcript segments that overlap the interval.

Candidates are ranked by the heuristic score, filtered to the configured minimum gap, and returned in source-time order. The analyzer may return fewer candidates than the requested maximum.

## Signals intentionally not inferred

Transcript text alone cannot reliably establish:
- actual vocal emotion or intensity;
- loudness, music, silence, or audio energy;
- visual changes, facial expressions, gestures, or scene context;
- whether a joke is genuinely funny;
- whether a disagreement is meaningfully controversial;
- whether a story is semantically complete;
- whether a moment will perform well on a social platform.

Lexical matches for emotion, humor, or controversy are weak clues only. They are not a judgment about the speaker's actual emotional state or intent. Audio and visual signal values are omitted until their corresponding evidence artifacts and analyzers exist.

## Result safety

The output is passed through `validateHighlightDetectionResult()`. Each candidate is marked `needs_review` and `humanReviewRequired: true`. The analyzer does not guarantee virality, upload data, generate missing transcript text, or invent candidates to meet a requested count.

An empty transcript returns an empty candidate list with a warning. A mismatched transcript reference/fingerprint or invalid segment timeline fails closed.

## Example use

```js
import { createHighlightDetectionRequest } from "./highlight-detection-contract.js";
import { analyzeTranscriptHighlights } from "./transcript-highlight-analyzer.js";

const request = createHighlightDetectionRequest({
  jobId: "job-123",
  requestId: "highlight-123",
  sourceFingerprint: "source-fingerprint",
  transcriptArtifactReference: "transcript-artifact-123",
  durationMs: 600000,
  targetClipDurationMs: { min: 15000, max: 60000 },
  maxCandidates: 12
});

const result = analyzeTranscriptHighlights({
  request,
  transcriptArtifact: locallyResolvedTranscript
});
```

The example IDs and artifact are placeholders. The caller must obtain the real artifact from the device's trusted local store.

## Remaining work

This step does not connect the analyzer to the job queue or UI, and it does not include a trained local language model, multilingual semantic ranking, speaker diarization, audio energy fusion, or visual analysis. Those capabilities need their own implementation and evaluation. The present baseline should be tested against human-labelled examples before its ranking is trusted.
