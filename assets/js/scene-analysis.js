// ViralCut scene-boundary analysis contract, Phase 7 Step 60.
// Validates locally computed scene-change evidence and shot intervals.
export const SCENE_ANALYSIS_CONTRACT_VERSION = 1;
const isRecord = value => value !== null && typeof value === "object" && !Array.isArray(value);
const isText = value => typeof value === "string" && value.trim().length > 0;
const finite = value => Number.isFinite(value);

export function createSceneAnalysisRequest({ jobId, requestId, sourceFingerprint, frameExtractionRequest, videoDurationMs, sensitivity = "balanced", minShotDurationMs = 500 } = {}) {
  if (![jobId, requestId, sourceFingerprint].every(isText) || !isRecord(frameExtractionRequest)) {
    throw new TypeError("Job identity and a frame extraction request are required.");
  }
  if (frameExtractionRequest.jobId !== jobId || !Array.isArray(frameExtractionRequest.frames) ||
      frameExtractionRequest.frames.length < 2 || frameExtractionRequest.frames.length > 500) {
    throw new Error("Scene analysis requires 2 to 500 sampled frames from the same job.");
  }
  if (!finite(videoDurationMs) || videoDurationMs <= 0 ||
      !["conservative", "balanced", "sensitive"].includes(sensitivity) ||
      !finite(minShotDurationMs) || minShotDurationMs < 100 || minShotDurationMs > 60000) {
    throw new RangeError("Scene analysis duration or sensitivity settings are invalid.");
  }
  const frames = [...frameExtractionRequest.frames].sort((a,b) => a.timestampMs - b.timestampMs);
  if (frames.some((frame,i) => !isText(frame.frameRequestId) || !finite(frame.timestampMs) ||
      frame.timestampMs < 0 || frame.timestampMs >= videoDurationMs ||
      (i > 0 && frame.timestampMs <= frames[i-1].timestampMs))) {
    throw new Error("Sampled frame timestamps must be unique, ordered, and inside the source duration.");
  }
  return Object.freeze({
    contractVersion: SCENE_ANALYSIS_CONTRACT_VERSION,
    jobId, requestId, sourceFingerprint,
    frameExtractionRequestId: frameExtractionRequest.requestId,
    videoDurationMs,
    frames: Object.freeze(frames.map(frame => Object.freeze({ frameRequestId: frame.frameRequestId, timestampMs: frame.timestampMs }))),
    options: Object.freeze({ sensitivity, minShotDurationMs }),
    execution: Object.freeze({ localOnly: true, networkRequired: false, realtimePlaybackRequired: false, decodeEntireVideo: false })
  });
}

export function validateSceneAnalysisCapabilities(capabilities, request) {
  const reasons = [];
  if (!isRecord(capabilities) || !isRecord(request)) {
    return Object.freeze({ supported: false, reasons: Object.freeze(["Capability report or scene request is invalid."]) });
  }
  if (capabilities.localProcessing !== true) reasons.push("Scene analysis must run locally.");
  if (capabilities.sampledFrameAnalysis !== true) reasons.push("Adapter must analyze timestamped sampled frames.");
  if (capabilities.realtimePlaybackRequired === true) reasons.push("Scene analysis cannot require real-time playback.");
  if (capabilities.maxFrames < request.frames.length) reasons.push("Adapter frame capacity is below the requested sample count.");
  return Object.freeze({ supported: reasons.length === 0, reasons: Object.freeze(reasons) });
}

export function validateSceneAnalysisResult(result, request) {
  const reasons = [];
  const warnings = [];
  if (!isRecord(result) || !isRecord(request)) {
    return Object.freeze({ valid: false, reasons: Object.freeze(["Scene result or request is invalid."]), warnings: Object.freeze([]) });
  }
  for (const key of ["contractVersion", "jobId", "requestId", "sourceFingerprint", "frameExtractionRequestId", "videoDurationMs"]) {
    if (result[key] !== request[key]) reasons.push("Scene result " + key + " does not match the request.");
  }
  if (result.networkUsed !== false || result.sourceModified === true) reasons.push("Scene analysis must be local and must not modify source media.");
  if (!isRecord(result.model) || !isText(result.model.id) || !isText(result.model.version) ||
      !/^[a-f0-9]{64}$/i.test(result.model.sha256 || "")) {
    reasons.push("A versioned scene-analysis implementation identity and SHA-256 checksum are required.");
  }
  if (!Array.isArray(result.boundaries) || !Array.isArray(result.shots)) {
    reasons.push("Scene boundaries and shot intervals are required.");
    return Object.freeze({ valid: false, reasons: Object.freeze(reasons), warnings: Object.freeze(warnings) });
  }
  const sampled = new Map(request.frames.map(frame => [frame.frameRequestId, frame.timestampMs]));
  let previousBoundary = -1;
  for (const boundary of result.boundaries) {
    if (!isRecord(boundary) || !finite(boundary.timestampMs) || boundary.timestampMs <= 0 ||
        boundary.timestampMs >= request.videoDurationMs || boundary.timestampMs <= previousBoundary) {
      reasons.push("Scene boundaries must be strictly ordered and inside the source duration.");
      continue;
    }
    previousBoundary = boundary.timestampMs;
    if (!["hard_cut", "fade", "dissolve", "uncertain"].includes(boundary.type)) reasons.push("Scene boundary type is unsupported.");
    if (!finite(boundary.confidence) || boundary.confidence < 0 || boundary.confidence > 1) reasons.push("Scene boundary confidence must be between 0 and 1.");
    if (!isText(boundary.beforeFrameId) || !isText(boundary.afterFrameId) ||
        !sampled.has(boundary.beforeFrameId) || !sampled.has(boundary.afterFrameId) ||
        sampled.get(boundary.beforeFrameId) >= boundary.timestampMs ||
        sampled.get(boundary.afterFrameId) < boundary.timestampMs) {
      reasons.push("Each scene boundary must cite sampled frames on both sides.");
    }
  }
  let previousEnd = 0;
  for (const shot of result.shots) {
    if (!isRecord(shot) || !finite(shot.startMs) || !finite(shot.endMs) ||
        shot.startMs < 0 || shot.endMs > request.videoDurationMs || shot.endMs <= shot.startMs) {
      reasons.push("Shot interval has invalid source timestamps.");
      continue;
    }
    if (Math.abs(shot.startMs - previousEnd) > 1) warnings.push("Shot intervals contain a gap or overlap; verify transitions and sampling coverage.");
    if (shot.startMs < previousEnd - 1) reasons.push("Shot intervals must be ordered and cannot overlap.");
    if (shot.endMs - shot.startMs < request.options.minShotDurationMs && shot.endMs !== request.videoDurationMs) {
      warnings.push("A very short shot was reported; confirm it is not a false scene cut.");
    }
    if (!isText(shot.shotId)) reasons.push("Each shot requires a stable job-local shot ID.");
    previousEnd = shot.endMs;
  }
  if (result.shots.length && (result.shots[0].startMs > 1 || result.shots[result.shots.length - 1].endMs < request.videoDurationMs - 1)) {
    warnings.push("Shot intervals do not cover the complete source duration.");
  }
  if (!result.shots.length) warnings.push("No shot intervals were returned; use a full-frame fallback.");
  return Object.freeze({ valid: reasons.length === 0, reasons: Object.freeze([...new Set(reasons)]), warnings: Object.freeze([...new Set(warnings)]) });
}
