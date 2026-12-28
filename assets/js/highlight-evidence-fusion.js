// ViralCut multimodal highlight evidence fusion, Phase 6 Step 52.
// Merges independently validated transcript, audio, and visual candidate evidence.
import { validateHighlightDetectionResult } from "./highlight-detection-contract.js";

const isRecord = value => value !== null && typeof value === "object" && !Array.isArray(value);
const isText = value => typeof value === "string" && value.trim().length > 0;
const finite = value => Number.isFinite(value);
const clamp = value => Math.max(0, Math.min(1, value));

const DEFAULT_FUSION_WEIGHTS = Object.freeze({
  hook: 0.12,
  emotional_intensity: 0.08,
  surprise: 0.10,
  story_completeness: 0.12,
  useful_information: 0.10,
  humor: 0.06,
  controversy: 0.04,
  audio_energy: 0.16,
  visual_change: 0.10,
  evidence_consistency: 0.12
});

function normalizeWeights(weights) {
  if (!isRecord(weights)) throw new TypeError("Fusion weights must be an object.");
  const entries = Object.entries(weights);
  if (!entries.length || entries.some(([key, value]) => !isText(key) || !finite(value) || value < 0)) {
    throw new RangeError("Fusion weights must contain non-negative finite values.");
  }
  const total = entries.reduce((sum, [, value]) => sum + value, 0);
  if (total <= 0) throw new RangeError("At least one fusion weight must be positive.");
  return Object.freeze(Object.fromEntries(entries.map(([key, value]) => [key, value / total])));
}

function evidenceKey(item) {
  return [item.type, item.reference, item.startMs, item.endMs,
    item.segmentIndex ?? "", item.windowIndex ?? "",
    item.beforeFrameReference ?? "", item.afterFrameReference ?? ""].join("|");
}

function candidateKey(candidate) {
  return candidate.id + "|" + candidate.startMs + "|" + candidate.endMs;
}

function scoreSignals(signals, evidence, weights) {
  const available = {};
  for (const [name, value] of Object.entries(signals)) {
    if (finite(value) && value >= 0 && value <= 1 && weights[name] > 0) available[name] = value;
  }
  const sourceTypes = new Set(evidence.map(item => item.type));
  const consistency = clamp(
    (sourceTypes.has("transcript_segment") ? 0.4 : 0) +
    (sourceTypes.has("audio_analysis_window") ? 0.3 : 0) +
    (sourceTypes.has("visual_frame_comparison") ? 0.3 : 0)
  );
  available.evidence_consistency = consistency;
  let weighted = 0, total = 0;
  for (const [name, value] of Object.entries(available)) {
    const weight = weights[name] || 0;
    if (weight > 0) {
      weighted += value * weight;
      total += weight;
    }
  }
  return Object.freeze({
    score: total ? clamp(weighted / total) : null,
    availableSignals: Object.freeze(Object.keys(available)),
    signalCoverage: total,
    evidenceModalities: Object.freeze([...sourceTypes])
  });
}

/**
 * Fuses matching candidate intervals from validated analyzer outputs.
 * Audio/visual evidence may enrich a transcript candidate, but cannot create
 * a standalone candidate without transcript evidence in this version.
 */
export function fuseHighlightEvidence({
  request, transcriptResult, audioResult = null, visualResult = null,
  weights = DEFAULT_FUSION_WEIGHTS, maxCandidates = null,
  minCandidateGapMs = null
} = {}) {
  if (!isRecord(request) || !isRecord(transcriptResult)) {
    throw new TypeError("A highlight request and transcript result are required.");
  }
  const transcriptCheck = validateHighlightDetectionResult(transcriptResult, request);
  if (!transcriptCheck.valid) throw new Error("Transcript result rejected: " + transcriptCheck.reasons.join(" "));
  for (const [label, result] of [["audio", audioResult], ["visual", visualResult]]) {
    if (result == null) continue;
    const checked = validateHighlightDetectionResult(result, request);
    if (!checked.valid) throw new Error(label + " result rejected: " + checked.reasons.join(" "));
  }
  if (audioResult && !request.includeSignals.includes("audio_energy")) {
    throw new Error("Audio evidence was supplied but audio_energy was not requested.");
  }
  if (visualResult && !request.includeSignals.includes("visual_change")) {
    throw new Error("Visual evidence was supplied but visual_change was not requested.");
  }
  const limit = maxCandidates == null ? request.limits.maxCandidates : maxCandidates;
  const gap = minCandidateGapMs == null ? request.limits.minCandidateGapMs : minCandidateGapMs;
  if (!Number.isInteger(limit) || limit < 1 || limit > request.limits.maxCandidates ||
      !finite(gap) || gap < request.limits.minCandidateGapMs) {
    throw new RangeError("Fusion candidate limit or gap cannot weaken the request constraints.");
  }
  const normalizedWeights = normalizeWeights(weights);
  const audioByKey = new Map((audioResult?.candidates || []).map(item => [candidateKey(item), item]));
  const visualByKey = new Map((visualResult?.candidates || []).map(item => [candidateKey(item), item]));

  const merged = transcriptResult.candidates.map(base => {
    const key = candidateKey(base);
    const audio = audioByKey.get(key);
    const visual = visualByKey.get(key);
    const signalSources = [base, audio, visual].filter(Boolean);
    const signals = {};
    for (const source of signalSources) {
      for (const [name, value] of Object.entries(source.signals || {})) {
        if (finite(value) && value >= 0 && value <= 1) {
          // When multiple analyzers provide a signal, retain the strongest measured value.
          signals[name] = signals[name] == null ? value : Math.max(signals[name], value);
        }
      }
    }
    const evidenceMap = new Map();
    for (const source of signalSources) {
      for (const item of source.evidence || []) {
        if (isRecord(item) && isText(item.type) && isText(item.reference) &&
            finite(item.startMs) && finite(item.endMs) && item.endMs > item.startMs) {
          evidenceMap.set(evidenceKey(item), item);
        }
      }
    }
    const evidence = [...evidenceMap.values()].sort((a, b) => a.startMs - b.startMs);
    const scored = scoreSignals(signals, evidence, normalizedWeights);
    if (scored.score === null) return null;
    const modalities = scored.evidenceModalities;
    const additions = [
      audio ? "audio measurements included" : null,
      visual ? "sampled visual measurements included" : null
    ].filter(Boolean);
    return Object.freeze({
      ...base,
      score: scored.score,
      signals: Object.freeze(signals),
      evidence: Object.freeze(evidence),
      reason: [base.reason, ...additions].filter(Boolean).join("; "),
      fusion: Object.freeze({
        method: "validated-evidence-multimodal-fusion",
        availableSignals: scored.availableSignals,
        signalCoverage: scored.signalCoverage,
        evidenceModalities: modalities,
        audioEvidenceIncluded: Boolean(audio),
        visualEvidenceIncluded: Boolean(visual)
      }),
      status: "needs_review",
      humanReviewRequired: true
    });
  }).filter(Boolean);

  merged.sort((a, b) => b.score - a.score || a.startMs - b.startMs);
  const selected = [];
  for (const candidate of merged) {
    if (selected.every(existing =>
      candidate.endMs + gap <= existing.startMs ||
      existing.endMs + gap <= candidate.startMs
    )) selected.push(candidate);
    if (selected.length >= limit) break;
  }
  selected.sort((a, b) => a.startMs - b.startMs);
  const result = Object.freeze({
    contractVersion: request.contractVersion,
    jobId: request.jobId,
    requestId: request.requestId,
    sourceFingerprint: request.sourceFingerprint,
    transcriptArtifactReference: request.transcriptArtifactReference,
    networkUsed: false,
    realtimePlaybackUsed: false,
    sourceModified: false,
    viralityGuaranteed: false,
    candidates: Object.freeze(selected),
    warnings: Object.freeze([
      "Fusion combines only validated candidate evidence; it does not create new moments without transcript support.",
      "Signals from different analyzers are heuristic and are not calibrated probabilities.",
      "Audio energy and visual change may reflect noise, music, camera movement, or editing rather than editorial value.",
      "Missing modalities are excluded rather than treated as negative evidence.",
      "Every fused candidate still requires human review.",
      ...transcriptCheck.warnings,
      ...(audioResult ? audioResult.warnings || [] : []),
      ...(visualResult ? visualResult.warnings || [] : [])
    ].filter(isText))
  });
  const finalCheck = validateHighlightDetectionResult(result, request);
  if (!finalCheck.valid) throw new Error("Fused highlight result rejected: " + finalCheck.reasons.join(" "));
  return result;
}
