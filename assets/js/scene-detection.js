// ViralCut scene-change detection contract, Phase 4 Step 31.
// Scores changes between timestamped sampled frames. No image decoder or ML model is included here.
export const SCENE_DETECTION_VERSION = 1;
export const SCENE_DETECTION_METHODS = Object.freeze(["histogram", "mean_absolute_difference", "combined"]);
const isRecord = value => value !== null && typeof value === "object" && !Array.isArray(value);
const isText = value => typeof value === "string" && value.trim().length > 0;
const finite = value => Number.isFinite(value);
const clamp01 = value => Math.max(0, Math.min(1, value));

export function createSceneDetectionPlan({ jobId, requestId, frameManifestReference, method = "combined", threshold = 0.32, minSceneDurationMs = 1000, maxCandidates = 5000, ignoreFadeTransitions = false } = {}) {
  if (!isText(jobId) || !isText(requestId) || !isText(frameManifestReference)) throw new TypeError("jobId, requestId, and frameManifestReference are required.");
  if (!SCENE_DETECTION_METHODS.includes(method)) throw new RangeError("Unsupported scene detection method.");
  if (!finite(threshold) || threshold < 0 || threshold > 1) throw new RangeError("threshold must be between 0 and 1.");
  if (!Number.isInteger(minSceneDurationMs) || minSceneDurationMs < 0 || minSceneDurationMs > 600000) throw new RangeError("minSceneDurationMs must be between 0 and 600000.");
  if (!Number.isInteger(maxCandidates) || maxCandidates < 1 || maxCandidates > 20000) throw new RangeError("maxCandidates must be between 1 and 20000.");
  return Object.freeze({
    contractVersion: SCENE_DETECTION_VERSION,
    jobId,
    requestId,
    frameManifestReference,
    method,
    threshold,
    minSceneDurationMs,
    maxCandidates,
    transitions: Object.freeze({ hardCut: true, gradualFade: !ignoreFadeTransitions, dissolve: true, flashSuppression: true }),
    execution: Object.freeze({ localOnly: true, networkRequired: false, realtimePlaybackRequired: false, boundedMemory: true })
  });
}

// Useful for deterministic tests and adapters that return a normalized difference score.
export function classifySceneBoundary({ score, threshold = 0.32 } = {}) {
  if (!finite(score) || score < 0 || score > 1 || !finite(threshold) || threshold < 0 || threshold > 1) throw new RangeError("score and threshold must be between 0 and 1.");
  return Object.freeze({ isBoundary: score >= threshold, normalizedScore: clamp01(score) });
}

export function validateSceneDetectionCapabilities(capabilities, plan) {
  if (!isRecord(capabilities) || !isRecord(plan)) return { supported: false, reasons: ["Capability report or scene plan is invalid."] };
  const reasons = [];
  if (capabilities.localProcessing !== true) reasons.push("Scene detection must run locally.");
  if (capabilities.frameManifestInput !== true) reasons.push("Adapter cannot consume the normalized frame manifest.");
  if (capabilities.boundedMemory !== true) reasons.push("Adapter does not confirm bounded-memory processing.");
  if (capabilities.realtimePlaybackRequired === true) reasons.push("Scene detection cannot depend on real-time playback.");
  if (!Array.isArray(capabilities.methods) || !capabilities.methods.includes(plan.method)) reasons.push("Requested scene detection method is unsupported.");
  return Object.freeze({ supported: reasons.length === 0, reasons });
}

export function validateSceneDetectionResult(result, plan) {
  if (!isRecord(result) || !isRecord(plan)) return { valid: false, reasons: ["Scene result or plan is invalid."] };
  const reasons = [];
  if (result.contractVersion !== SCENE_DETECTION_VERSION || result.jobId !== plan.jobId || result.requestId !== plan.requestId) reasons.push("Scene result identifiers or contract version do not match.");
  if (result.status !== "completed") reasons.push("Scene detection has not completed successfully.");
  if (!Array.isArray(result.boundaries)) reasons.push("Scene boundary list is missing.");
  else {
    let previous = -Infinity;
    for (const boundary of result.boundaries) {
      if (!isRecord(boundary) || !finite(boundary.timestampMs) || boundary.timestampMs < 0 || boundary.timestampMs <= previous || !finite(boundary.score) || boundary.score < 0 || boundary.score > 1 || !isText(boundary.type)) {
        reasons.push("Scene boundaries must have ordered timestamps, normalized scores, and a type.");
        break;
      }
      previous = boundary.timestampMs;
    }
    if (result.boundaries.length > plan.maxCandidates) reasons.push("Scene boundary count exceeds the configured limit.");
  }
  if (!isText(result.frameManifestReference) || result.frameManifestReference !== plan.frameManifestReference) reasons.push("Scene result does not reference the requested frame manifest.");
  if (result.networkUsed === true || result.realtimePlaybackUsed === true) reasons.push("Scene detection must remain local and independent of real-time playback.");
  return Object.freeze({ valid: reasons.length === 0, reasons: [...new Set(reasons)] });
}
