// ViralCut story-context evaluation for highlight candidates, Phase 6 Step 55.
// Evaluates whether a candidate contains enough of its surrounding exchange or story to stand alone.
import { validateHighlightDetectionResult } from "./highlight-detection-contract.js";

const isRecord = value => value !== null && typeof value === "object" && !Array.isArray(value);
const isText = value => typeof value === "string" && value.trim().length > 0;
const finite = value => Number.isFinite(value);
const clamp = value => Math.max(0, Math.min(1, value));

export const HIGHLIGHT_CONTEXT_EVALUATION_VERSION = 1;
const STRUCTURAL_ROLES = Object.freeze([
  "question", "claim", "explanation", "example", "contrast",
  "story_setup", "story_development", "story_payoff", "conclusion"
]);
const COMPLETION_RELATIONS = new Set(["answers", "supports", "explains", "illustrates", "resolves", "summarizes"]);

function candidateSegmentIndexes(candidate) {
  return new Set((candidate.evidence || [])
    .filter(item => item.type === "transcript_segment" && Number.isInteger(item.segmentIndex))
    .map(item => item.segmentIndex));
}

function gatherContext(contextResult, indexes) {
  const roles = new Map();
  const relations = [];
  for (const window of contextResult.windows) {
    if (!isRecord(window) || !Array.isArray(window.discourseMoves) || !Array.isArray(window.relations)) continue;
    for (const move of window.discourseMoves) {
      if (indexes.has(move.segmentIndex) && finite(move.confidence) && move.confidence >= 0.35) {
        const previous = roles.get(move.segmentIndex);
        if (!previous || move.confidence > previous.confidence) roles.set(move.segmentIndex, move);
      }
    }
    for (const relation of window.relations) {
      if (finite(relation.confidence) && relation.confidence >= 0.35) relations.push(relation);
    }
  }
  const unique = new Map();
  for (const relation of relations) {
    const key = [relation.fromSegmentIndex, relation.toSegmentIndex, relation.type].join(":");
    if (!unique.has(key) || relation.confidence > unique.get(key).confidence) unique.set(key, relation);
  }
  return { roles, relations: [...unique.values()] };
}

function evaluateCandidate(candidate, contextResult) {
  const indexes = candidateSegmentIndexes(candidate);
  if (!indexes.size) return Object.freeze({
    available: false,
    completeness: null,
    label: "context_unavailable",
    includedRoles: Object.freeze([]),
    missingContext: Object.freeze([]),
    relationEvidence: Object.freeze([])
  });
  const { roles, relations } = gatherContext(contextResult, indexes);
  const roleNames = new Set([...roles.values()].map(item => item.role));
  const insideRelations = relations.filter(item =>
    indexes.has(item.fromSegmentIndex) && indexes.has(item.toSegmentIndex) &&
    COMPLETION_RELATIONS.has(item.type)
  );
  const incomingOutside = relations.filter(item =>
    !indexes.has(item.fromSegmentIndex) && indexes.has(item.toSegmentIndex) &&
    COMPLETION_RELATIONS.has(item.type)
  );
  const outgoingOutside = relations.filter(item =>
    indexes.has(item.fromSegmentIndex) && !indexes.has(item.toSegmentIndex) &&
    COMPLETION_RELATIONS.has(item.type)
  );
  const missing = [];
  if (incomingOutside.length) missing.push("preceding_context");
  if (outgoingOutside.length) missing.push("following_context");

  const hasSetup = roleNames.has("question") || roleNames.has("claim") || roleNames.has("story_setup");
  const hasResolution = roleNames.has("explanation") || roleNames.has("conclusion") ||
    roleNames.has("story_payoff") || insideRelations.some(item => ["answers", "resolves", "explains"].includes(item.type));
  const roleCoverage = STRUCTURAL_ROLES.filter(role => roleNames.has(role)).length;
  const relationCoverage = Math.min(1, insideRelations.length / 2);
  let completeness = clamp(roleCoverage / 3 * 0.55 + relationCoverage * 0.25 +
    (hasSetup && hasResolution ? 0.2 : hasSetup || hasResolution ? 0.1 : 0));
  if (missing.length) completeness = Math.max(0, completeness - Math.min(0.35, missing.length * 0.18));

  let label = "context_partial";
  if (hasSetup && hasResolution && !missing.length) label = "self_contained";
  else if (missing.length === 1) label = missing[0] === "preceding_context" ? "may_need_setup" : "may_need_payoff";
  else if (missing.length > 1) label = "context_incomplete";

  return Object.freeze({
    available: true,
    completeness,
    label,
    includedRoles: Object.freeze([...roleNames]),
    missingContext: Object.freeze(missing),
    relationEvidence: Object.freeze(insideRelations.map(item => Object.freeze({
      fromSegmentIndex: item.fromSegmentIndex,
      toSegmentIndex: item.toSegmentIndex,
      type: item.type,
      confidence: item.confidence
    }))),
    externalRelationCount: incomingOutside.length + outgoingOutside.length
  });
}

/**
 * Adds a reviewable context assessment to each candidate without moving
 * timestamps or changing the candidate score. Context can guide later boundary
 * decisions, but this step never invents missing speech or assumes a model is factual.
 */
export function evaluateHighlightStoryContext({ request, highlightResult, contextResult } = {}) {
  if (!isRecord(request) || !isRecord(highlightResult) || !isRecord(contextResult) ||
      !Array.isArray(contextResult.windows)) {
    throw new TypeError("A highlight request, candidate result, and semantic context result are required.");
  }
  const initial = validateHighlightDetectionResult(highlightResult, request);
  if (!initial.valid) throw new Error("Candidate result rejected: " + initial.reasons.join(" "));
  if (contextResult.jobId !== request.jobId ||
      contextResult.requestId !== request.requestId ||
      contextResult.sourceFingerprint !== request.sourceFingerprint ||
      contextResult.transcriptArtifactReference !== request.transcriptArtifactReference ||
      contextResult.networkUsed !== false || !isRecord(contextResult.model) ||
      !isText(contextResult.model.id) || !isText(contextResult.model.version) ||
      !/^[a-f0-9]{64}$/i.test(contextResult.model.sha256 || "")) {
    throw new Error("Semantic context identity, model pin, or local-only status does not match the highlight request.");
  }
  const candidates = highlightResult.candidates.map(candidate => Object.freeze({
    ...candidate,
    storyContext: evaluateCandidate(candidate, contextResult)
  }));
  const result = Object.freeze({
    ...highlightResult,
    candidates: Object.freeze(candidates),
    contextEvaluation: Object.freeze({
      version: HIGHLIGHT_CONTEXT_EVALUATION_VERSION,
      model: Object.freeze({ ...contextResult.model }),
      method: "transcript-segment-role-and-relation-completeness",
      scoreChangesApplied: false,
      timestampsChanged: false
    }),
    warnings: Object.freeze([
      ...(highlightResult.warnings || []),
      "Story-context labels are local semantic-model interpretations, not proof of factual accuracy or speaker intent.",
      "A candidate marked as possibly needing setup or payoff may require a wider clip, but timestamps were not changed automatically."
    ].filter(isText))
  });
  const final = validateHighlightDetectionResult(result, request);
  if (!final.valid) throw new Error("Context-evaluated result rejected: " + final.reasons.join(" "));
  return result;
}
