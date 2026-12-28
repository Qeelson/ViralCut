// ViralCut explainable highlight-detection contract, Phase 6 Step 46.
// Defines local-only candidate analysis inputs and evidence-backed result validation.
// It does not run an AI model or claim that a candidate is viral.
export const HIGHLIGHT_DETECTION_CONTRACT_VERSION = 1;
export const HIGHLIGHT_CANDIDATE_STATUSES = Object.freeze(["candidate", "rejected", "needs_review"]);
export const HIGHLIGHT_SIGNAL_NAMES = Object.freeze([
  "hook", "emotional_intensity", "surprise", "story_completeness",
  "useful_information", "humor", "controversy", "audio_energy", "visual_change"
]);

const isRecord = value => value !== null && typeof value === "object" && !Array.isArray(value);
const isText = value => typeof value === "string" && value.trim().length > 0;
const finite = value => Number.isFinite(value);
const nonNegative = value => finite(value) && value >= 0;
const boundedScore = value => finite(value) && value >= 0 && value <= 1;
export function createHighlightDetectionRequest({
  jobId, requestId, sourceFingerprint, transcriptArtifactReference,
  audioAnalysisArtifactReference = null, videoIndexArtifactReference = null,
  visualAnalysisArtifactReference = null, durationMs,
  targetClipDurationMs = { min: 15000, max: 60000 },
  maxCandidates = 30, minCandidateGapMs = 5000,
  language = "auto", includeSignals = HIGHLIGHT_SIGNAL_NAMES
} = {}) {
  if (![jobId, requestId, sourceFingerprint, transcriptArtifactReference].every(isText)) {
    throw new TypeError("Job, request, source fingerprint, and transcript artifact references are required.");
  }
  for (const reference of [audioAnalysisArtifactReference, videoIndexArtifactReference, visualAnalysisArtifactReference]) {
    if (reference !== null && !isText(reference)) throw new TypeError("Optional analysis references must be opaque non-empty strings.");
  }
  if (!finite(durationMs) || durationMs <= 0) throw new RangeError("A positive source duration is required.");
  if (!isRecord(targetClipDurationMs) || !finite(targetClipDurationMs.min) ||
      !finite(targetClipDurationMs.max) || targetClipDurationMs.min <= 0 ||
      targetClipDurationMs.max < targetClipDurationMs.min || targetClipDurationMs.min > durationMs) {
    throw new RangeError("Target clip duration bounds are invalid.");
  }
  const boundedTargetDuration = Object.freeze({
    min: targetClipDurationMs.min,
    max: Math.min(targetClipDurationMs.max, durationMs)
  });
  if (!Number.isInteger(maxCandidates) || maxCandidates < 1 || maxCandidates > 200) throw new RangeError("maxCandidates must be between 1 and 200.");
  if (!finite(minCandidateGapMs) || minCandidateGapMs < 0 || minCandidateGapMs > durationMs) throw new RangeError("minCandidateGapMs is outside the source duration.");
  if (!(language === "auto" || isText(language))) throw new TypeError("language must be auto or a language tag.");
  if (!Array.isArray(includeSignals) || includeSignals.length === 0 ||
      includeSignals.some(signal => !HIGHLIGHT_SIGNAL_NAMES.includes(signal)) ||
      new Set(includeSignals).size !== includeSignals.length) {
    throw new RangeError("includeSignals must contain unique supported signal names.");
  }
  return Object.freeze({
    contractVersion: HIGHLIGHT_DETECTION_CONTRACT_VERSION,
    jobId, requestId, sourceFingerprint, transcriptArtifactReference,
    evidenceArtifacts: Object.freeze({
      audioAnalysis: audioAnalysisArtifactReference,
      videoIndex: videoIndexArtifactReference,
      visualAnalysis: visualAnalysisArtifactReference
    }),
    source: Object.freeze({ durationMs }),
    targetClipDurationMs: boundedTargetDuration,
    limits: Object.freeze({ maxCandidates, minCandidateGapMs }),
    language, includeSignals: Object.freeze([...includeSignals]),
    execution: Object.freeze({
      localOnly: true, networkRequired: false, realtimePlaybackRequired: false,
      sourceMustRemainUnmodified: true, evidenceRequired: true,
      humanReviewRequired: true, viralityGuaranteed: false
    })
  });
}

export function validateHighlightDetectionCapabilities(capabilities, request) {
  const reasons = [];
  if (!isRecord(capabilities) || !isRecord(request)) return Object.freeze({ supported: false, reasons: ["Capability report or request is invalid."] });
  if (capabilities.localProcessing !== true || capabilities.networkRequired === true) reasons.push("Highlight analysis must run locally without a network dependency.");
  if (capabilities.transcriptInput !== true) reasons.push("The analyzer must accept the verified transcript artifact.");
  if (request.evidenceArtifacts.audioAnalysis && capabilities.audioAnalysisInput !== true) reasons.push("The requested audio-analysis evidence is unsupported.");
  if (request.evidenceArtifacts.videoIndex && capabilities.videoIndexInput !== true) reasons.push("The requested video-index evidence is unsupported.");
  if (request.evidenceArtifacts.visualAnalysis && capabilities.visualAnalysisInput !== true) reasons.push("The requested visual-analysis evidence is unsupported.");
  if (capabilities.realtimePlaybackRequired === true) reasons.push("Highlight analysis cannot require real-time playback.");
  if (!Array.isArray(capabilities.signals) || request.includeSignals.some(signal => !capabilities.signals.includes(signal))) reasons.push("One or more requested highlight signals are unsupported.");
  return Object.freeze({ supported: reasons.length === 0, reasons: Object.freeze([...new Set(reasons)]) });
}

export function validateHighlightDetectionResult(result, request) {
  const reasons = [], warnings = [];
  if (!isRecord(result) || !isRecord(request)) return Object.freeze({ valid: false, reasons: ["Result or request is invalid."], warnings });
  if (result.contractVersion !== HIGHLIGHT_DETECTION_CONTRACT_VERSION ||
      result.jobId !== request.jobId || result.requestId !== request.requestId) reasons.push("Result identity or contract version does not match the request.");
  if (result.sourceFingerprint !== request.sourceFingerprint ||
      result.transcriptArtifactReference !== request.transcriptArtifactReference) reasons.push("Result was generated from different source or transcript artifacts.");
  if (result.networkUsed === true || result.realtimePlaybackUsed === true || result.sourceModified === true) reasons.push("Highlight analysis must remain local, non-realtime, and read-only.");
  if (!Array.isArray(result.candidates) || result.candidates.length > request.limits.maxCandidates) {
    reasons.push("Candidate list is missing or exceeds the configured limit.");
  } else {
    let previousStart = -Infinity, previousEnd = -Infinity;
    const ids = new Set();
    for (const candidate of result.candidates) {
      if (!isRecord(candidate) || !isText(candidate.id) || ids.has(candidate.id) ||
          !finite(candidate.startMs) || !finite(candidate.endMs) ||
          candidate.startMs < 0 || candidate.endMs <= candidate.startMs ||
          candidate.endMs > request.source.durationMs ||
          candidate.endMs - candidate.startMs < request.targetClipDurationMs.min ||
          candidate.endMs - candidate.startMs > request.targetClipDurationMs.max ||
          candidate.startMs < previousStart ||
          (previousEnd >= 0 && candidate.startMs - previousEnd < request.limits.minCandidateGapMs)) {
        reasons.push("Candidates need unique IDs and ordered, bounded source-time intervals within target duration.");
        break;
      }
      ids.add(candidate.id);
      previousStart = candidate.startMs;
      previousEnd = candidate.endMs;
      if (!HIGHLIGHT_CANDIDATE_STATUSES.includes(candidate.status)) reasons.push("Candidate status is invalid.");
      if (!boundedScore(candidate.score)) reasons.push("Candidate score must be normalized between zero and one.");
      if (!isText(candidate.title) || !isText(candidate.reason)) reasons.push("Every candidate needs a concise title and evidence-based explanation.");
      if (!Array.isArray(candidate.evidence) || candidate.evidence.length === 0) reasons.push("Every candidate must cite at least one evidence item.");
      else {
        for (const evidence of candidate.evidence) {
          if (!isRecord(evidence) || !isText(evidence.type) || !isText(evidence.reference) ||
              !finite(evidence.startMs) || !finite(evidence.endMs) ||
              evidence.startMs < candidate.startMs - 1000 || evidence.endMs > candidate.endMs + 1000 ||
              evidence.endMs <= evidence.startMs) {
            reasons.push("Evidence must reference a real artifact and overlap its candidate interval.");
            break;
          }
        }
      }
      if (candidate.signals != null) {
        if (!isRecord(candidate.signals)) reasons.push("Candidate signals must be an object.");
        else for (const [name, score] of Object.entries(candidate.signals)) {
          if (!request.includeSignals.includes(name) || !boundedScore(score)) reasons.push("Candidate signal is unsupported or outside zero to one.");
        }
      }
      if (candidate.status === "candidate" && candidate.humanReviewRequired !== true) reasons.push("Candidate clips must remain marked for human review.");
    }
  }
  if (!Array.isArray(result.warnings)) warnings.push("Analyzer did not provide a warnings list.");
  else warnings.push(...result.warnings.filter(isText));
  if (result.viralityGuaranteed === true || result.uploadedSource === true) reasons.push("The result cannot claim guaranteed virality or source upload.");
  return Object.freeze({ valid: reasons.length === 0, reasons: Object.freeze([...new Set(reasons)]), warnings: Object.freeze([...new Set(warnings)]) });
}
