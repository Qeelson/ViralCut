// ViralCut bounded video decode policy, Phase 12 Step 113.
// Native decoders must honor these limits; this module does not decode frames.
export const VIDEO_DECODE_POLICY_VERSION = 1;
const positiveInt = value => Number.isInteger(value) && value > 0;

export function createVideoDecodePolicy({ sourceWidth, sourceHeight, outputWidth, outputHeight, memoryBudgetBytes = 32 * 1024 * 1024, maxFrameBufferBytes = 16 * 1024 * 1024 } = {}) {
  if (!positiveInt(sourceWidth) || !positiveInt(sourceHeight)) throw new RangeError("Source video dimensions must be positive integers.");
  if (outputWidth != null && !positiveInt(outputWidth)) throw new RangeError("Output width must be a positive integer.");
  if (outputHeight != null && !positiveInt(outputHeight)) throw new RangeError("Output height must be a positive integer.");
  if (!positiveInt(memoryBudgetBytes) || memoryBudgetBytes < 2 * 1024 * 1024) throw new RangeError("Video decode memory budget must be at least 2 MiB.");
  if (!positiveInt(maxFrameBufferBytes)) throw new RangeError("Maximum frame buffer size must be positive.");

  const targetWidth = Math.min(sourceWidth, outputWidth ?? sourceWidth);
  const targetHeight = Math.min(sourceHeight, outputHeight ?? sourceHeight);
  const scale = Math.min(1, Math.sqrt(maxFrameBufferBytes / (targetWidth * targetHeight * 4)));
  const decodeWidth = Math.max(2, Math.floor(targetWidth * scale / 2) * 2);
  const decodeHeight = Math.max(2, Math.floor(targetHeight * scale / 2) * 2);
  const frameBufferBytes = decodeWidth * decodeHeight * 4;
  const queueBytes = Math.min(2 * 1024 * 1024, Math.floor(memoryBudgetBytes * 0.15));
  const fixedOverheadBytes = 512 * 1024;
  const estimatedWorkingSetBytes = frameBufferBytes * 2 + queueBytes + fixedOverheadBytes;
  if (estimatedWorkingSetBytes > memoryBudgetBytes) throw new RangeError("Video decode buffers exceed the supplied memory budget.");

  return Object.freeze({
    policyVersion: VIDEO_DECODE_POLICY_VERSION,
    memoryBudgetBytes,
    decodeWidth,
    decodeHeight,
    frameBufferBytes,
    queueBytes,
    decoderQueueDepth: 2,
    maxConcurrentDecoders: 1,
    maxRetainedFrames: 2,
    decodeOnlyToRequestedTimestamp: true,
    seekFromRandomAccessPoint: true,
    discardNonTargetFramesImmediately: true,
    reuseFrameBuffers: true,
    preferHardwareWhenSupported: true,
    allowSoftwareFallback: true,
    estimatedWorkingSetBytes
  });
}

export function validateVideoDecodePolicy(policy) {
  const reasons = [];
  if (!policy || policy.policyVersion !== VIDEO_DECODE_POLICY_VERSION) reasons.push("Unsupported video decode policy.");
  if (!positiveInt(policy?.decodeWidth) || !positiveInt(policy?.decodeHeight) || !positiveInt(policy?.frameBufferBytes)) reasons.push("Decoded frame dimensions or buffer size are invalid.");
  if (!positiveInt(policy?.memoryBudgetBytes) || policy?.estimatedWorkingSetBytes > policy?.memoryBudgetBytes) reasons.push("Estimated video decode working set exceeds its memory budget.");
  if (policy?.maxConcurrentDecoders !== 1 || policy?.maxRetainedFrames > 2 || policy?.decoderQueueDepth > 2) reasons.push("Video decoder concurrency, retained frames, or queue depth is unbounded.");
  if (policy?.decodeOnlyToRequestedTimestamp !== true || policy?.discardNonTargetFramesImmediately !== true) reasons.push("Decoder must stop after requested frames and discard intermediate frames.");
  return Object.freeze({ valid: reasons.length === 0, reasons });
}
