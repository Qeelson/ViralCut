// ViralCut motion and activity analysis contract, Phase 4 Step 32.
// Defines bounded local analysis inputs/outputs; it does not calculate optical flow or decode frames.
export const MOTION_ANALYSIS_VERSION = 1;
export const MOTION_ANALYSIS_METHODS = Object.freeze(["frame_difference", "optical_flow", "combined"]);
const isRecord = value => value !== null && typeof value === "object" && !Array.isArray(value);
const isText = value => typeof value === "string" && value.trim().length > 0;
const finite = value => Number.isFinite(value);
const positiveInt = value => Number.isInteger(value) && value > 0;

export function createMotionAnalysisPlan({
  jobId, requestId, frameManifestReference, sceneManifestReference = null,
  method = "combined", minActivityScore = 0.12, smoothingWindow = 3,
  maxSamples = 1200, maxSegments = 3000, ignoreSceneTransitions = true
} = {}) {
  if (!isText(jobId) || !isText(requestId) || !isText(frameManifestReference)) {
    throw new TypeError("jobId, requestId, and frameManifestReference are required.");
  }
  if (sceneManifestReference !== null && !isText(sceneManifestReference)) {
    throw new TypeError("sceneManifestReference must be a non-empty reference or null.");
  }
  if (!MOTION_ANALYSIS_METHODS.includes(method)) throw new RangeError("Unsupported motion analysis method.");
  if (!finite(minActivityScore) || minActivityScore < 0 || minActivityScore > 1) {
    throw new RangeError("minActivityScore must be between 0 and 1.");
  }
  if (!Number.isInteger(smoothingWindow) || smoothingWindow < 1 || smoothingWindow > 31 || smoothingWindow % 2 === 0) {
    throw new RangeError("smoothingWindow must be an odd integer between 1 and 31.");
  }
  if (!positiveInt(maxSamples) || maxSamples > 10000) throw new RangeError("maxSamples must be between 1 and 10000.");
  if (!positiveInt(maxSegments) || maxSegments > 20000) throw new RangeError("maxSegments must be between 1 and 20000.");
  return Object.freeze({
    contractVersion: MOTION_ANALYSIS_VERSION, jobId, requestId, frameManifestReference, sceneManifestReference,
    method, minActivityScore, smoothingWindow, maxSamples, maxSegments,
    behavior: Object.freeze({
      ignoreSceneTransitions: Boolean(ignoreSceneTransitions),
      preserveSourceTimestamps: true,
      distinguishGlobalFromLocalMotion: true,
      reportUncertainMotion: true
    }),
    execution: Object.freeze({
      localOnly: true, networkRequired: false, realtimePlaybackRequired: false,
      boundedMemory: true, sourceMustRemainUnmodified: true
    })
  });
}

// A normalized activity score is evidence of visual change, not proof of an important event.
export function classifyActivity({ score, threshold = 0.12 } = {}) {
  if (!finite(score) || score < 0 || score > 1 || !finite(threshold) || threshold < 0 || threshold > 1) {
    throw new RangeError("score and threshold must be between 0 and 1.");
  }
  return Object.freeze({ active: score >= threshold, normalizedScore: score });
}

export function validateMotionAnalysisCapabilities(capabilities, plan) {
  if (!isRecord(capabilities) || !isRecord(plan)) return { supported: false, reasons: ["Capability report or motion plan is invalid."] };
  const reasons = [];
  if (capabilities.localProcessing !== true) reasons.push("Motion analysis must run locally.");
  if (capabilities.frameManifestInput !== true) reasons.push("Adapter cannot consume the normalized frame manifest.");
  if (capabilities.boundedMemory !== true) reasons.push("Adapter does not confirm bounded-memory processing.");
  if (capabilities.realtimePlaybackRequired === true) reasons.push("Motion analysis cannot depend on real-time playback.");
  if (!Array.isArray(capabilities.methods) || !capabilities.methods.includes(plan.method)) reasons.push("Requested motion analysis method is unsupported.");
  if (plan.sceneManifestReference && capabilities.sceneManifestInput !== true) reasons.push("Adapter cannot consume the supplied scene-boundary manifest.");
  return Object.freeze({ supported: reasons.length === 0, reasons });
}

export function validateMotionAnalysisResult(result, plan) {
  if (!isRecord(result) || !isRecord(plan)) return { valid: false, reasons: ["Motion result or plan is invalid."] };
  const reasons = [];
  if (result.contractVersion !== MOTION_ANALYSIS_VERSION || result.jobId !== plan.jobId || result.requestId !== plan.requestId) {
    reasons.push("Motion result identifiers or contract version do not match.");
  }
  if (result.status !== "completed") reasons.push("Motion analysis has not completed successfully.");
  if (result.frameManifestReference !== plan.frameManifestReference) reasons.push("Motion result does not reference the requested frame manifest.");
  if (plan.sceneManifestReference && result.sceneManifestReference !== plan.sceneManifestReference) {
    reasons.push("Motion result does not reference the requested scene manifest.");
  }
  if (!Array.isArray(result.samples) || result.samples.length === 0) reasons.push("Motion sample list is missing or empty.");
  else {
    if (result.samples.length > plan.maxSamples) reasons.push("Motion sample count exceeds the configured limit.");
    let previous = -Infinity;
    for (const sample of result.samples) {
      if (!isRecord(sample) || !finite(sample.timestampMs) || sample.timestampMs < 0 || sample.timestampMs <= previous ||
          !finite(sample.score) || sample.score < 0 || sample.score > 1 ||
          !["global", "local", "mixed", "uncertain"].includes(sample.motionClass)) {
        reasons.push("Motion samples must have ordered timestamps, normalized scores, and a recognized motion class.");
        break;
      }
      previous = sample.timestampMs;
    }
  }
  if (!Array.isArray(result.segments)) reasons.push("Activity segment list is missing.");
  else {
    if (result.segments.length > plan.maxSegments) reasons.push("Activity segment count exceeds the configured limit.");
    let previousEnd = -Infinity;
    for (const segment of result.segments) {
      if (!isRecord(segment) || !finite(segment.startMs) || !finite(segment.endMs) ||
          segment.startMs < 0 || segment.endMs <= segment.startMs || segment.startMs < previousEnd ||
          !finite(segment.meanScore) || segment.meanScore < 0 || segment.meanScore > 1) {
        reasons.push("Activity segments must be ordered, non-overlapping, and contain valid normalized scores.");
        break;
      }
      previousEnd = segment.endMs;
    }
  }
  if (result.networkUsed === true || result.realtimePlaybackUsed === true || result.sourceModified === true) {
    reasons.push("Motion analysis must be local, non-real-time, and leave the source unchanged.");
  }
  return Object.freeze({ valid: reasons.length === 0, reasons: [...new Set(reasons)] });
}
