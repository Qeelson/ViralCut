// ViralCut subject-detection result contract, Phase 7 Step 58.
// Validates local frame-level subject boxes for later tracking and reframing.
export const SUBJECT_DETECTION_CONTRACT_VERSION = 1;
export const SUBJECT_CATEGORIES = Object.freeze(["person", "face", "object"]);
const isRecord = value => value !== null && typeof value === "object" && !Array.isArray(value);
const isText = value => typeof value === "string" && value.trim().length > 0;
const finite = value => Number.isFinite(value);

export function createSubjectDetectionRequest({
  jobId, requestId, sourceFingerprint, frameExtractionRequest,
  categories = ["person", "face"], minConfidence = 0.45,
  maxSubjectsPerFrame = 20
} = {}) {
  if (![jobId, requestId, sourceFingerprint].every(isText) || !isRecord(frameExtractionRequest)) {
    throw new TypeError("Job identity, source fingerprint, and frame extraction request are required.");
  }
  if (frameExtractionRequest.jobId !== jobId || !Array.isArray(frameExtractionRequest.frames) ||
      frameExtractionRequest.frames.length < 1 || frameExtractionRequest.frames.length > 500) {
    throw new Error("Frame extraction request does not match the subject-detection job.");
  }
  if (!Array.isArray(categories) || !categories.length ||
      categories.some(category => !SUBJECT_CATEGORIES.includes(category)) ||
      new Set(categories).size !== categories.length) {
    throw new RangeError("Subject categories must be unique supported categories.");
  }
  if (!finite(minConfidence) || minConfidence < 0 || minConfidence > 1 ||
      !Number.isInteger(maxSubjectsPerFrame) || maxSubjectsPerFrame < 1 || maxSubjectsPerFrame > 100) {
    throw new RangeError("Detection confidence or per-frame subject limit is invalid.");
  }
  return Object.freeze({
    contractVersion: SUBJECT_DETECTION_CONTRACT_VERSION,
    jobId,
    requestId,
    sourceFingerprint,
    frameExtractionRequestId: frameExtractionRequest.requestId,
    frames: Object.freeze(frameExtractionRequest.frames.map(frame => Object.freeze({
      frameRequestId: frame.frameRequestId,
      timestampMs: frame.timestampMs
    }))),
    categories: Object.freeze([...categories]),
    limits: Object.freeze({ minConfidence, maxSubjectsPerFrame }),
    execution: Object.freeze({
      localOnly: true,
      networkRequired: false,
      realtimePlaybackRequired: false,
      identityRecognition: false,
      biometricIdentification: false
    })
  });
}

function validateBox(box) {
  if (!isRecord(box) || !["x", "y", "width", "height"].every(key => finite(box[key]))) return false;
  return box.x >= 0 && box.y >= 0 && box.width > 0 && box.height > 0 &&
    box.x + box.width <= 1.000001 && box.y + box.height <= 1.000001;
}

export function validateSubjectDetectionCapabilities(capabilities, request) {
  if (!isRecord(capabilities) || !isRecord(request)) {
    return Object.freeze({ supported: false, reasons: Object.freeze(["Capability report or request is invalid."]) });
  }
  const reasons = [];
  if (capabilities.localProcessing !== true) reasons.push("Adapter does not confirm local processing.");
  if (capabilities.realtimePlaybackRequired === true) reasons.push("Subject analysis cannot require real-time playback.");
  if (capabilities.normalizedBoundingBoxes !== true) reasons.push("Adapter must return normalized frame-relative bounding boxes.");
  if (!Array.isArray(capabilities.categories) || request.categories.some(category => !capabilities.categories.includes(category))) {
    reasons.push("Adapter does not support every requested subject category.");
  }
  if (capabilities.maxSubjectsPerFrame < request.limits.maxSubjectsPerFrame) {
    reasons.push("Adapter subject limit is below the requested maximum.");
  }
  return Object.freeze({ supported: reasons.length === 0, reasons: Object.freeze(reasons) });
}

export function validateSubjectDetectionResult(result, request) {
  const reasons = [];
  const warnings = [];
  if (!isRecord(result) || !isRecord(request)) {
    return Object.freeze({ valid: false, reasons: Object.freeze(["Subject result or request is invalid."]), warnings: Object.freeze([]) });
  }
  for (const key of ["contractVersion", "jobId", "requestId", "sourceFingerprint", "frameExtractionRequestId"]) {
    if (result[key] !== request[key]) reasons.push("Result " + key + " does not match the request.");
  }
  if (result.networkUsed !== false || result.identityRecognition !== false || result.biometricIdentification !== false) {
    reasons.push("Result must confirm local processing without identity or biometric identification.");
  }
  if (!isRecord(result.model) || !isText(result.model.id) || !isText(result.model.version) ||
      !/^[a-f0-9]{64}$/i.test(result.model.sha256 || "")) {
    reasons.push("A versioned model identity and SHA-256 checksum are required.");
  }
  if (!Array.isArray(result.frames) || result.frames.length !== request.frames.length) {
    reasons.push("Result must contain one entry for every requested frame.");
  } else {
    const expected = new Map(request.frames.map(frame => [frame.frameRequestId, frame]));
    const seen = new Set();
    for (const frame of result.frames) {
      if (!isRecord(frame) || !isText(frame.frameRequestId) || seen.has(frame.frameRequestId)) {
        reasons.push("Frame results must have unique requested frame identifiers.");
        continue;
      }
      seen.add(frame.frameRequestId);
      const sourceFrame = expected.get(frame.frameRequestId);
      if (!sourceFrame || frame.timestampMs !== sourceFrame.timestampMs || !Array.isArray(frame.subjects)) {
        reasons.push("Frame result identity, timestamp, or subjects list is invalid.");
        continue;
      }
      if (frame.subjects.length > request.limits.maxSubjectsPerFrame) {
        reasons.push("Frame exceeds the configured subject limit.");
      }
      const subjectIds = new Set();
      for (const subject of frame.subjects) {
        if (!isRecord(subject) || !isText(subject.detectionId) || subjectIds.has(subject.detectionId)) {
          reasons.push("Subject detections require unique local detection IDs.");
          continue;
        }
        subjectIds.add(subject.detectionId);
        if (!request.categories.includes(subject.category)) reasons.push("Subject category was not requested.");
        if (!finite(subject.confidence) || subject.confidence < request.limits.minConfidence || subject.confidence > 1) {
          reasons.push("Subject confidence is outside the requested threshold.");
        }
        if (!validateBox(subject.box)) reasons.push("Subject box must be normalized and fully inside the frame.");
        if (subject.trackId != null && !isText(subject.trackId)) reasons.push("Optional trackId must be a non-empty string.");
        if (subject.identity != null || subject.faceEmbedding != null || subject.biometricTemplate != null) {
          reasons.push("Identity labels and biometric templates are not accepted.");
        }
      }
    }
  }
  if (result.warnings != null && !Array.isArray(result.warnings)) reasons.push("Warnings must be an array when supplied.");
  if (!reasons.length && result.frames.every(frame => frame.subjects.length === 0)) {
    warnings.push("No subjects were detected in the sampled frames; this does not prove the full video contains no subjects.");
  }
  return Object.freeze({ valid: reasons.length === 0, reasons: Object.freeze(reasons), warnings: Object.freeze(warnings) });
}
