// ViralCut duplicate and overlapping highlight suppression, Phase 6 Step 54.
// Removes repeated detections of the same moment while retaining adjacent, complementary moments.
import { validateHighlightDetectionResult } from "./highlight-detection-contract.js";

const isRecord = value => value !== null && typeof value === "object" && !Array.isArray(value);
const isText = value => typeof value === "string" && value.trim().length > 0;
const finite = value => Number.isFinite(value);
const clamp = value => Math.max(0, Math.min(1, value));

export const HIGHLIGHT_DEDUPLICATION_VERSION = 1;

function intervalMetrics(a, b) {
  const intersection = Math.max(0, Math.min(a.endMs, b.endMs) - Math.max(a.startMs, b.startMs));
  const union = Math.max(a.endMs, b.endMs) - Math.min(a.startMs, b.startMs);
  const shorter = Math.min(a.endMs - a.startMs, b.endMs - b.startMs);
  return Object.freeze({
    intersectionMs: intersection,
    temporalIoU: union > 0 ? intersection / union : 0,
    shorterContainment: shorter > 0 ? intersection / shorter : 0,
    overlapRatioA: (a.endMs - a.startMs) > 0 ? intersection / (a.endMs - a.startMs) : 0,
    overlapRatioB: (b.endMs - b.startMs) > 0 ? intersection / (b.endMs - b.startMs) : 0
  });
}

function tokens(candidate) {
  const text = [candidate.transcriptText, candidate.text, candidate.title]
    .filter(isText).join(" ").toLocaleLowerCase();
  return new Set(text.normalize("NFKC").match(/[\p{L}\p{N}]+/gu) || []);
}

function textSimilarity(a, b) {
  const left = tokens(a), right = tokens(b);
  if (!left.size || !right.size) return 0;
  let intersection = 0;
  for (const token of left) if (right.has(token)) intersection++;
  return intersection / (left.size + right.size - intersection);
}

function transcriptSegments(candidate) {
  return new Set((candidate.evidence || [])
    .filter(item => item.type === "transcript_segment" &&
      item.reference && Number.isInteger(item.segmentIndex))
    .map(item => item.reference + ":" + item.segmentIndex));
}

function sharedSegmentRatio(a, b) {
  const left = transcriptSegments(a), right = transcriptSegments(b);
  if (!left.size || !right.size) return 0;
  let shared = 0;
  for (const key of left) if (right.has(key)) shared++;
  return shared / Math.min(left.size, right.size);
}

function isSameMoment(a, b, options) {
  const metrics = intervalMetrics(a, b);
  if (metrics.temporalIoU >= options.duplicateIoU) return { duplicate: true, reason: "high_temporal_iou", metrics };
  const sharedSegments = sharedSegmentRatio(a, b);
  const similarity = textSimilarity(a, b);
  const contained = metrics.shorterContainment >= options.containmentThreshold;
  const supportedByTranscript = sharedSegments >= options.sharedSegmentThreshold ||
    similarity >= options.textSimilarityThreshold;
  return {
    duplicate: contained && supportedByTranscript,
    reason: contained && supportedByTranscript
      ? (sharedSegments >= options.sharedSegmentThreshold ? "shared_transcript_segments" : "similar_transcript_text")
      : null,
    metrics,
    sharedSegmentRatio: sharedSegments,
    textSimilarity: similarity
  };
}

function evidenceKey(item) {
  return [item.type, item.reference, item.startMs, item.endMs,
    item.segmentIndex ?? "", item.windowIndex ?? "",
    item.beforeFrameReference ?? "", item.afterFrameReference ?? ""].join("|");
}

function mergeDuplicateEvidence(winner, duplicate) {
  const evidence = new Map();
  for (const item of [...(winner.evidence || []), ...(duplicate.evidence || [])]) {
    if (!isRecord(item) || !isText(item.type) || !isText(item.reference) ||
        !finite(item.startMs) || !finite(item.endMs) ||
        item.endMs <= item.startMs ||
        item.endMs <= winner.startMs || item.startMs >= winner.endMs) continue;
    const clipped = {
      ...item,
      startMs: Math.max(winner.startMs, item.startMs),
      endMs: Math.min(winner.endMs, item.endMs)
    };
    if (clipped.endMs > clipped.startMs) evidence.set(evidenceKey(clipped), clipped);
  }
  return [...evidence.values()].sort((a, b) => a.startMs - b.startMs);
}

function combineSignals(winner, duplicate) {
  const signals = { ...(winner.signals || {}) };
  for (const [name, value] of Object.entries(duplicate.signals || {})) {
    if (finite(value) && value >= 0 && value <= 1) {
      signals[name] = finite(signals[name]) ? Math.max(signals[name], value) : value;
    }
  }
  return Object.freeze(signals);
}

/**
 * Suppresses repeated detections of the same editorial moment.
 * It keeps the strongest candidate's interval instead of widening clips,
 * so duration limits and carefully refined boundaries remain intact.
 */
export function deduplicateHighlightCandidates({
  request, highlightResult,
  duplicateIoU = 0.72,
  containmentThreshold = 0.9,
  sharedSegmentThreshold = 0.5,
  textSimilarityThreshold = 0.72,
  maxCandidates = null,
  minCandidateGapMs = null
} = {}) {
  if (!isRecord(request) || !isRecord(highlightResult)) {
    throw new TypeError("A highlight request and candidate result are required.");
  }
  const initial = validateHighlightDetectionResult(highlightResult, request);
  if (!initial.valid) throw new Error("Candidate result rejected: " + initial.reasons.join(" "));
  for (const [name, value] of Object.entries({
    duplicateIoU, containmentThreshold, sharedSegmentThreshold, textSimilarityThreshold
  })) {
    if (!finite(value) || value < 0 || value > 1) throw new RangeError(name + " must be between zero and one.");
  }
  const limit = maxCandidates == null ? request.limits.maxCandidates : maxCandidates;
  const gap = minCandidateGapMs == null ? request.limits.minCandidateGapMs : minCandidateGapMs;
  if (!Number.isInteger(limit) || limit < 1 || limit > request.limits.maxCandidates ||
      !finite(gap) || gap < request.limits.minCandidateGapMs) {
    throw new RangeError("Deduplication cannot weaken the request candidate limit or minimum gap.");
  }
  const options = { duplicateIoU, containmentThreshold, sharedSegmentThreshold, textSimilarityThreshold };
  const ranked = [...highlightResult.candidates].sort((a, b) =>
    b.score - a.score || (b.endMs - b.startMs) - (a.endMs - a.startMs) || a.startMs - b.startMs
  );
  const kept = [];
  const suppressed = [];

  for (const candidate of ranked) {
    const match = kept.map(existing => ({
      existing,
      comparison: isSameMoment(existing, candidate, options)
    })).find(item => item.comparison.duplicate);

    if (!match) {
      kept.push(candidate);
      continue;
    }
    const winner = match.existing;
    const combinedEvidence = mergeDuplicateEvidence(winner, candidate);
    // Do not allow duplicate-only evidence outside the winner's retained interval.
    if (!combinedEvidence.length) {
      suppressed.push({ id: candidate.id, duplicateOf: winner.id, reason: match.comparison.reason });
      continue;
    }
    const merged = Object.freeze({
      ...winner,
      evidence: Object.freeze(combinedEvidence),
      signals: combineSignals(winner, candidate),
      duplicateDetection: Object.freeze({
        method: "temporal-and-transcript-overlap",
        duplicateCount: (winner.duplicateDetection?.duplicateCount || 0) + 1,
        mergedCandidateIds: Object.freeze([
          ...(winner.duplicateDetection?.mergedCandidateIds || []), candidate.id
        ]),
        reason: match.comparison.reason
      }),
      status: "needs_review",
      humanReviewRequired: true
    });
    kept[kept.indexOf(winner)] = merged;
    suppressed.push({ id: candidate.id, duplicateOf: winner.id, reason: match.comparison.reason });
  }

  // Apply the existing minimum-gap policy after duplicate groups are collapsed.
  const separated = [];
  for (const candidate of kept.sort((a, b) =>
    b.score - a.score || a.startMs - b.startMs
  )) {
    if (separated.every(existing =>
      candidate.endMs + gap <= existing.startMs ||
      existing.endMs + gap <= candidate.startMs
    )) separated.push(candidate);
    if (separated.length >= limit) break;
  }
  separated.sort((a, b) => a.startMs - b.startMs);
  const result = Object.freeze({
    ...highlightResult,
    candidates: Object.freeze(separated),
    deduplication: Object.freeze({
      version: HIGHLIGHT_DEDUPLICATION_VERSION,
      inputCount: highlightResult.candidates.length,
      outputCount: separated.length,
      duplicateCount: suppressed.length,
      suppressed: Object.freeze(suppressed.map(item => Object.freeze(item))),
      policy: "same-moment detections are collapsed; adjacent complementary moments are retained"
    }),
    warnings: Object.freeze([
      ...(highlightResult.warnings || []),
      "Near-duplicate candidates were compared using temporal overlap and, where available, shared transcript evidence or text similarity.",
      "The strongest candidate interval is retained; intervals are not widened during deduplication.",
      "Adjacent moments are not merged solely because they overlap or are close in time.",
      "Deduplication remains heuristic and every retained candidate requires human review."
    ])
  });
  const final = validateHighlightDetectionResult(result, request);
  if (!final.valid) throw new Error("Deduplicated result rejected: " + final.reasons.join(" "));
  return result;
}
