// ViralCut evidence-based highlight quality gate, Phase 6 Step 49.
// Applies configurable eligibility checks; it does not infer interest or create evidence.
export const CANDIDATE_QUALITY_VERSION = 1;
const record = value => value !== null && typeof value === "object" && !Array.isArray(value);
const finite = Number.isFinite;
const text = value => typeof value === "string" && value.trim().length > 0;

export function assessHighlightCandidateQuality(candidates, {
  sourceDurationMs,
  minDurationMs = 15000,
  maxDurationMs = 60000,
  minimumScore = 0.35,
  minimumEvidenceReferences = 1,
  minimumEvidenceDimensions = 1,
  maximumBoundaryToleranceMs = 50
} = {}) {
  if (!Array.isArray(candidates)) throw new TypeError("Candidate array is required.");
  if (!finite(sourceDurationMs) || sourceDurationMs <= 0 ||
      !Number.isSafeInteger(minDurationMs) || minDurationMs < 1000 ||
      !Number.isSafeInteger(maxDurationMs) || maxDurationMs < minDurationMs ||
      !finite(minimumScore) || minimumScore < 0 || minimumScore > 1 ||
      !Number.isSafeInteger(minimumEvidenceReferences) || minimumEvidenceReferences < 1 ||
      !Number.isSafeInteger(minimumEvidenceDimensions) || minimumEvidenceDimensions < 1 ||
      !Number.isSafeInteger(maximumBoundaryToleranceMs) || maximumBoundaryToleranceMs < 0 ||
      maximumBoundaryToleranceMs > 1000) {
    throw new RangeError("Candidate quality rules are invalid.");
  }

  const seen = new Set();
  const assessed = candidates.map(candidate => {
    const reasons = [];
    if (!record(candidate) || !text(candidate.id)) {
      return Object.freeze({ candidateId: null, eligible: false, reasons: Object.freeze(["Candidate must have a non-empty ID."]) });
    }
    if (seen.has(candidate.id)) reasons.push("Candidate ID is duplicated.");
    seen.add(candidate.id);

    const start = candidate.startMs;
    const end = candidate.endMs;
    if (!finite(start) || !finite(end) || start < 0 || end <= start ||
        end > sourceDurationMs + maximumBoundaryToleranceMs) {
      reasons.push("Source-time boundaries are invalid or exceed the source duration.");
    } else {
      const duration = end - start;
      if (duration < minDurationMs || duration > maxDurationMs) {
        reasons.push("Candidate duration is outside the configured limits.");
      }
    }

    if (!finite(candidate.score) || candidate.score < minimumScore || candidate.score > 1) {
      reasons.push("Candidate score is missing, below threshold, or not normalized.");
    }

    const refs = candidate.evidence?.references;
    if (!Array.isArray(refs) || refs.filter(text).length < minimumEvidenceReferences ||
        refs.some(ref => !text(ref))) {
      reasons.push("Candidate lacks the required traceable evidence references.");
    }

    const dimensions = candidate.evidence?.dimensionsUsed;
    if (!Array.isArray(dimensions) || dimensions.filter(text).length < minimumEvidenceDimensions ||
        dimensions.some(dimension => !text(dimension))) {
      reasons.push("Candidate lacks the required number of evidence dimensions.");
    }

    return Object.freeze({
      candidateId: candidate.id,
      eligible: reasons.length === 0,
      reasons: Object.freeze(reasons)
    });
  });

  const eligibleIds = assessed.filter(item => item.eligible).map(item => item.candidateId);
  return Object.freeze({
    version: CANDIDATE_QUALITY_VERSION,
    assessed: Object.freeze(assessed),
    eligibleIds: Object.freeze(eligibleIds),
    eligibleCount: eligibleIds.length,
    rejectedCount: assessed.length - eligibleIds.length,
    rules: Object.freeze({
      minimumScore, minDurationMs, maxDurationMs,
      minimumEvidenceReferences, minimumEvidenceDimensions,
      maximumBoundaryToleranceMs
    }),
    note: "Eligibility is a configurable evidence-quality gate, not a guarantee that a clip is engaging."
  });
}
