// ViralCut render throughput and memory policy, Phase 12 Step 114.
// Supplies bounded frame-batch guidance to platform renderers; performs no encoding.
export const RENDER_PERFORMANCE_POLICY_VERSION = 1;
const record = v => v !== null && typeof v === "object" && !Array.isArray(v);
const positive = v => Number.isFinite(v) && v > 0;
const integer = v => Number.isInteger(v) && v > 0;

export function createRenderPerformancePolicy({ width, height, frameRate = 30, durationMs, memoryBudgetBytes = 64 * 1024 * 1024, processingMode = "balanced", hasCaptions = false, layerCount = 1 } = {}) {
  if (!integer(width) || !integer(height) || !positive(frameRate) || frameRate > 120 || !positive(durationMs)) throw new RangeError("Valid output dimensions, frame rate, and duration are required.");
  if (!integer(memoryBudgetBytes) || memoryBudgetBytes < 4 * 1024 * 1024) throw new RangeError("Render memory budget must be at least 4 MiB.");
  if (!["low", "balanced", "high"].includes(processingMode)) throw new RangeError("Unsupported processing mode.");
  if (!integer(layerCount) || layerCount > 32) throw new RangeError("Render layer count must be between 1 and 32.");

  const bytesPerFrame = width * height * 4;
  const reserve = Math.max(2 * 1024 * 1024, Math.floor(memoryBudgetBytes * 0.2));
  const workspace = memoryBudgetBytes - reserve;
  const framesInFlight = Math.max(1, Math.min(3, Math.floor(workspace / Math.max(bytesPerFrame, 1))));
  const batchFrames = Math.max(1, Math.min(processingMode === "low" ? 1 : 2, framesInFlight));
  const targetChunkMs = processingMode === "low" ? 250 : processingMode === "balanced" ? 500 : 750;
  const framesPerChunk = Math.max(1, Math.min(30, Math.round(frameRate * targetChunkMs / 1000)));
  return Object.freeze({
    policyVersion: RENDER_PERFORMANCE_POLICY_VERSION,
    width, height, frameRate, durationMs, memoryBudgetBytes,
    estimatedFrameBytes: bytesPerFrame,
    memoryReserveBytes: reserve,
    maxFramesInFlight: Math.min(framesInFlight, 2),
    maxBatchFrames: batchFrames,
    framesPerChunk,
    chunkDurationMs: Math.round(framesPerChunk * 1000 / frameRate),
    maxConcurrentClips: 1,
    reuseFrameBuffers: true,
    reuseCompositingSurfaces: true,
    compositeOnlyDirtyLayers: true,
    precomputeStaticCaptionLayout: hasCaptions,
    cacheStaticOverlays: true,
    streamEncodedPacketsToMuxer: true,
    avoidFullClipFrameBuffer: true,
    releaseChunkResourcesAtBoundary: true,
    layerCount,
    estimatedPeakWorkspaceBytes: reserve + bytesPerFrame * Math.min(framesInFlight, 2)
  });
}

export function validateRenderPerformancePolicy(policy) {
  const reasons = [];
  if (!record(policy) || policy.policyVersion !== RENDER_PERFORMANCE_POLICY_VERSION) reasons.push("Unsupported render performance policy.");
  if (!integer(policy?.maxFramesInFlight) || policy.maxFramesInFlight > 2 || !integer(policy?.maxBatchFrames) || policy.maxBatchFrames > 2) reasons.push("Render frame concurrency is outside bounded limits.");
  if (!integer(policy?.framesPerChunk) || policy.framesPerChunk > 30) reasons.push("Render chunk size is invalid.");
  if (policy?.maxConcurrentClips !== 1 || policy?.avoidFullClipFrameBuffer !== true || policy?.streamEncodedPacketsToMuxer !== true) reasons.push("Render execution must remain serial and stream output incrementally.");
  if (!positive(policy?.estimatedPeakWorkspaceBytes) || policy?.estimatedPeakWorkspaceBytes > policy?.memoryBudgetBytes) reasons.push("Estimated render workspace exceeds its memory budget.");
  return Object.freeze({ valid: reasons.length === 0, reasons });
}
