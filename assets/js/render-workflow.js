// ViralCut render workflow orchestration, Phase 8 Step 78.
// Composes validated per-clip render artifacts into a reviewable, serial execution plan.
// This module does not invoke codecs, render pixels, write files, or start a worker.

import { validateClipRenderJobPlan } from "./clip-render-job.js";
import { validateClipRenderCapabilities } from "./clip-rendering-contract.js";
import { validateClipTimeline } from "./clip-timeline.js";
import { validateVideoEncodingConfig } from "./video-encoding-config.js";
import { validateAudioRenderConfig } from "./audio-render-config.js";
import { validateRenderLayerPlan } from "./render-layer-plan.js";
import { validateCaptionRenderPlan } from "./caption-render-plan.js";
import { validateMediaDerivativePlan } from "./media-derivative-plan.js";
import { validateRenderResourcePolicy } from "./render-resource-policy.js";
import { createRenderExecutionState } from "./render-execution-state.js";
import { createRenderPerformancePolicy, validateRenderPerformancePolicy } from "./render-performance-optimization.js";
import { createGpuRenderPolicy, validateGpuRenderPolicy } from "./gpu-render-policy.js";
import { createCpuRenderPolicy, validateCpuRenderPolicy } from "./cpu-render-policy.js";

export const RENDER_WORKFLOW_VERSION = 1;
const isRecord = value => value !== null && typeof value === "object" && !Array.isArray(value);
const isText = value => typeof value === "string" && value.trim().length > 0;

function invalid(reasons, warnings = []) {
  return Object.freeze({
    contractVersion: RENDER_WORKFLOW_VERSION,
    valid: false,
    status: "invalid",
    reasons: Object.freeze([...new Set(reasons)]),
    warnings: Object.freeze([...new Set(warnings)]),
    clips: Object.freeze([])
  });
}

export function createRenderWorkflowPlan({
  renderJobPlan,
  clipPlans,
  capabilities,
  resourcePolicy,
  performanceMemoryBudgetBytes = 64 * 1024 * 1024,
  processingMode = "balanced",
  createdAtMs = Date.now()
} = {}) {
  const reasons = [];
  const warnings = [];
  if (!isRecord(renderJobPlan)) return invalid(["A render job plan is required."]);
  const jobValidation = validateClipRenderJobPlan(renderJobPlan);
  if (!jobValidation.valid) reasons.push(...jobValidation.reasons.map(reason => "Render job: " + reason));
  if (!Array.isArray(clipPlans)) reasons.push("Per-clip render plans must be supplied as an array.");
  if (!isRecord(capabilities)) reasons.push("Local renderer capabilities are required.");
  const resourceValidation = validateRenderResourcePolicy(resourcePolicy);
  if (!resourceValidation.valid) reasons.push(...resourceValidation.reasons.map(reason => "Resource policy: " + reason));
  if (!Number.isFinite(createdAtMs) || createdAtMs < 0) reasons.push("createdAtMs must be a non-negative timestamp.");
  if (reasons.length) return invalid(reasons);

  const expected = new Map(renderJobPlan.items.map(item => [item.requestId, item]));
  const supplied = new Map();
  for (const item of clipPlans) {
    if (!isRecord(item) || !isText(item.requestId)) {
      reasons.push("Each clip plan must identify its render request.");
      continue;
    }
    if (supplied.has(item.requestId)) reasons.push("Duplicate per-clip plan for request " + item.requestId + ".");
    supplied.set(item.requestId, item);
  }
  for (const requestId of expected.keys()) {
    if (!supplied.has(requestId)) reasons.push("Missing render artifacts for request " + requestId + ".");
  }
  for (const requestId of supplied.keys()) {
    if (!expected.has(requestId)) reasons.push("Unexpected render artifacts for request " + requestId + ".");
  }
  if (reasons.length) return invalid(reasons);

  const clips = [];
  for (const jobItem of renderJobPlan.items) {
    const item = supplied.get(jobItem.requestId);
    const label = jobItem.clipId;
    if (!isRecord(item.renderRequest) || item.renderRequest.requestId !== jobItem.requestId) {
      reasons.push(label + ": render request identity does not match the job item.");
      continue;
    }
    if (item.renderRequest.jobId !== renderJobPlan.jobId ||
        item.renderRequest.sourceFingerprint !== renderJobPlan.sourceFingerprint) {
      reasons.push(label + ": render request belongs to a different job or source.");
      continue;
    }
    const renderCapability = validateClipRenderCapabilities(capabilities.render, item.renderRequest);
    if (!renderCapability.supported) reasons.push(...renderCapability.reasons.map(reason => label + ": " + reason));

    const timeline = item.timeline;
    const timelineValidation = validateClipTimeline(timeline, item.renderRequest);
    if (!timelineValidation.valid) reasons.push(...timelineValidation.reasons.map(reason => label + " timeline: " + reason));

    const encodingValidation = validateVideoEncodingConfig(item.videoEncoding, item.renderRequest, capabilities.videoEncoding);
    if (!encodingValidation.valid) reasons.push(...encodingValidation.reasons.map(reason => label + " video encoding: " + reason));

    if (item.audioRenderConfig) {
      const audioValidation = validateAudioRenderConfig(item.audioRenderConfig, item.renderRequest, capabilities.audio);
      if (!audioValidation.valid) reasons.push(...audioValidation.reasons.map(reason => label + " audio: " + reason));
    } else if (item.renderRequest.audio?.included === true) {
      reasons.push(label + ": audio is requested but no audio render configuration was supplied.");
    }

    const layerValidation = validateRenderLayerPlan(item.renderLayers, timeline, item.renderRequest);
    if (!layerValidation.valid) reasons.push(...layerValidation.reasons.map(reason => label + " layers: " + reason));

    if (item.captionPlan) {
      const captionValidation = validateCaptionRenderPlan(item.captionPlan, item.renderRequest);
      if (!captionValidation.valid) reasons.push(...captionValidation.reasons.map(reason => label + " captions: " + reason));
    }
    if (item.derivativePlan) {
      const derivativeValidation = validateMediaDerivativePlan(item.derivativePlan);
      if (!derivativeValidation.valid) reasons.push(...derivativeValidation.reasons.map(reason => label + " derivatives: " + reason));
    }
    const performancePolicy = createRenderPerformancePolicy({
      width: item.renderRequest.output.width,
      height: item.renderRequest.output.height,
      frameRate: item.renderRequest.output.maxFrameRate,
      durationMs: item.renderRequest.clip.durationMs,
      memoryBudgetBytes: performanceMemoryBudgetBytes,
      processingMode,
      hasCaptions: Boolean(item.captionPlan),
      layerCount: item.renderLayers.layers.length
    });
    const performanceValidation = validateRenderPerformancePolicy(performancePolicy);
    const gpuAccelerationPolicy = createGpuRenderPolicy({
      accelerators: capabilities.accelerators ?? {},
      workload: { estimatedGpuMemoryBytes: performancePolicy.estimatedPeakWorkspaceBytes },
      memoryBudgetBytes: performanceMemoryBudgetBytes
    });
    const gpuValidation = validateGpuRenderPolicy(gpuAccelerationPolicy);
    const cpuFallbackPolicy = createCpuRenderPolicy({
      width: item.renderRequest.output.width,
      height: item.renderRequest.output.height,
      frameRate: item.renderRequest.output.maxFrameRate,
      memoryBudgetBytes: performanceMemoryBudgetBytes,
      logicalCores: capabilities.logicalCpuCores ?? 2,
      processingMode,
      layerCount: item.renderLayers.layers.length,
      gpuUnavailable: gpuAccelerationPolicy.backend === "cpu"
    });
    const cpuValidation = validateCpuRenderPolicy(cpuFallbackPolicy);
    if (!gpuValidation.valid) reasons.push(...gpuValidation.reasons.map(reason => label + " GPU acceleration: " + reason));
    if (!cpuValidation.valid) reasons.push(...cpuValidation.reasons.map(reason => label + " CPU fallback: " + reason));
    if (!performanceValidation.valid) reasons.push(...performanceValidation.reasons.map(reason => label + " performance: " + reason));
    clips.push(Object.freeze({
      order: jobItem.order,
      clipId: jobItem.clipId,
      requestId: jobItem.requestId,
      fileName: jobItem.fileName,
      renderRequest: item.renderRequest,
      timeline,
      videoEncoding: item.videoEncoding,
      audioRenderConfig: item.audioRenderConfig ?? null,
      renderLayers: item.renderLayers,
      captionPlan: item.captionPlan ?? null,
      derivativePlan: item.derivativePlan ?? null,
      performancePolicy,
      gpuAccelerationPolicy,
      cpuFallbackPolicy,
      outputReference: jobItem.outputReference ?? null
    }));
  }
  if (resourcePolicy.policy.admission === "pause_at_safe_boundary") {
    warnings.push("Resource policy requires a safe-boundary pause before rendering can begin.");
  }
  if (reasons.length) return invalid(reasons, warnings);

  const executionState = createRenderExecutionState(renderJobPlan, { createdAtMs });
  return Object.freeze({
    contractVersion: RENDER_WORKFLOW_VERSION,
    valid: true,
    status: resourcePolicy.policy.admission === "pause_at_safe_boundary" ? "awaiting_resources" : "ready_for_execution",
    jobId: renderJobPlan.jobId,
    sourceFingerprint: renderJobPlan.sourceFingerprint,
    renderJobPlan,
    resourcePolicy,
    clips: Object.freeze(clips),
    executionState,
    schedule: Object.freeze({
      order: "render_job_plan_order",
      maxConcurrentClips: 1,
      maxDecodeFramesInFlight: 1,
      stopPolicy: renderJobPlan.failurePolicy,
      checkpointBeforeNextClip: true,
      verifyBeforePublish: true,
      preserveCompletedOutputs: true
    }),
    capabilities: Object.freeze({
      localOnly: true,
      networkRequired: false,
      realtimePlaybackRequired: false,
      sourceModified: false,
      pixelsRendered: false,
      filesWritten: false,
      workerStarted: false
    }),
    warnings: Object.freeze(warnings),
    nextAction: resourcePolicy.policy.admission === "pause_at_safe_boundary"
      ? "wait_for_resource_recheck" : "dispatch_to_platform_renderer"
  });
}

export function validateRenderWorkflowPlan(plan, expected = {}) {
  const reasons = [];
  if (!isRecord(plan) || plan.contractVersion !== RENDER_WORKFLOW_VERSION || plan.valid !== true) {
    return Object.freeze({ valid: false, reasons: Object.freeze(["Render workflow plan is invalid."]) });
  }
  if (isText(expected.jobId) && plan.jobId !== expected.jobId) reasons.push("Workflow job ID does not match.");
  if (isText(expected.sourceFingerprint) && plan.sourceFingerprint !== expected.sourceFingerprint) reasons.push("Workflow source fingerprint does not match.");
  if (!Array.isArray(plan.clips) || !plan.clips.length) reasons.push("Workflow must contain at least one clip.");
  if (plan.clips?.some(clip => !validateRenderPerformancePolicy(clip.performancePolicy).valid)) reasons.push("A clip has an invalid render performance policy.");
  if (plan.clips?.some(clip => !validateGpuRenderPolicy(clip.gpuAccelerationPolicy).valid)) reasons.push("A clip has an invalid GPU acceleration policy.");
  if (plan.clips?.some(clip => !validateCpuRenderPolicy(clip.cpuFallbackPolicy).valid)) reasons.push("A clip has an invalid CPU fallback policy.");
  if (plan.schedule?.maxConcurrentClips !== 1 || plan.schedule?.maxDecodeFramesInFlight !== 1) reasons.push("Workflow must remain serial.");
  if (plan.capabilities?.localOnly !== true || plan.capabilities?.networkRequired !== false ||
      plan.capabilities?.realtimePlaybackRequired !== false || plan.capabilities?.sourceModified !== false ||
      plan.capabilities?.pixelsRendered !== false || plan.capabilities?.filesWritten !== false ||
      plan.capabilities?.workerStarted !== false) reasons.push("Workflow must remain a local planning artifact without execution side effects.");
  const resources = validateRenderResourcePolicy(plan.resourcePolicy);
  if (!resources.valid) reasons.push(...resources.reasons);
  if (plan.executionState?.jobId !== plan.jobId ||
      plan.executionState?.sourceFingerprint !== plan.sourceFingerprint) reasons.push("Execution state identity does not match the workflow.");
  return Object.freeze({ valid: reasons.length === 0, reasons: Object.freeze([...new Set(reasons)]) });
}
