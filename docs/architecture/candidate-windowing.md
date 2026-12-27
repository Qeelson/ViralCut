# Candidate-window construction

Phase 6, Step 47

## Purpose

Convert already detected, timestamped evidence anchors into candidate clip windows. The input anchors may come from transcript emphasis, semantic analysis, scene changes, motion, or audio analysis. This module does not discover those signals itself.

## Window construction

Anchors are sorted by source timestamp. Nearby anchors are clustered when their gap is within the configured merge gap and the combined span does not exceed the maximum clip duration. Each cluster becomes one source-relative window, expanded with context padding and adjusted to the configured minimum and maximum duration.

Windows are clamped to the source duration. Every output carries a normalized score and the unique evidence references that contributed to it. The candidate cap is applied after deterministic construction, preserving chronological order.

## Constraints and limitations

- Inputs must already have valid source-time bounds and normalized scores.
- The default merge gap and context padding are heuristics, not empirically tuned values.
- A cluster that cannot produce a window within the requested duration range is omitted.
- This step does not rank final clips, remove cross-window overlap, inspect media, or run an AI model.
- No weak candidate is fabricated when evidence is absent.
- Processing is local by contract; no network or real-time playback is required.

The module is a pure candidate-window builder. A platform media runtime and real evidence producers are still required before end-to-end highlight detection works.
