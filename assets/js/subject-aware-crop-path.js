// ViralCut subject-aware crop path planning, Phase 7 Step 63.
// Produces timestamped crop keyframes from validated local detections and tracks.
import { calculateCropGeometry, validateCropGeometry } from "./crop-geometry.js";
import { validateSubjectDetectionResult } from "./subject-detection.js";
import { validateSubjectTrackingResult } from "./subject-tracking.js";

export const CROP_PATH_CONTRACT_VERSION = 1;
const isRecord = value => value !== null && typeof value === "object" && !Array.isArray(value);
const finite = value => Number.isFinite(value);
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

function trackAssignmentsByFrame(trackingResult) {
  return new Map(trackingResult.frames.map(frame => [
    frame.frameRequestId,
    new Map(frame.subjects.map(subject => [subject.detectionId, subject.trackId]))
  ]));
}

export function planSubjectAwareCropPath({
  cropRequest, presetName, detectionRequest, detectionResult,
  trackingRequest, trackingResult, targetTrackIds = [],
  smoothingFactor = 0.35, maxAnchorSpeedPerSecond = 1.2,
  fallbackAnchor = cropRequest?.preferredAnchor
} = {}) {
  const reasons = [];
  if (!isRecord(cropRequest) || !isRecord(detectionRequest) || !isRecord(detectionResult) ||
      !isRecord(trackingRequest) || !isRecord(trackingResult)) {
    throw new TypeError("Crop, detection, and tracking requests and results are required.");
  }
  if (cropRequest.jobId !== detectionRequest.jobId ||
      cropRequest.jobId !== trackingRequest.jobId ||
      cropRequest.sourceFingerprint !== detectionRequest.sourceFingerprint ||
      cropRequest.sourceFingerprint !== trackingRequest.sourceFingerprint) {
    throw new Error("Crop, detection, and tracking inputs must belong to the same source job.");
  }
  const detectionValidation = validateSubjectDetectionResult(detectionResult, detectionRequest);
  if (!detectionValidation.valid) reasons.push(...detectionValidation.reasons.map(reason => "Detection: " + reason));
  const trackingValidation = validateSubjectTrackingResult(trackingResult, trackingRequest, detectionResult);
  if (!trackingValidation.valid) reasons.push(...trackingValidation.reasons.map(reason => "Tracking: " + reason));
  if (!cropRequest.aspectPresets.some(item => item.name === presetName)) reasons.push("Requested crop preset is not enabled.");
  if (!Array.isArray(targetTrackIds) || targetTrackIds.some(id => typeof id !== "string" || !id.trim())) {
    reasons.push("Target track IDs must be non-empty strings.");
  }
  if (!finite(smoothingFactor) || smoothingFactor <= 0 || smoothingFactor > 1) {
    reasons.push("Smoothing factor must be greater than zero and at most one.");
  }
  if (!finite(maxAnchorSpeedPerSecond) || maxAnchorSpeedPerSecond <= 0 || maxAnchorSpeedPerSecond > 10) {
    reasons.push("Maximum anchor speed must be greater than zero and no more than ten frame-widths per second.");
  }
  if (!isRecord(fallbackAnchor) || !finite(fallbackAnchor.x) || !finite(fallbackAnchor.y) ||
      fallbackAnchor.x < 0 || fallbackAnchor.x > 1 || fallbackAnchor.y < 0 || fallbackAnchor.y > 1) {
    reasons.push("Fallback anchor must be normalized.");
  }
  if (reasons.length) {
    return Object.freeze({ valid: false, reasons: Object.freeze([...new Set(reasons)]), keyframes: Object.freeze([]) });
  }

  const assignments = trackAssignmentsByFrame(trackingResult);
  const detectionFrames = new Map(detectionResult.frames.map(frame => [frame.frameRequestId, frame]));
  const raw = [];
  let previousAnchor = { x: fallbackAnchor.x, y: fallbackAnchor.y };
  let previousTime = null;
  let selectedTrackId = targetTrackIds[0] || null;
  for (const trackedFrame of trackingResult.frames) {
    const detectedFrame = detectionFrames.get(trackedFrame.frameRequestId);
    const frameAssignments = assignments.get(trackedFrame.frameRequestId);
    const candidates = detectedFrame.subjects
      .filter(subject => frameAssignments.has(subject.detectionId))
      .map(subject => ({ ...subject, trackId: frameAssignments.get(subject.detectionId) }))
      .filter(subject => selectedTrackId ? subject.trackId === selectedTrackId :
        (!targetTrackIds.length || targetTrackIds.includes(subject.trackId)))
      .sort((a, b) => b.confidence - a.confidence);
    const selected = candidates[0] || null;
    if (selected && !selectedTrackId) selectedTrackId = selected.trackId;
    let desired = selected ? {
      x: selected.box.x + selected.box.width / 2,
      y: selected.box.y + selected.box.height / 2
    } : previousAnchor;
    const timestampMs = trackedFrame.timestampMs;
    if (!finite(timestampMs) || (previousTime !== null && timestampMs <= previousTime)) {
      return Object.freeze({ valid: false, reasons: Object.freeze(["Frame timestamps must be strictly increasing."]), keyframes: Object.freeze([]) });
    }
    const deltaSeconds = previousTime === null ? 0 : (timestampMs - previousTime) / 1000;
    const smoothed = {
      x: previousTime === null ? desired.x : previousAnchor.x + (desired.x - previousAnchor.x) * smoothingFactor,
      y: previousTime === null ? desired.y : previousAnchor.y + (desired.y - previousAnchor.y) * smoothingFactor
    };
    if (deltaSeconds > 0) {
      const maxDelta = maxAnchorSpeedPerSecond * deltaSeconds;
      const dx = smoothed.x - previousAnchor.x;
      const dy = smoothed.y - previousAnchor.y;
      const distance = Math.hypot(dx, dy);
      if (distance > maxDelta) {
        smoothed.x = previousAnchor.x + dx / distance * maxDelta;
        smoothed.y = previousAnchor.y + dy / distance * maxDelta;
      }
    }
    smoothed.x = clamp(smoothed.x, 0, 1);
    smoothed.y = clamp(smoothed.y, 0, 1);
    const geometry = calculateCropGeometry(cropRequest, presetName, smoothed);
    const geometryValidation = validateCropGeometry(geometry, cropRequest);
    if (!geometryValidation.valid) {
      return Object.freeze({ valid: false, reasons: geometryValidation.reasons, keyframes: Object.freeze([]) });
    }
    raw.push(Object.freeze({
      timestampMs,
      frameRequestId: trackedFrame.frameRequestId,
      trackId: selected?.trackId || null,
      detectionId: selected?.detectionId || null,
      confidence: selected?.confidence ?? null,
      subjectFound: Boolean(selected),
      anchor: geometry.anchor,
      crop: geometry.crop
    }));
    previousAnchor = geometry.anchor;
    previousTime = timestampMs;
  }

  const warnings = [];
  if (!raw.some(frame => frame.subjectFound)) warnings.push("No requested subject track was available; the path stays on the fallback anchor.");
  else if (raw.some(frame => !frame.subjectFound)) warnings.push("Some sampled frames have no matching subject; the crop path holds its previous anchor.");
  return Object.freeze({
    contractVersion: CROP_PATH_CONTRACT_VERSION,
    valid: true,
    jobId: cropRequest.jobId,
    requestId: cropRequest.requestId,
    sourceFingerprint: cropRequest.sourceFingerprint,
    preset: presetName,
    source: cropRequest.source,
    keyframes: Object.freeze(raw),
    selectedTrackId,
    smoothing: Object.freeze({ factor: smoothingFactor, maxAnchorSpeedPerSecond }),
    warnings: Object.freeze(warnings),
    execution: Object.freeze({ localOnly: true, networkRequired: false, rendersPixels: false, sourceMustRemainUnmodified: true })
  });
}

export function validateCropPathResult(result, cropRequest) {
  const reasons = [];
  if (!isRecord(result) || !isRecord(cropRequest)) {
    return Object.freeze({ valid: false, reasons: Object.freeze(["Crop path result or request is invalid."]) });
  }
  if (result.contractVersion !== CROP_PATH_CONTRACT_VERSION ||
      result.jobId !== cropRequest.jobId ||
      result.requestId !== cropRequest.requestId ||
      result.sourceFingerprint !== cropRequest.sourceFingerprint) {
    reasons.push("Crop path identity does not match the crop request.");
  }
  if (!Array.isArray(result.keyframes) || !result.keyframes.length) {
    reasons.push("Crop path must contain timestamped keyframes.");
  } else {
    let lastTime = -Infinity;
    for (const frame of result.keyframes) {
      if (!isRecord(frame) || !finite(frame.timestampMs) || frame.timestampMs <= lastTime) {
        reasons.push("Crop keyframe timestamps must be finite and strictly increasing.");
        break;
      }
      lastTime = frame.timestampMs;
      const geometry = {
        preset: result.preset,
        source: result.source,
        crop: frame.crop
      };
      const checked = validateCropGeometry(geometry, cropRequest);
      if (!checked.valid) reasons.push(...checked.reasons);
    }
  }
  if (result.execution?.localOnly !== true || result.execution?.networkRequired !== false ||
      result.execution?.rendersPixels !== false) reasons.push("Crop path must remain a local planning operation.");
  return Object.freeze({ valid: reasons.length === 0, reasons: Object.freeze([...new Set(reasons)]) });
}
