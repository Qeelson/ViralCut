// ViralCut background resource budget, Phase 12 Step 117.
// Adaptive advisory policy for reducing idle and background overhead.
export const BACKGROUND_RESOURCE_POLICY_VERSION = 1;
const record = v => v !== null && typeof v === "object" && !Array.isArray(v);
const oneOf = (v, xs) => xs.includes(v);

export function createBackgroundResourcePolicy({
  workloadType = "video_render",
  appState = "background",
  thermalState = "unknown",
  batteryState = "unknown",
  powerSaveMode = false,
  memoryPressure = "unknown",
  processingMode = "balanced",
  active = true
} = {}) {
  if (!oneOf(workloadType, ["video_render", "transcription", "media_analysis", "media_derivative"]) ||
      !oneOf(appState, ["foreground", "background", "screen_off"]) ||
      !oneOf(thermalState, ["nominal", "fair", "serious", "critical", "unknown"]) ||
      !oneOf(batteryState, ["charging", "discharging", "low", "critical", "unknown"]) ||
      !oneOf(memoryPressure, ["normal", "moderate", "high", "critical", "unknown"]) ||
      !oneOf(processingMode, ["low", "balanced", "high"]) ||
      typeof powerSaveMode !== "boolean" || typeof active !== "boolean") {
    throw new TypeError("Background resource observations are invalid.");
  }

  const constrained = thermalState === "serious" || thermalState === "critical" ||
    batteryState === "low" || batteryState === "critical" || powerSaveMode ||
    memoryPressure === "high" || memoryPressure === "critical";
  const severe = thermalState === "critical" || batteryState === "critical" ||
    memoryPressure === "critical";
  const background = appState !== "foreground";
  const paused = !active || severe;

  const profile = processingMode === "low" ? 1 : processingMode === "balanced" ? 2 : 3;
  const maxWorkerThreads = paused ? 0 : constrained ? 1 : background ? Math.min(profile, 2) : profile;
  return Object.freeze({
    policyVersion: BACKGROUND_RESOURCE_POLICY_VERSION,
    workloadType,
    disposition: paused ? "pause_at_safe_boundary" : constrained ? "throttle" : "continue",
    maxWorkerThreads,
    maxConcurrentJobs: paused ? 0 : 1,
    telemetryIntervalMs: background ? 30000 : 10000,
    idlePollIntervalMs: active ? (background ? 5000 : 2000) : 30000,
    checkpointIntervalMs: constrained ? 10000 : 20000,
    yieldIntervalMs: constrained ? 100 : background ? 50 : 25,
    previewPlayback: false,
    backgroundAnimations: false,
    speculativePrefetch: false,
    duplicateModelLoads: false,
    keepOnlyRequiredModelResident: true,
    releaseTemporaryBuffersAtWorkUnitBoundary: true,
    deferNonessentialIndexing: background,
    pauseAtSafeBoundary: paused,
    reason: !active ? "No active workload; release compute resources and use long idle polling." :
      severe ? "Critical resource pressure; pause safely and preserve the checkpoint." :
      constrained ? "Thermal, battery, power-saver, or memory pressure; throttle background work." :
      background ? "Background execution; disable previews and speculative work." :
      "Foreground execution; retain bounded resource use."
  });
}

export function validateBackgroundResourcePolicy(policy) {
  const reasons = [];
  if (!record(policy) || policy.policyVersion !== BACKGROUND_RESOURCE_POLICY_VERSION) reasons.push("Unsupported background resource policy.");
  if (!Number.isInteger(policy?.maxWorkerThreads) || policy.maxWorkerThreads < 0 || policy.maxWorkerThreads > 3 ||
      !Number.isInteger(policy?.maxConcurrentJobs) || policy.maxConcurrentJobs < 0 || policy.maxConcurrentJobs > 1) reasons.push("Background concurrency exceeds bounded limits.");
  if (![2000, 5000, 30000].includes(policy?.idlePollIntervalMs) ||
      ![10000, 30000].includes(policy?.telemetryIntervalMs) ||
      ![10000, 20000].includes(policy?.checkpointIntervalMs)) reasons.push("Background polling or checkpoint intervals are invalid.");
  if (policy?.previewPlayback !== false || policy?.backgroundAnimations !== false ||
      policy?.speculativePrefetch !== false || policy?.duplicateModelLoads !== false ||
      policy?.keepOnlyRequiredModelResident !== true) reasons.push("Nonessential background resource controls are invalid.");
  if (!oneOf(policy?.disposition, ["continue", "throttle", "pause_at_safe_boundary"])) reasons.push("Unknown background resource disposition.");
  return Object.freeze({ valid: reasons.length === 0, reasons });
}
