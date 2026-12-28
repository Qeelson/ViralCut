// ViralCut context-preserving boundary suggestions, Phase 6 Step 56.
// Proposes bounded clip extensions when semantic relations point to setup or payoff outside a candidate.
import { validateHighlightDetectionResult } from "./highlight-detection-contract.js";

const isRecord = value => value !== null && typeof value === "object" && !Array.isArray(value);
const isText = value => typeof value === "string" && value.trim().length > 0;
const finite = value => Number.isFinite(value);
const RELATIONS = new Set(["answers", "supports", "explains", "contrasts", "continues", "causes", "illustrates", "resolves", "summarizes"]);

export const CONTEXT_BOUNDARY_SUGGESTION_VERSION = 1;

function validateTranscript(artifact, request) {
  if (!isRecord(artifact) || artifact.artifactReference !== request.transcriptArtifactReference ||
      artifact.sourceFingerprint !== request.sourceFingerprint || !Array.isArray(artifact.segments)) {
    throw new Error("Transcript artifact does not match the requested source.");
  }
  let previousStart = -Infinity;
  return artifact.segments.map((segment, index) => {
    if (!isRecord(segment) || !isText(segment.text) || !finite(segment.startMs) ||
        !finite(segment.endMs) || segment.startMs < 0 || segment.endMs <= segment.startMs ||
        segment.endMs > request.source.durationMs || segment.startMs < previousStart) {
      throw new TypeError("Transcript segments must have valid ordered source timestamps.");
    }
    previousStart = segment.startMs;
    return Object.freeze({ index, startMs: segment.startMs, endMs: segment.endMs, text: segment.text.trim() });
  });
}

function collectRelations(contextResult) {
  const relations = new Map();
  for (const window of contextResult.windows) {
    if (!isRecord(window) || !Array.isArray(window.relations)) continue;
    for (const relation of window.relations) {
      if (!Number.isInteger(relation.fromSegmentIndex) ||
          !Number.isInteger(relation.toSegmentIndex) ||
          relation.fromSegmentIndex === relation.toSegmentIndex ||
          !RELATIONS.has(relation.type) || !finite(relation.confidence) ||
          relation.confidence < 0.5) continue;
      const key = [relation.fromSegmentIndex, relation.toSegmentIndex, relation.type].join(":");
      if (!relations.has(key) || relations.get(key).confidence < relation.confidence) {
        relations.set(key, relation);
      }
    }
  }
  return [...relations.values()];
}

function buildSuggestion(candidate, targetSegment, relation, direction, transcript, request, maxExtensionMs) {
  const proposedStart = direction === "before" ? Math.min(candidate.startMs, targetSegment.startMs) : candidate.startMs;
  const proposedEnd = direction === "after" ? Math.max(candidate.endMs, targetSegment.endMs) : candidate.endMs;
  const extensionMs = (candidate.startMs - proposedStart) + (proposedEnd - candidate.endMs);
  const durationMs = proposedEnd - proposedStart;
  if (extensionMs <= 0 || extensionMs > maxExtensionMs ||
      durationMs < request.targetClipDurationMs.min ||
      durationMs > request.targetClipDurationMs.max ||
      proposedStart < 0 || proposedEnd > request.source.durationMs) return null;

  const addedSegments = transcript.filter(segment =>
    segment.endMs > proposedStart && segment.startMs < proposedEnd &&
    (segment.endMs <= candidate.startMs || segment.startMs >= candidate.endMs)
  );
  if (!addedSegments.some(segment => segment.index === targetSegment.index)) return null;
  const addedEvidence = addedSegments.map(segment => ({
    type: "transcript_segment",
    reference: request.transcriptArtifactReference,
    segmentIndex: segment.index,
    startMs: Math.max(proposedStart, segment.startMs),
    endMs: Math.min(proposedEnd, segment.endMs)
  })).filter(item => item.endMs > item.startMs);
  return Object.freeze({
    candidateId: candidate.id,
    direction,
    startMs: proposedStart,
    endMs: proposedEnd,
    durationMs,
    extensionMs,
    relatedSegmentIndex: targetSegment.index,
    relation: Object.freeze({
      fromSegmentIndex: relation.fromSegmentIndex,
      toSegmentIndex: relation.toSegmentIndex,
      type: relation.type,
      confidence: relation.confidence
    }),
    addedEvidence: Object.freeze(addedEvidence),
    requiresUserApproval: true,
    reason: direction === "before"
      ? "A related preceding setup or context segment may make this clip easier to understand."
      : "A related answer, explanation, or payoff may complete this clip."
  });
}

/**
 * Produces optional context-aware boundary proposals. Existing candidates are
 * not changed; the editor must explicitly accept a suggestion before applying it.
 */
export function suggestContextPreservingBoundaries({
  request, highlightResult, transcriptArtifact, contextResult,
  maxExtensionMs = 12000, minRelationConfidence = 0.5
} = {}) {
  if (!isRecord(request) || !isRecord(highlightResult) || !isRecord(contextResult) ||
      !Array.isArray(contextResult.windows)) {
    throw new TypeError("A highlight request, candidate result, and semantic context result are required.");
  }
  const checked = validateHighlightDetectionResult(highlightResult, request);
  if (!checked.valid) throw new Error("Candidate result rejected: " + checked.reasons.join(" "));
  if (!Number.isInteger(maxExtensionMs) || maxExtensionMs < 1 || maxExtensionMs > 60000 ||
      !finite(minRelationConfidence) || minRelationConfidence < 0 || minRelationConfidence > 1) {
    throw new RangeError("Boundary extension and relation confidence limits are invalid.");
  }
  if (contextResult.jobId !== request.jobId ||
      contextResult.sourceFingerprint !== request.sourceFingerprint ||
      contextResult.transcriptArtifactReference !== request.transcriptArtifactReference ||
      contextResult.networkUsed !== false || !isRecord(contextResult.model) ||
      !isText(contextResult.model.id) || !isText(contextResult.model.version) ||
      !/^[a-f0-9]{64}$/i.test(contextResult.model.sha256 || "")) {
    throw new Error("Semantic context identity, model pin, or local-only status does not match the highlight request.");
  }
  const transcript = validateTranscript(transcriptArtifact, request);
  const relations = collectRelations(contextResult).filter(item => item.confidence >= minRelationConfidence);
  const proposals = [];
  for (const candidate of highlightResult.candidates) {
    const inside = new Set((candidate.evidence || [])
      .filter(item => item.type === "transcript_segment" && Number.isInteger(item.segmentIndex))
      .map(item => item.segmentIndex));
    if (!inside.size) continue;
    for (const relation of relations) {
      let outsideIndex = null;
      let direction = null;
      if (inside.has(relation.toSegmentIndex) && !inside.has(relation.fromSegmentIndex)) {
        outsideIndex = relation.fromSegmentIndex;
        direction = "before";
      } else if (inside.has(relation.fromSegmentIndex) && !inside.has(relation.toSegmentIndex)) {
        outsideIndex = relation.toSegmentIndex;
        direction = "after";
      }
      if (outsideIndex === null) continue;
      const target = transcript[outsideIndex];
      if (!target) continue;
      const proposal = buildSuggestion(candidate, target, relation, direction, transcript, request, maxExtensionMs);
      if (proposal) proposals.push(proposal);
    }
  }
  const unique = new Map();
  for (const proposal of proposals) {
    const key = [proposal.candidateId, proposal.startMs, proposal.endMs].join(":");
    if (!unique.has(key) || unique.get(key).relation.confidence < proposal.relation.confidence) unique.set(key, proposal);
  }
  return Object.freeze({
    version: CONTEXT_BOUNDARY_SUGGESTION_VERSION,
    jobId: request.jobId,
    sourceFingerprint: request.sourceFingerprint,
    transcriptArtifactReference: request.transcriptArtifactReference,
    model: Object.freeze({ ...contextResult.model }),
    suggestions: Object.freeze([...unique.values()].sort((a, b) =>
      a.candidateId.localeCompare(b.candidateId) || a.extensionMs - b.extensionMs
    )),
    appliedAutomatically: false,
    warnings: Object.freeze([
      "Boundary proposals are based on local semantic-model relations and timestamped transcript segments.",
      "Only extensions within the configured duration and source bounds are proposed.",
      "No candidate timestamp changes until the user accepts a proposal in the editor.",
      "Semantic relations can be wrong; preview the complete clip before export."
    ])
  });
}
