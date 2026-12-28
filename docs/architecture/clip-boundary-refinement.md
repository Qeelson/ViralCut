# Intelligent clip-boundary detection

Phase 6, Step 53

## Purpose

`assets/js/clip-boundary-refinement.js` improves the in/out points of existing highlight candidates. It does not discover new moments or change the candidate's editorial meaning.

## Boundary evidence

1. Timestamped transcript segments provide nearby speech starts and ends.
2. When a validated local audio-analysis result is supplied, silence regions can provide additional boundary cues.
3. Original source timestamps are preserved. Audio-relative silence offsets are mapped through the audio request's source start time.

The function only considers boundaries within a configurable shift window (default 1.8 seconds). It prefers a speech edge and may use a nearby silence edge when it trims dead air without moving outside that window.

## Duration and separation safeguards

Every adjusted interval is checked against the original request's minimum and maximum clip duration, source bounds, and minimum gap between candidates. If a natural speech boundary conflicts with these constraints, the interval is fitted around its original midpoint to preserve the required duration. Candidates are re-ranked and separated after refinement. No extra clips are fabricated.

## Evidence and review

The result retains evidence that still overlaps the refined interval and adds transcript-segment references for the aligned boundaries. Nearby silence evidence is recorded only when it intersects the resulting clip. Candidates remain `needs_review` and require a human preview, especially at the first and last second.

## Limitations

This is timestamp-based heuristic refinement, not speech recognition, word-level forced alignment, prosody modeling, or semantic sentence parsing. Segment-level timestamps may be coarse, so boundaries can still cut a word or phrase. Silence detection can confuse a deliberate pause with a natural edit point. Actual audio decoding and transcript generation remain platform-adapter work.

## Example

```js
import { refineClipBoundaries } from "./clip-boundary-refinement.js";

const refined = refineClipBoundaries({
  request,
  highlightResult: fusedResult,
  transcriptArtifact,
  audioAnalysisRequest,
  audioAnalysisResult
});
```

Pass both audio arguments or neither. All artifacts must be resolved from trusted local storage.

## Acceptance criteria

1. Validates the original candidate result and transcript identity.
2. Uses original-source transcript timestamps and optional validated silence regions.
3. Limits every boundary shift to the configured window before duration fitting.
4. Preserves requested clip-duration and candidate-separation constraints.
5. Retains or adds evidence overlapping every refined candidate.
6. Does not create new candidates or modify source media.
7. Leaves every candidate marked for human review.
