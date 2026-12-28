// ViralCut Phase 7 reframing workflow, Step 65.
// Orchestrates validated local analysis artifacts into reviewable crop and composition plans.
import { validateSceneAnalysisResult } from "./scene-analysis.js";
import { validateCameraMotionResult } from "./camera-motion-analysis.js";
import { validateSubjectDetectionResult } from "./subject-detection.js";
import { validateSubjectTrackingResult } from "./subject-tracking.js";
import { planSubjectAwareCropPath, validateCropPathResult } from "./subject-aware-crop-path.js";
import { calculateCompositionGuides, mapSubjectBoxToOutput } from "./composition-safe-zones.js";

export const VIDEO_REFRAMING_WORKFLOW_VERSION = 1;
const isRecord = value => value !== null && typeof value === "object" && !Array.isArray(value);
const isText = value => typeof value === "string" && value.trim().length > 0;

function fail(reasons, warnings = []) {
  return Object.freeze({
    contractVersion: VIDEO_REFRAMING_WORKFLOW_VERSION,
    status: "invalid",
    valid: false,
    reasons: Object.freeze([...new Set(reasons)]),
    warnings: Object.freeze([...new Set(warnings)]),
    plans: Object.freeze([])
  });
}

function makeSubjectRegions(detectionResult, trackingResult, cropPath) {
  const assignments = new Map(trackingResult.frames.map(frame => [
    frame.frameRequestId,
    new Map(frame.subjects.map(item => [item.detectionId, item.trackId]))
  ]));
  const frames = [];
  for (const frame of detectionResult.frames) {
    const keyframe = cropPath.keyframes.find(item => item.frameRequestId === frame.frameRequestId);
    if (!keyframe) continue;
    const regions = [];
    for (const subject of frame.subjects) {
      const trackId = assignments.get(frame.frameRequestId)?.get(subject.detectionId);
      if (!trackId) continue;
      regions.push(Object.freeze({
        trackId,
        detectionId: subject.detectionId,
        confidence: subject.confidence,
        box: mapSubjectBoxToOutput(subject.box, keyframe.crop, cropPath.source)
      }));
    }
    frames.push(Object.freeze({
      frameRequestId: frame.frameRequestId,
      timestampMs: frame.timestampMs,
      selectedTrackId: keyframe.trackId,
      regions: Object.freeze(regions)
    }));
  }
  return Object.freeze(frames);
}

export function runVideoReframingWorkflow({
  sceneRequest, sceneResult, cameraMotionRequest, cameraMotionResult,
  detectionRequest, detectionResult, trackingRequest, trackingResult,
  cropRequest, compositionRequests, targetTrackIds = [],
  smoothingFactor = 0.35, maxAnchorSpeedPerSecond = 1.2
} = {}) {
  const required = {
    sceneRequest, sceneResult, cameraMotionRequest, cameraMotionResult,
    detectionRequest, detectionResult, trackingRequest, trackingResult, cropRequest
  };
  const missing = Object.entries(required).filter(([, value]) => !isRecord(value)).map(([key]) => key + " is required.");
  if (missing.length) return fail(missing);
  const jobId = cropRequest.jobId;
  const sourceFingerprint = cropRequest.sourceFingerprint;
  const identities = [
    ["scene request", sceneRequest], ["scene result", sceneResult],
    ["camera request", cameraMotionRequest], ["camera result", cameraMotionResult],
    ["detection request", detectionRequest], ["detection result", detectionResult],
    ["tracking request", trackingRequest], ["tracking result", trackingResult]
  ];
  const identityErrors = [];
  for (const [label, item] of identities) {
    if (item.jobId !== jobId || item.sourceFingerprint !== sourceFingerprint) {
      identityErrors.push(label + " does not belong to the crop job and source.");
    }
  }
  if (identityErrors.length) return fail(identityErrors);

  const validations = [
    ["Scene analysis", validateSceneAnalysisResult(sceneResult, sceneRequest)],
    ["Camera motion", validateCameraMotionResult(cameraMotionResult, cameraMotionRequest)],
    ["Subject detection", validateSubjectDetectionResult(detectionResult, detectionRequest)],
    ["Subject tracking", validateSubjectTrackingResult(trackingResult, trackingRequest, detectionResult)]
  ];
  const trackingValidation = validations[3][1];
  const errors = validations.flatMap(([name, result]) =>
    result.valid ? [] : result.reasons.map(reason => name + ": " + reason));
  const warnings = validations.flatMap(([name, result]) =>
    (result.warnings || []).map(warning => name + ": " + warning));
  if (errors.length) return fail(errors, warnings);

  if (sceneResult.requestId !== cameraMotionRequest.sceneAnalysisRequestId ||
      sceneRequest.frameExtractionRequestId !== detectionRequest.frameExtractionRequestId ||
      detectionResult.requestId !== trackingRequest.detectionRequestId) {
    return fail(["Scene, camera, detection, and tracking artifacts do not form the expected dependency chain."], warnings);
  }
  if (!Array.isArray(compositionRequests) || !compositionRequests.length) {
    return fail(["At least one composition guide request is required."], warnings);
  }
  const requestedPresets = cropRequest.aspectPresets.map(item => item.name);
  const compositionByPreset = new Map();
  for (const request of compositionRequests) {
    if (!isRecord(request) || request.jobId !== jobId || request.sourceFingerprint !== sourceFingerprint) {
      errors.push("Composition guide request does not belong to the crop job and source.");
      continue;
    }
    if (compositionByPreset.has(request.presetName)) errors.push("Composition guide requests must have unique presets.");
    compositionByPreset.set(request.presetName, request);
  }
  for (const preset of requestedPresets) {
    if (!compositionByPreset.has(preset)) errors.push("Missing composition guide request for " + preset + ".");
  }
  for (const preset of compositionByPreset.keys()) {
    if (!requestedPresets.includes(preset)) errors.push("Composition guide preset " + preset + " was not requested for cropping.");
  }
  if (errors.length) return fail(errors, warnings);

  const uncertainMotion = cameraMotionResult.samples.some(sample =>
    sample.motionType === "unknown" || sample.confidence < 0.5 || sample.stability.score < 0.35);
  if (uncertainMotion) warnings.push("Camera motion is uncertain or unstable in some samples; review crop movement carefully.");
  if (cameraMotionResult.samples.length < cameraMotionRequest.frames.length) {
    warnings.push("Camera-motion coverage is incomplete; no motion-based crop correction was applied.");
  }
  if (sceneResult.shots.length === 0) warnings.push("No shot intervals were reported; crop paths remain based on sampled subject tracks only.");
  if (trackingResult.frames.some(frame => frame.subjects.length === 0)) {
    warnings.push("Some frames contain no tracked subjects; crop paths may hold their previous position.");
  }

  const plans = [];
  for (const presetName of requestedPresets) {
    const cropPath = planSubjectAwareCropPath({
      cropRequest, presetName, detectionRequest, detectionResult,
      trackingRequest, trackingResult, targetTrackIds,
      smoothingFactor, maxAnchorSpeedPerSecond
    });
    if (!cropPath.valid) {
      errors.push(...cropPath.reasons.map(reason => presetName + ": " + reason));
      continue;
    }
    const cropValidation = validateCropPathResult(cropPath, cropRequest);
    if (!cropValidation.valid) {
      errors.push(...cropValidation.reasons.map(reason => presetName + ": " + reason));
      continue;
    }
    const guides = calculateCompositionGuides(compositionByPreset.get(presetName));
    const subjectRegions = makeSubjectRegions(detectionResult, trackingResult, cropPath);
    const croppedSubjects = subjectRegions.flatMap(frame =>
      frame.regions.filter(region => region.box.partiallyOutsideCrop).map(region => ({
        timestampMs: frame.timestampMs, trackId: region.trackId, detectionId: region.detectionId
      })));
    if (croppedSubjects.length) warnings.push(presetName + ": some detected subject boxes extend beyond the crop; preview and adjust before export.");
    plans.push(Object.freeze({
      preset: presetName,
      cropPath,
      compositionGuides: guides,
      subjectRegions,
      croppedSubjectCount: croppedSubjects.length,
      reviewRequired: true
    }));
  }
  if (errors.length) return fail(errors, warnings);
  return Object.freeze({
    contractVersion: VIDEO_REFRAMING_WORKFLOW_VERSION,
    status: "review_required",
    valid: true,
    jobId,
    sourceFingerprint,
    sourceDurationMs: sceneRequest.videoDurationMs,
    stages: Object.freeze([
      Object.freeze({ name: "scene-analysis", status: "validated", shotCount: sceneResult.shots.length, boundaryCount: sceneResult.boundaries.length }),
      Object.freeze({ name: "camera-motion", status: "validated", sampleCount: cameraMotionResult.samples.length }),
      Object.freeze({ name: "subject-detection", status: "validated", frameCount: detectionResult.frames.length }),
      Object.freeze({ name: "subject-tracking", status: "validated", trackCount: trackingValidation.trackCount }),
      Object.freeze({ name: "crop-paths", status: "planned", presetCount: plans.length }),
      Object.freeze({ name: "composition-guides", status: "planned", presetCount: plans.length })
    ]),
    plans: Object.freeze(plans),
    warnings: Object.freeze([...new Set(warnings)]),
    capabilities: Object.freeze({
      localOnly: true,
      networkRequired: false,
      sourceModified: false,
      pixelsRendered: false,
      automaticExportReady: false,
      humanPreviewRequired: true
    }),
    execution: Object.freeze({
      localOnly: true, networkRequired: false, sourceMustRemainUnmodified: true,
      rendersPixels: false, requiresUserReview: true
    })
  });
}

export function validateVideoReframingWorkflowResult(result, expectedJob = {}) {
  const reasons = [];
  if (!isRecord(result) || result.contractVersion !== VIDEO_REFRAMING_WORKFLOW_VERSION) {
    return Object.freeze({ valid: false, reasons: Object.freeze(["Reframing workflow result is invalid."]) });
  }
  if (result.status !== "review_required" || result.valid !== true) reasons.push("Workflow must be valid and awaiting human review.");
  if (isText(expectedJob.jobId) && result.jobId !== expectedJob.jobId) reasons.push("Workflow job ID does not match.");
  if (isText(expectedJob.sourceFingerprint) && result.sourceFingerprint !== expectedJob.sourceFingerprint) reasons.push("Workflow source fingerprint does not match.");
  if (!Array.isArray(result.plans) || !result.plans.length) reasons.push("Workflow must contain at least one preset plan.");
  else for (const plan of result.plans) {
    if (!isRecord(plan) || plan.reviewRequired !== true || !isRecord(plan.cropPath) || !isRecord(plan.compositionGuides)) {
      reasons.push("Each preset plan must include crop path, composition guides, and a review requirement.");
    }
    if (plan?.cropPath?.execution?.rendersPixels !== false) reasons.push("Crop plans must not claim rendered pixels.");
  }
  if (result.capabilities?.localOnly !== true || result.capabilities?.networkRequired !== false ||
      result.capabilities?.sourceModified !== false || result.capabilities?.pixelsRendered !== false ||
      result.capabilities?.automaticExportReady !== false || result.capabilities?.humanPreviewRequired !== true) {
    reasons.push("Workflow capability declarations are inconsistent with planning-only execution.");
  }
  return Object.freeze({ valid: reasons.length === 0, reasons: Object.freeze([...new Set(reasons)]) });
}
