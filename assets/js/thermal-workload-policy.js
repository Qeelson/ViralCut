// ViralCut thermal-aware workload policy, Phase 12 Step 119.
// Consumes explicit native thermal observations; unknown is never treated as cool.
export const THERMAL_WORKLOAD_POLICY_VERSION = 1;
const record = v => v !== null && typeof v === "object" && !Array.isArray(v);
const levels = ["nominal", "fair", "serious", "critical", "unknown"];

export function createThermalWorkloadPolicy({ thermalState = "unknown", supported = false, processingMode = "balanced", workload = "video_render" } = {}) {
  if (!levels.includes(thermalState) || typeof supported !== "boolean" ||
      !["low", "balanced", "high"].includes(processingMode) ||
      !["video_render", "transcription", "media_analysis", "media_derivative"].includes(workload)) {
    throw new TypeError("Thermal workload observations are invalid.");
  }
  const observed = supported ? thermalState : "unknown";
  const action = observed === "critical" ? "pause_at_safe_boundary" :
    observed === "serious" ? "throttle" : "continue_with_limits";
  const constrained = ["fair", "serious", "critical", "unknown"].includes(observed);
  const profileCeiling = observed === "serious" || observed === "critical" ? "low" :
    observed === "fair" ? "balanced" : processingMode;
  return Object.freeze({
    policyVersion: THERMAL_WORKLOAD_POLICY_VERSION,
    telemetrySupported: supported,
    thermalState: observed,
    action,
    recommendedProcessingMode: profileCeiling,
    maxConcurrentHeavyTasks: constrained ? 1 : processingMode === "high" ? 2 : 1,
    maxDecodeFramesInFlight: 1,
    reduceAnalysisResolution: observed === "serious" || observed === "critical",
    reduceBatchSize: constrained,
    disableOptionalPreview: constrained,
    checkpointBeforeNextWorkUnit: observed === "serious" || observed === "critical",
    recheckBeforeNextWorkUnit: true,
    neverChangeActiveEncoderConfiguration: true,
    reason: !supported ? "Thermal telemetry is unavailable; retain conservative limits and do not increase workload." :
      observed === "critical" ? "Critical thermal state; pause at the next safe checkpoint." :
      observed === "serious" ? "Serious thermal state; reduce workload before the next work unit." :
      observed === "fair" ? "Fair thermal state; cap concurrency and batch size." :
      "No thermal restriction reported by the platform."
  });
}

export function validateThermalWorkloadPolicy(policy) {
  const reasons = [];
  if (!record(policy) || policy.policyVersion !== THERMAL_WORKLOAD_POLICY_VERSION) reasons.push("Unsupported thermal workload policy.");
  if (!["continue_with_limits", "throttle", "pause_at_safe_boundary"].includes(policy?.action)) reasons.push("Unknown thermal action.");
  if (!["low", "balanced", "high"].includes(policy?.recommendedProcessingMode)) reasons.push("Unknown thermal processing-mode ceiling.");
  if (policy?.maxDecodeFramesInFlight !== 1 || policy?.recheckBeforeNextWorkUnit !== true ||
      policy?.neverChangeActiveEncoderConfiguration !== true) reasons.push("Thermal policy must use bounded decode, rechecks, and safe encoder boundaries.");
  return Object.freeze({ valid: reasons.length === 0, reasons });
}
