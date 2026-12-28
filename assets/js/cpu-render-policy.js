// ViralCut CPU renderer fallback policy, Phase 12 Step 116.
// Produces bounded scheduling guidance; the native renderer must enforce it.
export const CPU_RENDER_POLICY_VERSION = 1;
const record = v => v !== null && typeof v === "object" && !Array.isArray(v);
const positive = v => Number.isFinite(v) && v > 0;
const integer = v => Number.isInteger(v) && v > 0;

export function createCpuRenderPolicy({ width, height, frameRate = 30, memoryBudgetBytes = 64 * 1024 * 1024, logicalCores = 2, processingMode = "balanced", layerCount = 1, gpuUnavailable = true } = {}) {
  if (!integer(width) || !integer(height) || !positive(frameRate) || frameRate > 120) throw new RangeError("Valid CPU render dimensions and frame rate are required.");
  if (!integer(memoryBudgetBytes) || memoryBudgetBytes < 4 * 1024 * 1024) throw new RangeError("CPU render memory budget must be at least 4 MiB.");
  if (!integer(logicalCores) || logicalCores > 256) throw new RangeError("Logical core count is invalid.");
  if (!["low", "balanced", "high"].includes(processingMode)) throw new RangeError("Unsupported CPU processing mode.");
  if (!integer(layerCount) || layerCount > 32 || typeof gpuUnavailable !== "boolean") throw new RangeError("CPU render workload details are invalid.");

  const reserveBytes = Math.max(2 * 1024 * 1024, Math.floor(memoryBudgetBytes * 0.2));
  const availableBytes = memoryBudgetBytes - reserveBytes;
  const bytesPerFrame = width * height * 4;
  const maxFrameBuffers = Math.max(1, Math.min(2, Math.floor(availableBytes / bytesPerFrame)));
  const reservedCores = logicalCores > 2 ? 1 : 0;
  const requestedThreads = processingMode === "low" ? 1 : processingMode === "balanced" ? 2 : 4;
  const workerThreads = Math.max(1, Math.min(requestedThreads, logicalCores - reservedCores, 4));
  const targetSliceMs = processingMode === "low" ? 40 : processingMode === "balanced" ? 60 : 80;
  const rowsPerSlice = Math.max(1, Math.min(height, Math.floor(height * targetSliceMs / 100)));
  return Object.freeze({
    policyVersion: CPU_RENDER_POLICY_VERSION,
    backend: "cpu",
    gpuUnavailable,
    workerThreads,
    reservedCores,
    maxConcurrentClips: 1,
    maxFrameBuffers,
    frameBufferBytes: bytesPerFrame,
    memoryReserveBytes: reserveBytes,
    memoryBudgetBytes,
    estimatedWorkspaceBytes: reserveBytes + bytesPerFrame * maxFrameBuffers,
    rowsPerSlice,
    targetSliceMs,
    yieldBetweenSlices: true,
    checkCancellationBetweenSlices: true,
    reuseFrameBuffers: true,
    reuseIntermediateBuffers: true,
    avoidUnnecessaryColorConversions: true,
    vectorizeWhenRuntimeSupports: true,
    parallelizeIndependentRowsOnly: workerThreads > 1,
    preserveFrameOrder: true,
    preservePresentationTimestamps: true,
    releaseBuffersAtClipBoundary: true,
    layerCount
  });
}

export function validateCpuRenderPolicy(policy) {
  const reasons = [];
  if (!record(policy) || policy.policyVersion !== CPU_RENDER_POLICY_VERSION || policy.backend !== "cpu") reasons.push("Unsupported CPU render policy.");
  if (!integer(policy?.workerThreads) || policy.workerThreads > 4 || !integer(policy?.maxFrameBuffers) || policy.maxFrameBuffers > 2) reasons.push("CPU concurrency or frame-buffer limits are invalid.");
  if (!integer(policy?.rowsPerSlice) || !positive(policy?.targetSliceMs)) reasons.push("CPU work-slice limits are invalid.");
  if (policy?.maxConcurrentClips !== 1 || policy?.yieldBetweenSlices !== true ||
      policy?.checkCancellationBetweenSlices !== true || policy?.preserveFrameOrder !== true ||
      policy?.preservePresentationTimestamps !== true) reasons.push("CPU renderer must yield, support cancellation, and preserve output timing.");
  if (!positive(policy?.estimatedWorkspaceBytes) || policy.estimatedWorkspaceBytes > policy?.memoryBudgetBytes) reasons.push("CPU render workspace exceeds its memory budget.");
  return Object.freeze({ valid: reasons.length === 0, reasons });
}
