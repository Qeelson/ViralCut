# Highlight candidate deduplication

Phase 6, Step 54. This module removes repeated detections of the same editorial moment after candidate analysis, evidence fusion, and optional boundary refinement.

## Entry point

`deduplicateHighlightCandidates({ request, highlightResult, ...options })`

The input must pass the shared highlight-result validator. The output is validated again against the same request. The function is local, deterministic, and does not decode media, call a model, access the network, or create new candidates.

## Duplicate signals

- Temporal intersection-over-union (IoU) identifies near-identical intervals. The default duplicate threshold is 0.72.
- Strong containment is treated as a duplicate only when transcript support agrees: shared transcript segment references (default ratio 0.5) or normalized token Jaccard similarity (default 0.72).
- Text comparison uses candidate transcript text, text, and title when present. Titles alone are weak evidence, so containment is still required.
- Exact temporal duplicates can be collapsed even if transcript text is unavailable.

## Preserve meaningful adjacent moments

Overlap alone does not imply duplication. Candidates that overlap partially but have different transcript evidence and content remain separate unless they meet the explicit same-moment tests. This protects complementary moments in a conversation.

## Winner and evidence policy

The strongest-scoring candidate wins, with duration and earlier source time as tie-breakers. Its original interval is retained rather than taking a union, so clip duration and Step 53 boundary refinements are not silently changed. Compatible evidence from the suppressed candidate is merged only when it overlaps the winner's interval. Signal values are combined by maximum, not added, to avoid inflating scores. Suppression records identify the winning candidate and reason.

The request's maximum candidate count and minimum separation are reapplied. A caller may make these constraints stricter but cannot weaken them. All retained candidates remain `needs_review` and require human review.

## Limits

This is deterministic heuristic deduplication, not semantic understanding. It can miss duplicates when transcripts differ substantially, and can suppress distinct moments that are genuinely near-identical in both time and transcript. The UI should allow users to inspect retained clips and restore/re-run candidate selection if needed.