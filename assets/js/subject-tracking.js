// ViralCut local subject-tracking contract, Phase 7 Step 59.
// Validates temporal tracks built from frame-level detections. It does not infer tracks.
export const SUBJECT_TRACKING_CONTRACT_VERSION = 1;
const isRecord = value => value !== null && typeof value === "object" && !Array.isArray(value);
const isText = value => typeof value === "string" && value.trim().length > 0;
const finite = value => Number.isFinite(value);

export function createSubjectTrackingRequest({ jobId, requestId, sourceFingerprint, detectionRequest, detectionResult, maxFrameGap = 3, maxTrackCount = 100 } = {}) {
  if (![jobId, requestId, sourceFingerprint].every(isText) || !isRecord(detectionRequest) || !isRecord(detectionResult)) {
    throw new TypeError("Job identity, detection request, and detection result are required.");
  }
  if (detectionRequest.jobId !== jobId || detectionRequest.sourceFingerprint !== sourceFingerprint ||
      detectionResult.jobId !== jobId || detectionResult.requestId !== detectionRequest.requestId ||
      detectionResult.sourceFingerprint !== sourceFingerprint || detectionResult.networkUsed !== false ||
      detectionResult.identityRecognition !== false || detectionResult.biometricIdentification !== false) {
    throw new Error("Detection inputs do not belong to this local tracking job.");
  }
  if (!Array.isArray(detectionResult.frames) || !detectionResult.frames.length) {
    throw new TypeError("A non-empty validated frame detection result is required.");
  }
  if (!Number.isInteger(maxFrameGap) || maxFrameGap < 0 || maxFrameGap > 30 ||
      !Number.isInteger(maxTrackCount) || maxTrackCount < 1 || maxTrackCount > 1000) {
    throw new RangeError("Tracking limits are outside supported bounds.");
  }
  return Object.freeze({
    contractVersion: SUBJECT_TRACKING_CONTRACT_VERSION,
    jobId, requestId, sourceFingerprint,
    detectionRequestId: detectionRequest.requestId,
    detectionFrameCount: detectionResult.frames.length,
    frameIds: Object.freeze(detectionResult.frames.map(frame => frame.frameRequestId)),
    limits: Object.freeze({ maxFrameGap, maxTrackCount }),
    execution: Object.freeze({
      localOnly: true, networkRequired: false, realtimePlaybackRequired: false,
      identityRecognition: false, biometricIdentification: false
    })
  });
}

export function validateSubjectTrackingCapabilities(capabilities, request) {
  const reasons = [];
  if (!isRecord(capabilities) || !isRecord(request)) {
    return Object.freeze({ supported: false, reasons: Object.freeze(["Capability report or tracking request is invalid."]) });
  }
  if (capabilities.localProcessing !== true) reasons.push("Tracker must confirm local processing.");
  if (capabilities.temporalAssociation !== true) reasons.push("Tracker must support temporal association across sampled frames.");
  if (capabilities.identityRecognition === true || capabilities.biometricIdentification === true) reasons.push("Identity or biometric processing is not permitted.");
  if (capabilities.maxTrackCount < request.limits.maxTrackCount) reasons.push("Tracker capacity is below the requested track limit.");
  return Object.freeze({ supported: reasons.length === 0, reasons: Object.freeze(reasons) });
}

export function validateSubjectTrackingResult(result, request, detectionResult) {
  const reasons = [];
  const warnings = [];
  if (!isRecord(result) || !isRecord(request) || !isRecord(detectionResult)) {
    return Object.freeze({ valid: false, reasons: Object.freeze(["Tracking result or inputs are invalid."]), warnings: Object.freeze([]) });
  }
  for (const key of ["contractVersion", "jobId", "requestId", "sourceFingerprint", "detectionRequestId"]) {
    if (result[key] !== request[key]) reasons.push("Tracking result " + key + " does not match the request.");
  }
  if (result.networkUsed !== false || result.identityRecognition !== false || result.biometricIdentification !== false) {
    reasons.push("Tracking must confirm local execution without identity or biometric processing.");
  }
  if (!isRecord(result.model) || !isText(result.model.id) || !isText(result.model.version) ||
      !/^[a-f0-9]{64}$/i.test(result.model.sha256 || "")) {
    reasons.push("A versioned tracker identity and SHA-256 checksum are required.");
  }
  if (!Array.isArray(result.frames) || result.frames.length !== detectionResult.frames.length) {
    reasons.push("Tracking must return one frame entry for every detection frame.");
    return Object.freeze({ valid: false, reasons: Object.freeze(reasons), warnings: Object.freeze(warnings) });
  }

  const detectionFrames = new Map(detectionResult.frames.map(frame => [frame.frameRequestId, frame]));
  const seenFrames = new Set();
  const tracks = new Map();
  for (const frame of result.frames) {
    if (!isRecord(frame) || !isText(frame.frameRequestId) || seenFrames.has(frame.frameRequestId)) {
      reasons.push("Tracking frame identifiers must be unique and valid.");
      continue;
    }
    seenFrames.add(frame.frameRequestId);
    const detected = detectionFrames.get(frame.frameRequestId);
    if (!detected || frame.timestampMs !== detected.timestampMs || !Array.isArray(frame.subjects)) {
      reasons.push("Tracking frame timestamp or subject list does not match detection input.");
      continue;
    }
    const detectedById = new Map(detected.subjects.map(subject => [subject.detectionId, subject]));
    const usedDetections = new Set();
    const usedTracks = new Set();
    for (const assignment of frame.subjects) {
      if (!isRecord(assignment) || !isText(assignment.detectionId) || !isText(assignment.trackId)) {
        reasons.push("Each track assignment requires detectionId and trackId.");
        continue;
      }
      const subject = detectedById.get(assignment.detectionId);
      if (!subject || usedDetections.has(assignment.detectionId)) {
        reasons.push("Track assignment references an unknown or repeated detection.");
        continue;
      }
      usedDetections.add(assignment.detectionId);
      if (usedTracks.has(assignment.trackId)) reasons.push("A track cannot be assigned twice in the same frame.");
      usedTracks.add(assignment.trackId);
      if (assignment.category !== subject.category) reasons.push("Track category does not match its detection.");
      if (!tracks.has(assignment.trackId)) tracks.set(assignment.trackId, { category: subject.category, lastFrameIndex: -1, observations: 0 });
      const track = tracks.get(assignment.trackId);
      if (track.category !== subject.category) reasons.push("A track cannot change subject category.");
      if (track.lastFrameIndex >= 0 && (result.frames.indexOf(frame) - track.lastFrameIndex - 1) > request.limits.maxFrameGap) {
        reasons.push("A track exceeds the configured maximum sampled-frame gap.");
      }
      track.lastFrameIndex = result.frames.indexOf(frame);
      track.observations += 1;
    }
    if (usedDetections.size !== detected.subjects.length) {
      warnings.push("Some detections in frame " + frame.frameRequestId + " were not assigned to a track.");
    }
  }
  if (seenFrames.size !== detectionFrames.size) reasons.push("One or more detection frames are missing from the tracking result.");
  if (tracks.size > request.limits.maxTrackCount) reasons.push("Tracking result exceeds the configured track limit.");
  if (!tracks.size) warnings.push("No stable tracks were produced; subject-aware reframing may use a fallback.");
  return Object.freeze({
    valid: reasons.length === 0,
    reasons: Object.freeze([...new Set(reasons)]),
    warnings: Object.freeze([...new Set(warnings)]),
    trackCount: tracks.size
  });
}
