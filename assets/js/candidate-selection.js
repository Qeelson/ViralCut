// ViralCut candidate overlap suppression and shortlist selection, Phase 6 Step 48.
// Selects distinct evidence-backed windows without manufacturing candidates.
export const CANDIDATE_SELECTION_VERSION = 1;
const record = value => value !== null && typeof value === "object" && !Array.isArray(value);
const finite = Number.isFinite;

function overlapRatio(a, b) {
  const intersection = Math.max(0, Math.min(a.endMs, b.endMs) - Math.max(a.startMs, b.startMs));
  const shorter = Math.min(a.endMs - a.startMs, b.endMs - b.startMs);
  return shorter > 0 ? intersection / shorter : 0;
}

export function selectDistinctHighlightCandidates(candidates, {
  requestedClipCount = 5, minimumScore = 0.35,
  maximumOverlapRatio = 0.25, minimumGapMs = 0
} = {}) {
  if (!Array.isArray(candidates)) throw new TypeError("Candidate array is required.");
  if (!Number.isSafeInteger(requestedClipCount) || requestedClipCount < 1 || requestedClipCount > 100) {
    throw new RangeError("Requested clip count must be between 1 and 100.");
  }
  if (!finite(minimumScore) || minimumScore < 0 || minimumScore > 1 ||
      !finite(maximumOverlapRatio) || maximumOverlapRatio < 0 || maximumOverlapRatio > 1 ||
      !Number.isSafeInteger(minimumGapMs) || minimumGapMs < 0) {
    throw new RangeError("Selection thresholds are invalid.");
  }

  const ids = new Set();
  for (const item of candidates) {
    if (!record(item) || typeof item.id !== "string" || !item.id.trim() || ids.has(item.id)) {
      throw new TypeError("Candidates must have unique non-empty IDs.");
    }
    ids.add(item.id);
    if (!finite(item.startMs) || !finite(item.endMs) || item.startMs < 0 ||
        item.endMs <= item.startMs || !finite(item.score) || item.score < 0 || item.score > 1) {
      throw new RangeError("Candidate timestamps or score are invalid.");
    }
  }

  const ranked = candidates.filter(item => item.score >= minimumScore)
    .slice().sort((a, b) => b.score - a.score || a.startMs - b.startMs || a.id.localeCompare(b.id));
  const selected = [];
  const rejected = [];
  for (const candidate of ranked) {
    const conflict = selected.find(existing => {
      const gap = Math.max(0, Math.max(existing.startMs, candidate.startMs) -
        Math.min(existing.endMs, candidate.endMs));
      return overlapRatio(existing, candidate) > maximumOverlapRatio ||
        (minimumGapMs > 0 && gap < minimumGapMs);
    });
    if (conflict) {
      rejected.push(Object.freeze({ candidateId: candidate.id, reason: "overlaps-or-is-too-close", conflictingCandidateId: conflict.id }));
      continue;
    }
    if (selected.length < requestedClipCount) selected.push(candidate);
    else rejected.push(Object.freeze({ candidateId: candidate.id, reason: "requested-count-reached", conflictingCandidateId: null }));
  }

  return Object.freeze({
    version: CANDIDATE_SELECTION_VERSION,
    selected: Object.freeze(selected.map((item, index) => Object.freeze({ ...item, selectionRank: index + 1 }))),
    rejected: Object.freeze(rejected),
    requestedClipCount,
    selectedCount: selected.length,
    shortfall: Math.max(0, requestedClipCount - selected.length),
    explanation: selected.length < requestedClipCount
      ? "Not enough distinct candidates met the score and separation rules; no weak clips were added."
      : null
  });
}
