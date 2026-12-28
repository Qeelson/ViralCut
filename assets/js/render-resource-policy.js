// ViralCut resource-aware render scheduling, Phase 8 Step 75.
// Produces conservative per-stage admission/throttle decisions from explicit runtime telemetry.
// Browser hints are never treated as live free-memory or thermal measurements.

import { PROCESSING_MODES } from "./processing-modes.js";
import { createThermalWorkloadPolicy } from "./thermal-workload-policy.js";
import { createStorageManagementPolicy, evaluateStorageCheckpoint, validateStorageManagementPolicy } from "./storage-management-policy.js";
export const RENDER_RESOURCE_POLICY_VERSION = 1;
const isRecord = value => value !== null && typeof value === "object" && !Array.isArray(value);
const finite = value => Number.isFinite(value);
const positive = value => finite(value) && value > 0;
const oneOf = (value, values) => values.includes(value);
const unique = values => [...new Set(values)];

const profiles = Object.freeze({
  low: Object.freeze({ maxDecodeFramesInFlight: 1, maxAnalysisFrameLongSide: 640, checkpointIntervalMs: 1000, memoryReserveRatio: 0.3 }),
  balanced: Object.freeze({ maxDecodeFramesInFlight: 1, maxAnalysisFrameLongSide: 960, checkpointIntervalMs: 1500, memoryReserveRatio: 0.25 }),
  high: Object.freeze({ maxDecodeFramesInFlight: 1, maxAnalysisFrameLongSide: 1280, checkpointIntervalMs: 2000, memoryReserveRatio: 0.2 })
});

function result(status, reasons, policy = null, adjustments = []) {
  return Object.freeze({
    contractVersion: RENDER_RESOURCE_POLICY_VERSION,
    valid: status !== "invalid",
    status,
    reasons: Object.freeze(unique(reasons)),
    adjustments: Object.freeze(unique(adjustments)),
    policy
  });
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

export function createRenderResourcePolicy({
  processingMode = "balanced",
  telemetry = {},
  workload = {},
  platform = "unknown"
} = {}) {
  if (!Object.hasOwn(PROCESSING_MODES, processingMode)) {
    throw new RangeError("Processing mode must be low, balanced, or high.");
  }
  if (!isRecord(telemetry) || !isRecord(workload)) {
    throw new TypeError("Runtime telemetry and render workload must be objects.");
  }
  const base = profiles[processingMode];
  const reasons = [];
  const adjustments = [];
  const thermal = oneOf(telemetry.thermalState, ["nominal", "fair", "serious", "critical", "unknown"])
    ? telemetry.thermalState : "unknown";
  const thermalPolicy = createThermalWorkloadPolicy({ thermalState: thermal, supported: telemetry.thermalTelemetrySupported === true, processingMode, workload: "video_render" });
  const storagePolicy = createStorageManagementPolicy({ availableBytes: positive(telemetry.availableStorageBytes) ? telemetry.availableStorageBytes : null, estimatedOutputBytes: positive(workload.estimatedOutputBytes) ? workload.estimatedOutputBytes : null, estimatedTemporaryBytes: positive(workload.estimatedTemporaryBytes) ? workload.estimatedTemporaryBytes : null, estimatedModelBytes: positive(workload.estimatedModelBytes) ? workload.estimatedModelBytes : null, processingMode, platform });
  const battery = oneOf(telemetry.batteryState, ["charging", "discharging", "low", "critical", "unknown"])
    ? telemetry.batteryState : "unknown";
  const memoryAvailableBytes = positive(telemetry.availableMemoryBytes) ? telemetry.availableMemoryBytes : null;
  const storageAvailableBytes = positive(telemetry.availableStorageBytes) ? telemetry.availableStorageBytes : null;
  const estimatedPeakMemoryBytes = positive(workload.estimatedPeakMemoryBytes) ? workload.estimatedPeakMemoryBytes : null;
  const estimatedOutputBytes = positive(workload.estimatedOutputBytes) ? workload.estimatedOutputBytes : null;
  const sourceWidth = positive(workload.sourceWidth) ? workload.sourceWidth : null;
  const sourceHeight = positive(workload.sourceHeight) ? workload.sourceHeight : null;
  const sourceBitrateKbps = positive(workload.sourceBitrateKbps) ? workload.sourceBitrateKbps : null;
  const backgroundAllowed = telemetry.backgroundExecutionAllowed === true;
  const onBattery = battery === "discharging" || battery === "low" || battery === "critical";
  const criticalBattery = battery === "critical";
  const memoryKnown = memoryAvailableBytes !== null && estimatedPeakMemoryBytes !== null;
  const storageKnown = storageAvailableBytes !== null && estimatedOutputBytes !== null;

  let maxOutputLongSide = processingMode === "low" ? 720 : processingMode === "balanced" ? 1080 : 1920;
  let maxFrameRate = processingMode === "low" ? 24 : 30;
  let maxVideoBitrateKbps = processingMode === "low" ? 4000 : processingMode === "balanced" ? 8000 : 16000;
  let checkpointIntervalMs = base.checkpointIntervalMs;
  let shouldPause = false;
  let admission = "allow_with_limits";

  if (memoryKnown) {
    const required = estimatedPeakMemoryBytes * (1 + base.memoryReserveRatio);
    if (memoryAvailableBytes < required) {
      maxOutputLongSide = Math.min(maxOutputLongSide, 720);
      maxFrameRate = Math.min(maxFrameRate, 24);
      adjustments.push("reduced_output_profile_for_memory_pressure");
      reasons.push("Available memory is below the estimated peak plus the configured reserve.");
      if (memoryAvailableBytes < estimatedPeakMemoryBytes) shouldPause = true;
    }
  } else {
    adjustments.push("use_conservative_memory_profile");
    reasons.push("Live free memory or estimated peak memory is unavailable; device-memory hints are not a substitute.");
    maxOutputLongSide = Math.min(maxOutputLongSide, 1080);
  }

  if (storageKnown) {
    if (!storagePolicy.allowNewRender) {
      shouldPause = true;
      reasons.push("Insufficient verified free storage for output plus safety reserve.");
    }
  } else {
    adjustments.push("require_storage_preflight");
    reasons.push("Free storage or output-size estimate is unavailable; reserve space before rendering.");
  }

  if (thermalPolicy.action === "throttle") {
    maxOutputLongSide = Math.min(maxOutputLongSide, 720);
    maxFrameRate = Math.min(maxFrameRate, 24);
    checkpointIntervalMs = Math.min(checkpointIntervalMs, 1000);
    adjustments.push(thermal === "serious" ? "throttle_for_serious_thermal_state" : "cap_workload_for_fair_or_unknown_thermal_state");
    reasons.push(thermalPolicy.reason);
  }
  if (thermalPolicy.action === "pause_at_safe_boundary") {
    shouldPause = true;
    adjustments.push("pause_for_critical_thermal_state");
    reasons.push(thermalPolicy.reason);
  }
  if (criticalBattery) {
    shouldPause = true;
    adjustments.push("pause_for_critical_battery");
    reasons.push("Battery state is critical; pause at the next safe boundary.");
  } else if (onBattery) {
    maxOutputLongSide = Math.min(maxOutputLongSide, 1080);
    maxVideoBitrateKbps = Math.min(maxVideoBitrateKbps, 6000);
    adjustments.push("reduce_workload_on_battery");
  }
  if (thermal === "unknown") {
    adjustments.push("avoid_thermal_escalation");
    reasons.push("Thermal state is unknown; keep serial execution and avoid increasing workload.");
  }
  if (sourceWidth && sourceHeight && Math.max(sourceWidth, sourceHeight) > 3840) {
    maxOutputLongSide = Math.min(maxOutputLongSide, 1080);
    maxFrameRate = Math.min(maxFrameRate, 24);
    adjustments.push("limit_very_high_resolution_source");
  }
  if (sourceBitrateKbps && sourceBitrateKbps > 50000) {
    maxFrameRate = Math.min(maxFrameRate, 24);
    adjustments.push("limit_high_bitrate_source");
  }
  if (platform === "android" && telemetry.backgroundExecutionAllowed !== true) {
    reasons.push("Android background execution has not been confirmed by the native host.");
  }
  if (workload.requiresScreenOff === true && !backgroundAllowed) {
    shouldPause = true;
    adjustments.push("require_supported_background_worker");
    reasons.push("Screen-off processing requires a confirmed platform background worker.");
  }
  if (workload.estimatedDurationMs > 30 * 60 * 1000 && onBattery) {
    maxOutputLongSide = Math.min(maxOutputLongSide, 720);
    adjustments.push("conservative_long_job_on_battery");
  }
  if (shouldPause) admission = "pause_at_safe_boundary";
  const policy = Object.freeze({
    processingMode,
    maxConcurrentRenderItems: 1,
    maxDecodeFramesInFlight: 1,
    maxOutputLongSide,
    maxFrameRate,
    maxVideoBitrateKbps,
    checkpointIntervalMs,
    memoryReserveRatio: base.memoryReserveRatio,
    requireMemoryPreflight: true,
    requireStoragePreflight: true,
    requireThermalRecheck: true,
    thermalPolicy,
    storagePolicy,
    requireBatteryRecheck: true,
    requireAdapterCapabilityCheck: true,
    allowAutomaticResolutionReduction: false,
    resolutionChangeRequiresApproval: true,
    localOnly: true,
    networkRequired: false,
    realtimePlaybackRequired: false,
    admission,
    estimatedPeakMemoryBytes,
    estimatedOutputBytes,
    telemetryQuality: Object.freeze({
      memory: memoryKnown ? "runtime_measurement" : "unknown",
      storage: storageKnown ? "runtime_measurement" : "unknown",
      thermal: thermal === "unknown" ? "unknown" : "runtime_measurement",
      battery: battery === "unknown" ? "unknown" : "runtime_measurement"
    })
  });
  return result("ready", reasons, policy, adjustments);
}

export function evaluateRenderResourceCheckpoint({
  policy, telemetry = {}, workload = {}, timestampMs
} = {}) {
  if (!isRecord(policy) || policy.contractVersion !== RENDER_RESOURCE_POLICY_VERSION ||
      !isRecord(policy.policy) || !isRecord(telemetry) || !isRecord(workload) ||
      !finite(timestampMs) || timestampMs < 0) {
    return result("invalid", ["A valid resource policy, telemetry snapshot, workload, and timestamp are required."]);
  }
  const reasons = [];
  const adjustments = [];
  const current = policy.policy;
  let action = "continue";
  const thermal = oneOf(telemetry.thermalState, ["nominal", "fair", "serious", "critical", "unknown"])
    ? telemetry.thermalState : "unknown";
  const battery = oneOf(telemetry.batteryState, ["charging", "discharging", "low", "critical", "unknown"])
    ? telemetry.batteryState : "unknown";
  const thermalPolicy = createThermalWorkloadPolicy({ thermalState: thermal, supported: telemetry.thermalTelemetrySupported === true, processingMode: current.processingMode, workload: "video_render" });
  if (thermalPolicy.action === "pause_at_safe_boundary" || battery === "critical") {
    action = "pause_at_safe_boundary";
    reasons.push(thermal === "critical" ? "Critical thermal state detected." : "Critical battery state detected.");
  } else if (thermalPolicy.action === "throttle") {
    action = "throttle";
    adjustments.push("reduce_output_profile_or_pause");
    reasons.push(thermalPolicy.reason);
  }
  if (positive(telemetry.availableMemoryBytes) && positive(workload.estimatedPeakMemoryBytes)) {
    const required = workload.estimatedPeakMemoryBytes * (1 + current.memoryReserveRatio);
    if (telemetry.availableMemoryBytes < workload.estimatedPeakMemoryBytes) {
      action = "pause_at_safe_boundary";
      reasons.push("Available memory has fallen below estimated peak memory.");
    } else if (telemetry.availableMemoryBytes < required && action === "continue") {
      action = "throttle";
      adjustments.push("reduce_memory_pressure");
    }
  } else {
    reasons.push("Live memory telemetry is missing; do not increase workload.");
  }
  const storageCheckpoint = evaluateStorageCheckpoint(current.storagePolicy, {
    availableBytes: positive(telemetry.availableStorageBytes) ? telemetry.availableStorageBytes : null,
    remainingOutputBytes: positive(workload.remainingOutputBytes) ? workload.remainingOutputBytes : null,
    remainingTemporaryBytes: positive(workload.remainingTemporaryBytes) ? workload.remainingTemporaryBytes : null
  });
  if (!storageCheckpoint.valid || storageCheckpoint.action === "pause_at_safe_boundary") {
    action = "pause_at_safe_boundary";
    reasons.push(...storageCheckpoint.reasons);
  } else if (storageCheckpoint.action === "recheck_before_write") {
    reasons.push(...storageCheckpoint.reasons);
  }
  if (telemetry.backgroundExecutionAllowed === false && workload.requiresScreenOff === true) {
    action = "pause_at_safe_boundary";
    reasons.push("Platform background execution is unavailable for this job.");
  }
  if (current.maxConcurrentRenderItems !== 1 || current.maxDecodeFramesInFlight !== 1) {
    return result("invalid", ["Render concurrency must remain serial in this release."]);
  }
  if (action === "throttle") adjustments.push("retain_serial_scheduling");
  return Object.freeze({
    contractVersion: RENDER_RESOURCE_POLICY_VERSION,
    valid: true,
    status: action === "pause_at_safe_boundary" ? "pause_required" : action === "throttle" ? "throttle_required" : "continue",
    action,
    timestampMs,
    reasons: Object.freeze(unique(reasons)),
    adjustments: Object.freeze(unique(adjustments)),
    nextPolicy: Object.freeze({
      ...current,
      admission: action === "pause_at_safe_boundary" ? "pause_at_safe_boundary" : current.admission,
      maxConcurrentRenderItems: 1,
      maxDecodeFramesInFlight: 1
    })
  });
}

export function validateRenderResourcePolicy(policy) {
  if (!isRecord(policy) || policy.contractVersion !== RENDER_RESOURCE_POLICY_VERSION ||
      policy.valid !== true || !isRecord(policy.policy)) {
    return Object.freeze({ valid: false, reasons: Object.freeze(["Resource policy is invalid."]) });
  }
  const value = policy.policy;
  const reasons = [];
  const storageValidation = validateStorageManagementPolicy(value.storagePolicy);
  if (!storageValidation.valid) reasons.push(...storageValidation.reasons);
  if (!Object.hasOwn(PROCESSING_MODES, value.processingMode) ||
      value.maxConcurrentRenderItems !== 1 || value.maxDecodeFramesInFlight !== 1 ||
      !positive(value.maxOutputLongSide) || !positive(value.maxFrameRate) ||
      !positive(value.maxVideoBitrateKbps) || !positive(value.checkpointIntervalMs) ||
      !oneOf(value.admission, ["allow_with_limits", "pause_at_safe_boundary"]) ||
      value.localOnly !== true || value.networkRequired !== false ||
      value.realtimePlaybackRequired !== false || value.allowAutomaticResolutionReduction !== false ||
      value.resolutionChangeRequiresApproval !== true) {
    reasons.push("Resource policy exceeds the supported serial, local-only, approval-gated limits.");
  }
  return Object.freeze({ valid: reasons.length === 0, reasons: Object.freeze(unique(reasons)) });
}
