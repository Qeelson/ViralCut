# Local highlight-analysis workflow

Phase 6, Step 57.

## Purpose

Provide one explicit orchestration entry point for the Phase 6 highlight-analysis modules. It turns validated local artifacts into a ranked, evidence-backed shortlist and optional context-preserving boundary suggestions.

## API

`runLocalHighlightAnalysis({ request, transcriptArtifact, audioAnalysisRequest, audioAnalysisResult, frameExtractionRequest, frameExtractionResult, frameMetricsByRequestId, contextResult, boundaryOptions, deduplicationOptions, rankingOptions })`

Required inputs are the highlight request and matching timestamped transcript artifact. Audio, visual, and semantic-context evidence are optional. If an optional modality is supplied, all of its related request/result inputs must be supplied together.

## Pipeline order

1. Transcript heuristics produce initial candidate moments.
2. Optional audio analysis adds measured audio evidence.
3. Optional visual analysis adds supplied frame-metric evidence.
4. Evidence fusion combines only validated candidates.
5. Boundary refinement aligns intervals with transcript speech and optional verified silence.
6. Deduplication removes repeated detections while retaining separate moments.
7. Optional semantic context evaluates story completeness and proposes context-preserving extensions.
8. Ranking produces a reviewable shortlist.

Each completed stage reports its status and candidate count. Missing semantic context is explicitly reported as skipped.

## Local-only and safety boundaries

This is an orchestration layer, not a media engine. It does not extract audio/video, decode frames, download or execute models, access the network, render clips, or modify source media. Its input artifacts must come from the local extraction and model adapters implemented in other phases.

The returned highlight result is revalidated. The ranking and context-boundary suggestions remain separate outputs so suggestions do not silently alter clip timestamps. All candidates require human review; boundary changes require explicit user approval.

## Limitations

Transcript heuristics are not semantic understanding. Audio energy and visual change can be misleading. Semantic relations are model interpretations, not verified facts. This workflow does not promise viral performance and does not replace previewing the beginning and ending of every clip.

## File

`assets/js/highlight-analysis-workflow.js`
