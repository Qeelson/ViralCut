# Distinct candidate selection

Phase 6, Step 48

## Purpose

Suppress near-duplicate candidate windows and produce a shortlist of distinct moments. This runs after candidate windows have been constructed and scored.

## Selection rules

Candidates are ordered by descending score, then earlier source timestamp, then stable ID. Candidates below the configured minimum score are excluded. A candidate is rejected when its overlap with an already selected candidate exceeds the configured ratio, or when the configured minimum temporal gap is not met.

The overlap ratio uses the shorter candidate duration as its denominator. This catches a short candidate almost entirely contained inside a longer one, rather than allowing it through merely because the union is large.

Selection stops at the requested count. It never creates substitute candidates. If too few distinct candidates remain, the result reports a shortfall and explains why.

## Output and limitations

The result includes selected candidates with selection ranks and rejected candidate IDs with reasons. It does not alter source timestamps, rewrite scores, or discard the original candidate records.

Thresholds are configuration heuristics and require evaluation against varied long-form videos. This deterministic selector is not an AI model and cannot judge whether a moment is genuinely interesting without reliable upstream evidence.
