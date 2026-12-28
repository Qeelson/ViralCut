# Highlight story-context evaluation

Phase 6, Step 55.

## Purpose

Evaluate whether each existing highlight candidate contains enough of the surrounding question, claim, explanation, or story payoff to make sense when watched on its own.

## API

`evaluateHighlightStoryContext({ request, highlightResult, contextResult })`

The highlight result must pass the shared candidate validator. The semantic context result must match the same job, request, source fingerprint, transcript artifact, and checksum-pinned local model identity. Context roles and relations are mapped back to the candidate's transcript segment evidence.

## Assessment

Each candidate receives a `storyContext` object containing:
- a bounded completeness estimate based on structural roles and relations;
- a label such as `self_contained`, `may_need_setup`, `may_need_payoff`, or `context_incomplete`;
- the discourse roles found inside the candidate;
- evidence of relevant relations contained inside the candidate;
- indicators that a related setup or payoff exists outside the current interval.

This helps distinguish a strong-sounding sentence from a complete exchange. A question whose answer falls outside the interval can be flagged for review, as can a story setup whose payoff is missing.

## Safety and scope

This step does not alter clip timestamps, candidate scores, duration, ranking, or source media. It does not fabricate missing dialogue or automatically expand a clip. Later boundary selection can use the assessment to propose a context-preserving extension, subject to the source duration and target clip-length limits.

The score is heuristic and based on semantic model output. It is not a factuality score, intent detector, or prediction of audience engagement. If no transcript segment evidence exists, context is marked unavailable rather than guessed.

## Files

- `assets/js/highlight-context-evaluation.js`
- `docs/architecture/highlight-context-evaluation.md`