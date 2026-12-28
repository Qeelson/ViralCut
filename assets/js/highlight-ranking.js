// ViralCut explainable highlight scoring and ranking, Phase 6 Step 49.
// Combines available evidence without treating missing modalities as zero or claiming virality.
const isRecord = value => value !== null && typeof value === "object" && !Array.isArray(value);
const isText = value => typeof value === "string" && value.trim().length > 0;
const finite = value => Number.isFinite(value);
const clamp = value => Math.max(0, Math.min(1, value));

export const HIGHLIGHT_RANKING_VERSION = 1;
export const DEFAULT_HIGHLIGHT_WEIGHTS = Object.freeze({
  hook: 0.18,
  emotional_intensity: 0.10,
  surprise: 0.12,
  story_completeness: 0.16,
  useful_information: 0.14,
  humor: 0.08,
  controversy: 0.06,
  context_completeness: 0.16
});

function validateWeights(weights) {
  if (!isRecord(weights) || Object.keys(weights).length === 0) {
    throw new TypeError("A non-empty ranking weight map is required.");
  }
  const entries = Object.entries(weights);
  if (entries.some(([key, value]) => !isText(key) || !finite(value) || value < 0)) {
    throw new RangeError("Ranking weights must be non-negative finite numbers.");
  }
  const total = entries.reduce((sum, [, value]) => sum + value, 0);
  if (total <= 0) throw new RangeError("At least one ranking weight must be positive.");
  return Object.freeze(Object.fromEntries(entries.map(([key, value]) => [key, value / total])));
}

function contextScoreForCandidate(candidate, contextResult) {
  if (!contextResult) return null;
  if (!isRecord(contextResult) || !Array.isArray(contextResult.windows)) {
    throw new TypeError("Context evidence must be a validated semantic context result.");
  }
  const segmentIndexes = new Set(
    (candidate.evidence || [])
      .filter(item => item.type === "transcript_segment" && Number.isInteger(item.segmentIndex))
      .map(item => item.segmentIndex)
  );
  if (!segmentIndexes.size) return null;
  const roles = new Set();
  const relations = [];
  for (const window of contextResult.windows) {
    if (!isRecord(window) || !Array.isArray(window.discourseMoves) || !Array.isArray(window.relations)) continue;
    for (const move of window.discourseMoves) {
      if (segmentIndexes.has(move.segmentIndex) && finite(move.confidence) && move.confidence >= 0.35) roles.add(move.role);
    }
    for (const relation of window.relations) {
      if (segmentIndexes.has(relation.fromSegmentIndex) &&
          segmentIndexes.has(relation.toSegmentIndex) &&
          finite(relation.confidence) && relation.confidence >= 0.35) relations.push(relation);
    }
  }
  if (!roles.size && !relations.length) return null;
  const structuralRoles = ["question", "claim", "explanation", "example", "contrast", "story_setup", "story_development", "story_payoff", "conclusion"];
  const roleCoverage = structuralRoles.filter(role => roles.has(role)).length / 4;
  const relationCoverage = Math.min(1, new Set(relations.map(item => item.type)).size / 3);
  return Object.freeze({
    score: clamp(roleCoverage * 0.55 + relationCoverage * 0.45),
    roles: Object.freeze([...roles]),
    relationTypes: Object.freeze([...new Set(relations.map(item => item.type))])
  });
}

function scoreCandidate(candidate, contextResult, weights) {
  const signals = isRecord(candidate.signals) ? candidate.signals : {};
  const available = {};
  for (const [name, weight] of Object.entries(weights)) {
    if (name === "context_completeness") continue;
    if (finite(signals[name]) && signals[name] >= 0 && signals[name] <= 1) available[name] = signals[name];
  }
  const context = contextScoreForCandidate(candidate, contextResult);
  if (context && weights.context_completeness > 0) available.context_completeness = context.score;
  let weighted = 0, totalWeight = 0;
  for (const [name, value] of Object.entries(available)) {
    const weight = weights[name] || 0;
    if (weight > 0) {
      weighted += value * weight;
      totalWeight += weight;
    }
  }
  const score = totalWeight ? clamp(weighted / totalWeight) : null;
  return Object.freeze({
    score,
    availableSignals: Object.freeze(Object.keys(available)),
    contextEvidence: context,
    coverage: totalWeight
  });
}

/**
 * Rank existing evidence-backed candidates. This does not create timestamps or clips.
 * Candidate inputs must already have passed highlight-result validation.
 */
export function rankHighlightCandidates({
  candidates, contextResult = null, weights = DEFAULT_HIGHLIGHT_WEIGHTS,
  minScore = 0, maxCandidates = 30, minGapMs = 5000
} = {}) {
  if (!Array.isArray(candidates)) throw new TypeError("A candidate array is required.");
  if (!finite(minScore) || minScore < 0 || minScore > 1) throw new RangeError("minScore must be between zero and one.");
  if (!Number.isInteger(maxCandidates) || maxCandidates < 1 || maxCandidates > 200) throw new RangeError("maxCandidates must be between 1 and 200.");
  if (!finite(minGapMs) || minGapMs < 0) throw new RangeError("minGapMs must be non-negative.");
  const normalizedWeights = validateWeights(weights);
  const ids = new Set();
  const scored = candidates.map(candidate => {
    if (!isRecord(candidate) || !isText(candidate.id) || ids.has(candidate.id) ||
        !finite(candidate.startMs) || !finite(candidate.endMs) ||
        candidate.startMs < 0 || candidate.endMs <= candidate.startMs ||
        !Array.isArray(candidate.evidence) || candidate.evidence.length === 0) {
      throw new TypeError("Every input candidate needs a unique ID, valid source interval, and evidence.");
    }
    ids.add(candidate.id);
    const ranking = scoreCandidate(candidate, contextResult, normalizedWeights);
    return { candidate, ranking };
  }).filter(item => item.ranking.score !== null && item.ranking.score >= minScore);

  scored.sort((a, b) =>
    b.ranking.score - a.ranking.score ||
    b.ranking.coverage - a.ranking.coverage ||
    a.candidate.startMs - b.candidate.startMs
  );

  const selected = [];
  for (const item of scored) {
    const separated = selected.every(existing =>
      item.candidate.endMs + minGapMs <= existing.candidate.startMs ||
      existing.candidate.endMs + minGapMs <= item.candidate.startMs
    );
    if (separated) selected.push(item);
    if (selected.length >= maxCandidates) break;
  }
  selected.sort((a, b) => a.candidate.startMs - b.candidate.startMs);
  return Object.freeze({
    rankingVersion: HIGHLIGHT_RANKING_VERSION,
    method: "evidence-weighted-available-signal-ranking",
    candidates: Object.freeze(selected.map(({ candidate, ranking }, index) => Object.freeze({
      ...candidate,
      score: ranking.score,
      ranking: Object.freeze({
        rank: index + 1,
        availableSignals: ranking.availableSignals,
        evidenceCoverage: ranking.coverage,
        contextRoles: ranking.contextEvidence?.roles || [],
        contextRelations: ranking.contextEvidence?.relationTypes || []
      }),
      status: "needs_review",
      humanReviewRequired: true
    }))),
    warnings: Object.freeze([
      "Scores are relative heuristic/model-assisted ranking values, not calibrated probabilities.",
      "Unavailable evidence modalities are excluded and remaining weights are renormalized.",
      "Semantic context contributes only when it overlaps transcript segments inside the candidate.",
      "Ranking does not establish factual accuracy, audience response, or future virality."
    ])
  });
}
