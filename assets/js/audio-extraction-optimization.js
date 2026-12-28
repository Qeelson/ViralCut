// ViralCut bounded audio extraction execution policy, Phase 12 Step 112.
// Produces resource limits for native adapters; it does not decode media itself.
export const AUDIO_EXTRACTION_POLICY_VERSION = 1;
const positiveInt = value => Number.isInteger(value) && value > 0;

export function createAudioExtractionPolicy({ sampleRateHz = 48000, channelCount = 2, memoryBudgetBytes = 8 * 1024 * 1024, maxPcmBlockBytes = 2 * 1024 * 1024 } = {}) {
  if (!positiveInt(sampleRateHz) || sampleRateHz > 384000) throw new RangeError("Audio sample rate must be between 1 and 384000 Hz.");
  if (!positiveInt(channelCount) || channelCount > 32) throw new RangeError("Audio channel count must be between 1 and 32.");
  if (!positiveInt(memoryBudgetBytes) || memoryBudgetBytes < 1024 * 1024) throw new RangeError("Audio extraction memory budget must be at least 1 MiB.");
  if (!positiveInt(maxPcmBlockBytes)) throw new RangeError("Maximum PCM block size must be a positive integer.");

  const bytesPerFrame = channelCount * 4;
  const workspaceBudget = Math.max(256 * 1024, Math.floor(memoryBudgetBytes * 0.5));
  const blockLimit = Math.min(maxPcmBlockBytes, workspaceBudget);
  const framesPerBlock = Math.max(256, Math.floor(blockLimit / bytesPerFrame));
  const pcmBlockBytes = framesPerBlock * bytesPerFrame;
  const packetQueueBytes = Math.min(512 * 1024, Math.floor(memoryBudgetBytes * 0.2));
  const decoderQueueDepth = 2;
  const estimatedWorkingSetBytes = pcmBlockBytes + packetQueueBytes + (256 * 1024);
  if (estimatedWorkingSetBytes > memoryBudgetBytes) throw new RangeError("The requested audio workspace cannot fit the supplied memory budget.");

  return Object.freeze({
    policyVersion: AUDIO_EXTRACTION_POLICY_VERSION,
    sampleRateHz, channelCount, memoryBudgetBytes, bytesPerFrame,
    framesPerBlock, pcmBlockDurationMs: Math.max(1, Math.round(framesPerBlock * 1000 / sampleRateHz)),
    pcmBlockBytes, packetQueueBytes, decoderQueueDepth, maxConcurrentDecoders: 1,
    incrementalOutputWrites: true, flushAfterBlocks: 4, reuseDecodeWorkspace: true,
    avoidFullDurationPcmBuffer: true, estimatedWorkingSetBytes
  });
}

export function validateAudioExtractionPolicy(policy) {
  const reasons = [];
  if (!policy || policy.policyVersion !== AUDIO_EXTRACTION_POLICY_VERSION) reasons.push("Unsupported audio extraction policy.");
  if (!positiveInt(policy?.framesPerBlock) || !positiveInt(policy?.pcmBlockBytes)) reasons.push("PCM block limits are invalid.");
  if (!positiveInt(policy?.memoryBudgetBytes) || policy?.estimatedWorkingSetBytes > policy?.memoryBudgetBytes) reasons.push("Estimated audio working set exceeds its memory budget.");
  if (policy?.maxConcurrentDecoders !== 1 || policy?.decoderQueueDepth > 2) reasons.push("Audio decoder concurrency or queue depth is not bounded.");
  if (policy?.incrementalOutputWrites !== true || policy?.avoidFullDurationPcmBuffer !== true) reasons.push("Audio output must be streamed incrementally without buffering the full recording.");
  return Object.freeze({ valid: reasons.length === 0, reasons });
}
