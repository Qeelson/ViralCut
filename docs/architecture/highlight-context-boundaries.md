# Context-preserving boundary suggestions

Phase 6, Step 56.

## Purpose

Use grounded transcript relations to propose adding a missing setup, answer, explanation, or payoff that falls just outside an existing highlight interval.

## API

`suggestContextPreservingBoundaries({ request, highlightResult, transcriptArtifact, contextResult, maxExtensionMs, minRelationConfidence })`

The function validates the candidate result, source fingerprint, transcript artifact, and checksum-pinned local semantic-model identity. Relations must connect a segment already inside a candidate to a timestamped segment outside it.

## Proposal rules

- Supports answer, support, explanation, contrast, continuation, cause, illustration, resolution, and summary relations.
- Proposes only a preceding or following extension that includes the related transcript segment.
- Enforces the request's source bounds and target clip duration maximum.
- Enforces a caller-configurable maximum extension (12 seconds by default).
- Deduplicates identical proposals and prefers the stronger relation.
- Includes the relation and exact added transcript-segment evidence for review.

## No automatic edits

The original highlight result is not modified. The output contains proposals only, each marked `requiresUserApproval: true`. An editor must show the original and proposed duration, let the user preview it, and explicitly accept before applying the new boundaries. If an extension would exceed the clip duration maximum, it is omitted rather than silently trimming existing content.

This is a suggestion heuristic, not guaranteed semantic truth. Model relations can be wrong, and transcript timestamps may be imperfect. Every accepted proposal still requires preview.

## File

`assets/js/highlight-context-boundaries.js`