// ViralCut camera-motion analysis contract, Phase 7 Step 61.
// Validates timestamped camera-motion estimates for downstream crop planning.
export const CAMERA_MOTION_CONTRACT_VERSION = 1;
const isRecord = value => value !== null && typeof value === "object" && !Array.isArray(value);
const isText = value => typeof value === "string" && value.trim().length > 0;
const finite = value => Number.isFinite(value);

export function createCameraMotionRequest({ jobId, requestId, sourceFingerprint, frameExtractionRequest, sceneAnalysisResult, videoWidth, videoHeight, maxMotionSamples = 500 } = {}) {
  if (![jobId, requestId, sourceFingerprint].every(isText) || !isRecord(frameExtractionRequest) || !isRecord(sceneAnalysisResult)) {
    throw new TypeError("Job identity, frame extraction, and scene analysis inputs are required.");
  }
  if (frameExtractionRequest.jobId !== jobId || sceneAnalysisResult.jobId !== jobId ||
      sceneAnalysisResult.sourceFingerprint !== sourceFingerprint || sceneAnalysisResult.networkUsed !== false ||
      sceneAnalysisResult.sourceModified === true) {
    throw new Error("Camera-motion inputs do not belong to the same local source job.");
  }
  if (!Array.isArray(frameExtractionRequest.frames) || frameExtractionRequest.frames.length < 2 ||
      frameExtractionRequest.frames.length > 500 || !Array.isArray(sceneAnalysisResult.shots)) {
    throw new TypeError("Camera-motion analysis requires sampled frames and validated shot intervals.");
  }
  if (!Number.isInteger(videoWidth) || videoWidth < 1 || !Number.isInteger(videoHeight) || videoHeight < 1 ||
      !Number.isInteger(maxMotionSamples) || maxMotionSamples < 2 || maxMotionSamples > 500) {
    throw new RangeError("Video dimensions or camera-motion sample limit is invalid.");
  }
  return Object.freeze({
    contractVersion: CAMERA_MOTION_CONTRACT_VERSION,
    jobId, requestId, sourceFingerprint,
    frameExtractionRequestId: frameExtractionRequest.requestId,
    sceneAnalysisRequestId: sceneAnalysisResult.requestId,
    video: Object.freeze({ width: videoWidth, height: videoHeight }),
    frames: Object.freeze(frameExtractionRequest.frames.map(frame => Object.freeze({
      frameRequestId: frame.frameRequestId, timestampMs: frame.timestampMs
    }))),
    shots: Object.freeze(sceneAnalysisResult.shots.map(shot => Object.freeze({
      shotId: shot.shotId, startMs: shot.startMs, endMs: shot.endMs
    }))),
    maxMotionSamples,
    execution: Object.freeze({ localOnly: true, networkRequired: false, realtimePlaybackRequired: false, decodeEntireVideo: false })
  });
}

export function validateCameraMotionCapabilities(capabilities, request) {
  const reasons = [];
  if (!isRecord(capabilities) || !isRecord(request)) {
    return Object.freeze({ supported: false, reasons: Object.freeze(["Capability report or camera-motion request is invalid."]) });
  }
  if (capabilities.localProcessing !== true) reasons.push("Camera-motion analysis must run locally.");
  if (capabilities.sampledFrameAnalysis !== true) reasons.push("Adapter must analyze sampled frames.");
  if (capabilities.perShotMotionEstimation !== true) reasons.push("Adapter must estimate motion independently within each shot.");
  if (capabilities.realtimePlaybackRequired === true) reasons.push("Camera-motion analysis cannot require real-time playback.");
  if (capabilities.maxSamples < request.frames.length) reasons.push("Adapter sample capacity is below the requested frame count.");
  return Object.freeze({ supported: reasons.length === 0, reasons: Object.freeze(reasons) });
}

export function validateCameraMotionResult(result, request) {
  const reasons = [];
  const warnings = [];
  if (!isRecord(result) || !isRecord(request)) {
    return Object.freeze({ valid: false, reasons: Object.freeze(["Camera-motion result or request is invalid."]), warnings: Object.freeze([]) });
  }
  for (const key of ["contractVersion", "jobId", "requestId", "sourceFingerprint", "frameExtractionRequestId", "sceneAnalysisRequestId"]) {
    if (result[key] !== request[key]) reasons.push("Camera-motion result " + key + " does not match the request.");
  }
  if (result.networkUsed !== false || result.sourceModified === true) reasons.push("Camera-motion analysis must be local and must not modify source media.");
  if (!isRecord(result.model) || !isText(result.model.id) || !isText(result.model.version) ||
      !/^[a-f0-9]{64}$/i.test(result.model.sha256 || "")) {
    reasons.push("A versioned camera-motion implementation identity and SHA-256 checksum are required.");
  }
  if (!Array.isArray(result.samples) || result.samples.length > request.maxMotionSamples) {
    reasons.push("Camera-motion sample inventory is missing or exceeds its configured limit.");
    return Object.freeze({ valid: false, reasons: Object.freeze(reasons), warnings: Object.freeze(warnings) });
  }
  const frameIds = new Set(request.frames.map(frame => frame.frameRequestId));
  const shotById = new Map(request.shots.map(shot => [shot.shotId, shot]));
  const seen = new Set();
  for (const sample of result.samples) {
    if (!isRecord(sample) || !frameIds.has(sample.frameRequestId) || seen.has(sample.frameRequestId)) {
      reasons.push("Each motion sample must reference one unique requested frame.");
      continue;
    }
    seen.add(sample.frameRequestId);
    if (!isText(sample.shotId) || !shotById.has(sample.shotId)) {
      reasons.push("Motion sample references an unknown shot.");
      continue;
    }
    const shot = shotById.get(sample.shotId);
    const frame = request.frames.find(item => item.frameRequestId === sample.frameRequestId);
    if (frame.timestampMs < shot.startMs || frame.timestampMs > shot.endMs) reasons.push("Motion sample timestamp falls outside its assigned shot.");
    if (!["static", "pan", "tilt", "zoom", "dolly", "handheld", "mixed", "unknown"].includes(sample.motionType)) {
      reasons.push("Camera-motion type is unsupported.");
    }
    if (!finite(sample.confidence) || sample.confidence < 0 || sample.confidence > 1) reasons.push("Motion confidence must be between 0 and 1.");
    if (!isRecord(sample.globalMotion) ||
        !finite(sample.globalMotion.dx) || !finite(sample.globalMotion.dy) ||
        !finite(sample.globalMotion.scaleDelta) || !finite(sample.globalMotion.rotationDegrees)) {
      reasons.push("Global motion estimate must contain finite translation, scale, and rotation values.");
    }
    if (!isRecord(sample.stability) || !finite(sample.stability.score) ||
        sample.stability.score < 0 || sample.stability.score > 1) {
      reasons.push("Camera stability score must be between 0 and 1.");
    }
  }
  if (!result.samples.length) warnings.push("No camera-motion estimates were returned; use conservative static crop behavior.");
  if (result.samples.length < request.frames.length) warnings.push("Some sampled frames have no motion estimate; interpolation must remain bounded.");
  if (result.samples.some(sample => sample.motionType === "unknown" || sample.confidence < 0.5)) {
    warnings.push("Some camera-motion estimates are uncertain and should not drive aggressive crop movement.");
  }
  return Object.freeze({ valid: reasons.length === 0, reasons: Object.freeze([...new Set(reasons)]), warnings: Object.freeze([...new Set(warnings)]) });
}
