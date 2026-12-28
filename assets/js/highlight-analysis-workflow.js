// ViralCut local highlight-analysis workflow, Phase 6 Step 57.
// Composes the evidence analyzers and review stages into one explicit pipeline.
import { analyzeTranscriptHighlights } from "./transcript-highlight-analyzer.js";
import { analyzeAudioHighlightEvidence } from "./audio-highlight-analyzer.js";
import { analyzeVisualHighlightEvidence } from "./visual-highlight-analyzer.js";
import { fuseHighlightEvidence } from "./highlight-evidence-fusion.js";
import { refineClipBoundaries } from "./clip-boundary-refinement.js";
import { deduplicateHighlightCandidates } from "./highlight-deduplication.js";
import { evaluateHighlightStoryContext } from "./highlight-context-evaluation.js";
import { suggestContextPreservingBoundaries } from "./highlight-context-boundaries.js";
import { rankHighlightCandidates } from "./highlight-ranking.js";
import { validateHighlightDetectionResult } from "./highlight-detection-contract.js";

const isRecord = value => value !== null && typeof value === "object" && !Array.isArray(value);
const isText = value => typeof value === "string" && value.trim().length > 0;

export const HIGHLIGHT_WORKFLOW_VERSION = 1;

/**
 * Run the complete local highlight-analysis sequence over already-extracted
 * local artifacts. Audio, visual, and semantic-context evidence are optional.
 *
 * This function never extracts media, downloads models, accesses the network,
 * renders clips, or changes the source. Callers supply outputs from validated
 * local adapters and must still require human preview and approval.
 */
export function runLocalHighlightAnalysis({
  request,
  transcriptArtifact,
  audioAnalysisRequest = null,
  audioAnalysisResult = null,
  frameExtractionRequest = null,
  frameExtractionResult = null,
  frameMetricsByRequestId = null,
  contextResult = null,
  boundaryOptions = {},
  deduplicationOptions = {},
  rankingOptions = {}
} = {}) {
  if (!isRecord(request) || !isRecord(transcriptArtifact)) {
    throw new TypeError("A validated highlight request and local transcript artifact are required.");
  }
  if ((audioAnalysisRequest == null) !== (audioAnalysisResult == null)) {
    throw new TypeError("Audio-analysis request and result must be supplied together.");
  }
  const hasVisual = frameExtractionRequest != null || frameExtractionResult != null || frameMetricsByRequestId != null;
  if (hasVisual && (!isRecord(frameExtractionRequest) || !isRecord(frameExtractionResult) || !isRecord(frameMetricsByRequestId))) {
    throw new TypeError("Visual evidence requires its extraction request, extraction result, and frame metrics map together.");
  }
  if (contextResult !== null && (!isRecord(contextResult) || !Array.isArray(contextResult.windows))) {
    throw new TypeError("Semantic context must be a completed local context-analysis result.");
  }

  const stages = [];
  const transcriptResult = analyzeTranscriptHighlights({ request, transcriptArtifact });
  const transcriptCheck = validateHighlightDetectionResult(transcriptResult, request);
  if (!transcriptCheck.valid) throw new Error("Transcript highlight stage failed validation: " + transcriptCheck.reasons.join(" "));
  stages.push(Object.freeze({ id: "transcript", status: "completed", candidateCount: transcriptResult.candidates.length }));

  const audioResult = audioAnalysisResult
    ? analyzeAudioHighlightEvidence({
        highlightRequest: request,
        audioAnalysisRequest,
        audioAnalysisResult,
        transcriptCandidates: transcriptResult.candidates
      })
    : null;
  if (audioResult) stages.push(Object.freeze({ id: "audio_evidence", status: "completed", candidateCount: audioResult.candidates.length }));

  const visualResult = hasVisual
    ? analyzeVisualHighlightEvidence({
        highlightRequest: request,
        frameExtractionRequest,
        frameExtractionResult,
        frameMetricsByRequestId,
        transcriptCandidates: transcriptResult.candidates
      })
    : null;
  if (visualResult) stages.push(Object.freeze({ id: "visual_evidence", status: "completed", candidateCount: visualResult.candidates.length }));

  let result = fuseHighlightEvidence({
    request,
    transcriptResult,
    audioResult,
    visualResult
  });
  stages.push(Object.freeze({ id: "evidence_fusion", status: "completed", candidateCount: result.candidates.length }));

  const { contextSuggestions: contextSuggestionOptions = {}, ...refinementOptions } = boundaryOptions;
  result = refineClipBoundaries({
    request,
    highlightResult: result,
    transcriptArtifact,
    ...(audioAnalysisRequest && audioAnalysisResult ? { audioAnalysisRequest, audioAnalysisResult } : {}),
    ...refinementOptions
  });
  stages.push(Object.freeze({ id: "boundary_refinement", status: "completed", candidateCount: result.candidates.length }));

  result = deduplicateHighlightCandidates({
    request,
    highlightResult: result,
    ...deduplicationOptions
  });
  stages.push(Object.freeze({ id: "deduplication", status: "completed", candidateCount: result.candidates.length }));

  let contextSuggestions = Object.freeze([]);
  if (contextResult) {
    result = evaluateHighlightStoryContext({ request, highlightResult: result, contextResult });
    const boundaryResult = suggestContextPreservingBoundaries({
      request,
      highlightResult: result,
      transcriptArtifact,
      contextResult,
      ...(isRecord(contextSuggestionOptions) ? contextSuggestionOptions : {})
    });
    contextSuggestions = boundaryResult.suggestions;
    stages.push(Object.freeze({
      id: "story_context",
      status: "completed",
      candidateCount: result.candidates.length,
      suggestionCount: contextSuggestions.length
    }));
  } else {
    stages.push(Object.freeze({ id: "story_context", status: "skipped", reason: "No installed local semantic-context result was supplied." }));
  }

  const finalValidation = validateHighlightDetectionResult(result, request);
  if (!finalValidation.valid) throw new Error("Final highlight result failed validation: " + finalValidation.reasons.join(" "));
  const ranking = rankHighlightCandidates({
    candidates: result.candidates,
    contextResult,
    ...rankingOptions
  });
  stages.push(Object.freeze({ id: "ranking", status: "completed", candidateCount: ranking.candidates.length }));

  return Object.freeze({
    workflowVersion: HIGHLIGHT_WORKFLOW_VERSION,
    jobId: request.jobId,
    sourceFingerprint: request.sourceFingerprint,
    highlightResult: result,
    ranking,
    contextBoundarySuggestions: contextSuggestions,
    stages: Object.freeze(stages),
    capabilitiesUsed: Object.freeze({
      transcript: true,
      audio: Boolean(audioResult),
      visual: Boolean(visualResult),
      semanticContext: Boolean(contextResult)
    }),
    execution: Object.freeze({
      localOnly: true,
      networkUsed: false,
      realtimePlaybackRequired: false,
      sourceModified: false,
      clipRenderingPerformed: false,
      humanReviewRequired: true,
      userApprovalRequiredForBoundaryChanges: true,
      viralityGuaranteed: false
    }),
    warnings: Object.freeze([
      "This workflow analyzes supplied local artifacts; it does not perform media extraction or install/run AI models by itself.",
      "Unavailable audio, visual, or semantic-context evidence is skipped, not treated as negative evidence.",
      "Semantic context and heuristic scores may be wrong; review the evidence and preview every selected clip.",
      "Boundary suggestions are not applied automatically. Clip rendering and export are separate later stages."
    ])
  });
}
