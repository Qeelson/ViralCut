// ViralCut processing modes, Phase 3 Step 24.
// These are user-selected workload preferences, not hardware capability claims.
export const PROCESSING_MODES = Object.freeze({
  low: Object.freeze({
    id: "low",
    label: "Low-resource",
    description: "Prioritises lower memory use, smaller analysis batches, and reduced device load.",
    analysisFrameLongSide: 640,
    analysisFramesPerBatch: 2,
    inferenceConcurrency: 1,
    renderConcurrency: 1,
    preferCompactModels: true,
    allowParallelStages: false,
    notes: ["May take longer.", "Uses smaller analysis inputs where supported.", "Does not guarantee a device will avoid heat, battery drain, or memory limits."]
  }),
  balanced: Object.freeze({
    id: "balanced",
    label: "Balanced",
    description: "A conservative middle ground between processing throughput and resource use.",
    analysisFrameLongSide: 960,
    analysisFramesPerBatch: 4,
    inferenceConcurrency: 1,
    renderConcurrency: 1,
    preferCompactModels: false,
    allowParallelStages: false,
    notes: ["Default mode.", "Actual speed and resource use depend on the device, media, and selected models."]
  }),
  high: Object.freeze({
    id: "high",
    label: "High-performance",
    description: "Allows larger analysis inputs and more work per batch when the future engine supports it.",
    analysisFrameLongSide: 1280,
    analysisFramesPerBatch: 6,
    inferenceConcurrency: 2,
    renderConcurrency: 1,
    preferCompactModels: false,
    allowParallelStages: false,
    notes: ["Can use more memory, battery, and heat budget.", "The engine must still enforce live resource limits and may reduce concurrency or resolution."]
  })
});

export function getProcessingMode(modeId = "balanced") {
  const mode = PROCESSING_MODES[modeId] || PROCESSING_MODES.balanced;
  return Object.freeze({ ...mode, notes: [...mode.notes] });
}

export function readSavedProcessingMode(storage = globalThis.localStorage) {
  try {
    const settings = JSON.parse(storage?.getItem("viralcut-app-settings-v1") || "{}");
    return PROCESSING_MODES[settings.processingMode] ? settings.processingMode : "balanced";
  } catch {
    return "balanced";
  }
}

export function resolveProcessingMode({ requestedMode, deviceProfile } = {}) {
  const mode = getProcessingMode(requestedMode || "balanced");
  return Object.freeze({
    ...mode,
    selectedBy: requestedMode && PROCESSING_MODES[requestedMode] ? "user" : "default",
    profileUsedForSelection: false,
    deviceProfileId: deviceProfile?.profileId || null,
    requiresRuntimeGuardrails: true,
    workloadApproved: false,
    runtimePolicy: "Engine must re-check memory, storage, thermal state, media dimensions, and adapter support before each expensive stage."
  });
}
