# Highlight scoring and ranking

Phase 6, Step 49

## Purpose

`assets/js/highlight-ranking.js` ranks existing transcript-derived candidates using only evidence signals that are actually available. It does not invent candidates, timestamps, quotes, or missing modalities.

## Scoring

The default weight profile prioritizes hooks, story completeness, useful information, surprise, and contextual structure. Emotional wording, humor, and controversy have lower weights because transcript text alone is weak evidence for those qualities.

Weights are normalized. Missing signals are excluded and the remaining weights are renormalized, so unavailable audio or visual analysis is never silently treated as a zero score. If semantic context is supplied, only discourse roles and relations that overlap the candidate's transcript segment indexes contribute.

## Ranking and diversity

Candidates must have unique IDs, valid source intervals, and evidence references. The ranker sorts by weighted score, then evidence coverage, then source time. It applies a minimum interval gap to reduce near-duplicate suggestions and returns no more than the configured limit.

A minimum score can be configured, but the default is zero. The ranker may return fewer candidates than requested. Every result remains `needs_review` and `humanReviewRequired: true`.

## Integration

Call this only after validating the transcript highlight result and, when present, the semantic context result. Resolve and validate context artifacts through the trusted local artifact store before passing them in. The module itself does not load files or trust arbitrary job payload references.

```js
import { rankHighlightCandidates } from "./highlight-ranking.js";

const ranked = rankHighlightCandidates({
  candidates: transcriptResult.candidates,
  contextResult: validatedContextResult,
  maxCandidates: 12,
  minGapMs: 8000
});
```

## Limitations

Scores are explainable ranking values, not calibrated probabilities or predictions of social performance. Transcript-derived emotional, humor, and controversy signals remain lexical clues. This step does not analyze audio energy, visual events, speaker delivery, platform trends, or audience retention. The default weights require evaluation against human-labelled examples before being treated as reliable.

## Acceptance criteria

1. Uses only existing evidence-backed candidates.
2. Rejects malformed candidates and duplicate IDs.
3. Excludes missing signals and renormalizes available weights.
4. Uses semantic context only when it maps to transcript segments within a candidate.
5. Preserves source timestamps and candidate evidence.
6. Reduces near-duplicate intervals using a configurable gap.
7. Leaves all candidates subject to human review and makes no virality claim.
