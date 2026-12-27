// ViralCut local highlight candidate-window construction, Phase 6 Step 47.
// Converts timestamped evidence anchors into bounded source-time candidate windows.
// This is deterministic windowing, not AI inference or raw-media analysis.
export const CANDIDATE_WINDOW_VERSION = 1;
const record = value => value !== null && typeof value === "object" && !Array.isArray(value);
const text = value => typeof value === "string" && value.trim().length > 0;
const finite = Number.isFinite;

function validateAnchor(anchor, sourceDurationMs) {
  return record(anchor) && text(anchor.reference) &&
    finite(anchor.startMs) && finite(anchor.endMs) &&
    anchor.startMs >= 0 && anchor.endMs > anchor.startMs &&
    anchor.endMs <= sourceDurationMs &&
    finite(anchor.score) && anchor.score >= 0 && anchor.score <= 1;
}

export function createCandidateWindowPlan({
  jobId, sourceDurationMs, anchors, minDurationMs = 15000,
  maxDurationMs = 60000, contextPaddingMs = 1500,
  mergeGapMs = 2500, maxCandidates = 500
} = {}) {
  if (!text(jobId)) throw new TypeError("A job ID is required.");
  if (!finite(sourceDurationMs) || sourceDurationMs <= 0) throw new RangeError("Source duration must be positive.");
  if (!Array.isArray(anchors) || anchors.some(anchor => !validateAnchor(anchor, sourceDurationMs))) {
    throw new TypeError("Every anchor must have valid source timestamps, a reference, and a normalized score.");
  }
  if (!Number.isSafeInteger(minDurationMs) || !Number.isSafeInteger(maxDurationMs) ||
      minDurationMs < 1000 || maxDurationMs < minDurationMs || maxDurationMs > 600000) {
    throw new RangeError("Candidate duration bounds are invalid.");
  }
  for (const [name, value, limit] of [
    ["contextPaddingMs", contextPaddingMs, 30000],
    ["mergeGapMs", mergeGapMs, 60000]
  ]) {
    if (!Number.isSafeInteger(value) || value < 0 || value > limit) throw new RangeError(name + " is invalid.");
  }
  if (!Number.isSafeInteger(maxCandidates) || maxCandidates < 1 || maxCandidates > 10000) {
    throw new RangeError("Candidate cap is invalid.");
  }
  return Object.freeze({
    version: CANDIDATE_WINDOW_VERSION, jobId, sourceDurationMs,
    anchors: Object.freeze(anchors.map(anchor => Object.freeze({ ...anchor }))),
    duration: Object.freeze({ minMs: minDurationMs, maxMs: maxDurationMs }),
    contextPaddingMs, mergeGapMs, maxCandidates,
    execution: Object.freeze({ localOnly: true, networkRequired: false, sourceUnmodified: true })
  });
}

export function buildCandidateWindows(plan) {
  if (!record(plan) || plan.version !== CANDIDATE_WINDOW_VERSION ||
      !Array.isArray(plan.anchors) || !record(plan.duration)) {
    throw new TypeError("A valid candidate-window plan is required.");
  }
  const sorted = plan.anchors.slice().sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs);
  const clusters = [];
  for (const anchor of sorted) {
    const current = clusters[clusters.length - 1];
    if (current && anchor.startMs - current.endMs <= plan.mergeGapMs &&
        Math.max(current.endMs, anchor.endMs) - current.startMs <= plan.duration.maxMs) {
      current.endMs = Math.max(current.endMs, anchor.endMs);
      current.anchors.push(anchor);
    } else {
      clusters.push({ startMs: anchor.startMs, endMs: anchor.endMs, anchors: [anchor] });
    }
  }

  const windows = clusters.map((cluster, index) => {
    const duration = cluster.endMs - cluster.startMs;
    const desired = Math.max(plan.duration.minMs, Math.min(plan.duration.maxMs, duration + 2 * plan.contextPaddingMs));
    const center = (cluster.startMs + cluster.endMs) / 2;
    let startMs = Math.max(0, Math.round(center - desired / 2));
    let endMs = Math.min(plan.sourceDurationMs, startMs + desired);
    startMs = Math.max(0, endMs - desired);
    if (endMs - startMs < plan.duration.minMs) {
      if (startMs === 0) endMs = Math.min(plan.sourceDurationMs, plan.duration.minMs);
      else startMs = Math.max(0, endMs - plan.duration.minMs);
    }
    const totalWeight = cluster.anchors.reduce((sum, item) => sum + Math.max(item.weight ?? 1, 0), 0);
    const score = totalWeight
      ? cluster.anchors.reduce((sum, item) => sum + item.score * Math.max(item.weight ?? 1, 0), 0) / totalWeight
      : cluster.anchors.reduce((sum, item) => sum + item.score, 0) / cluster.anchors.length;
    return Object.freeze({
      id: "window-" + String(index + 1).padStart(4, "0") + "-" + Math.round(startMs),
      startMs, endMs, score: Math.max(0, Math.min(1, score)),
      evidence: Object.freeze({
        references: Object.freeze([...new Set(cluster.anchors.map(item => item.reference))]),
        anchorCount: cluster.anchors.length
      })
    });
  }).filter(item => item.endMs - item.startMs >= plan.duration.minMs &&
    item.endMs - item.startMs <= plan.duration.maxMs);

  return Object.freeze({
    jobId: plan.jobId, sourceDurationMs: plan.sourceDurationMs,
    candidates: Object.freeze(windows.slice(0, plan.maxCandidates)),
    omittedCount: Math.max(0, windows.length - plan.maxCandidates),
    explanation: windows.length ? null : "No valid evidence anchors produced a clip-length candidate."
  });
}
