// ViralCut long-audio chunk planning contract, Phase 4 Step 32.
// Plans timestamp-mapped speech chunks; actual audio slicing is implemented by native adapters.
export const AUDIO_CHUNKING_VERSION = 1;
const isRecord = value => value !== null && typeof value === "object" && !Array.isArray(value);
const isText = value => typeof value === "string" && value.trim().length > 0;
const finite = value => Number.isFinite(value);
const positive = value => finite(value) && value > 0;
const nonNegative = value => finite(value) && value >= 0;

export function createAudioChunkPlan({ jobId, requestId, audioArtifactReference, sourceStartTimeMs, durationMs, sampleRateHz = 16000, channels = 1, chunkDurationMs = 30000, overlapMs = 1500, maxChunks = 20000 } = {}) {
  if (![jobId, requestId, audioArtifactReference].every(isText)) throw new TypeError("jobId, requestId, and verified audio artifact reference are required.");
  if (!finite(sourceStartTimeMs)) throw new RangeError("A finite source-relative audio start timestamp is required.");
  if (!positive(durationMs)) throw new RangeError("Audio duration must be positive.");
  if (!Number.isInteger(sampleRateHz) || sampleRateHz < 8000 || sampleRateHz > 192000) throw new RangeError("Audio sample rate must be between 8000 and 192000 Hz.");
  if (!Number.isInteger(channels) || channels < 1 || channels > 8) throw new RangeError("Audio channel count must be between 1 and 8.");
  if (!Number.isInteger(chunkDurationMs) || chunkDurationMs < 5000 || chunkDurationMs > 120000) throw new RangeError("Chunk duration must be between 5 and 120 seconds.");
  if (!Number.isInteger(overlapMs) || overlapMs < 0 || overlapMs > Math.floor(chunkDurationMs / 4)) throw new RangeError("Chunk overlap must be at most one quarter of the chunk duration.");
  if (!Number.isInteger(maxChunks) || maxChunks < 1 || maxChunks > 50000) throw new RangeError("maxChunks must be between 1 and 50000.");
  const strideMs = chunkDurationMs - overlapMs;
  const chunks = [];
  for (let startMs = 0; startMs < durationMs; startMs += strideMs) {
    if (chunks.length >= maxChunks) throw new RangeError("Audio exceeds the configured maximum chunk count.");
    const endMs = Math.min(durationMs, startMs + chunkDurationMs);
    chunks.push(Object.freeze({
      chunkId: "audio-chunk-" + chunks.length,
      sequence: chunks.length,
      localStartMs: startMs,
      localEndMs: endMs,
      sourceStartMs: sourceStartTimeMs + startMs,
      sourceEndMs: sourceStartTimeMs + endMs,
      durationMs: endMs - startMs,
      overlapWithPreviousMs: chunks.length ? Math.max(0, chunks[chunks.length - 1].localEndMs - startMs) : 0,
      sampleStart: Math.round(startMs * sampleRateHz / 1000),
      sampleEnd: Math.round(endMs * sampleRateHz / 1000)
    }));
    if (endMs === durationMs) break;
  }
  return Object.freeze({
    contractVersion: AUDIO_CHUNKING_VERSION,
    jobId,
    requestId,
    audioArtifactReference,
    audio: Object.freeze({ sourceStartTimeMs, durationMs, sampleRateHz, channels }),
    chunking: Object.freeze({ chunkDurationMs, overlapMs, strideMs, boundaryPolicy: "sample-aligned", preserveSourceTimeline: true, overlapRequiredForBoundaryContext: overlapMs > 0 }),
    chunks: Object.freeze(chunks),
    execution: Object.freeze({ localOnly: true, networkRequired: false, boundedChunkProcessing: true, sourceArtifactMustRemainUnmodified: true })
  });
}

export function validateAudioChunkCapabilities(capabilities) {
  if (!isRecord(capabilities)) return { supported: false, reasons: ["Audio chunking capability report is invalid."] };
  const reasons = [];
  if (capabilities.localProcessing !== true) reasons.push("Adapter does not confirm local processing.");
  if (capabilities.sampleAccurateSlicing !== true) reasons.push("Adapter cannot slice audio on sample boundaries.");
  if (capabilities.sourceTimestampMapping !== true) reasons.push("Adapter cannot map chunks to source timestamps.");
  if (capabilities.incrementalArtifactWriting !== true) reasons.push("Adapter cannot write chunks incrementally.");
  if (capabilities.realtimePlaybackRequired === true) reasons.push("Chunking cannot depend on real-time playback.");
  return Object.freeze({ supported: reasons.length === 0, reasons });
}

export function validateAudioChunkResult(result, plan) {
  if (!isRecord(result) || !isRecord(plan)) return { valid: false, reasons: ["Chunk result or plan is invalid."] };
  const reasons = [];
  if (result.contractVersion !== AUDIO_CHUNKING_VERSION || result.jobId !== plan.jobId || result.requestId !== plan.requestId) reasons.push("Chunk result identifiers or contract version do not match.");
  if (result.status !== "completed") reasons.push("Audio chunking has not completed successfully.");
  if (result.sourceArtifactReference !== plan.audioArtifactReference) reasons.push("Chunks were not derived from the planned audio artifact.");
  if (result.sourceArtifactModified === true) reasons.push("The source audio artifact must remain unchanged.");
  if (!Array.isArray(result.chunks) || result.chunks.length !== plan.chunks.length) reasons.push("Chunk inventory is incomplete or has unexpected entries.");
  else {
    const expected = new Map(plan.chunks.map(chunk => [chunk.chunkId, chunk]));
    const seen = new Set();
    for (const chunk of result.chunks) {
      const target = expected.get(chunk?.chunkId);
      if (!target || seen.has(chunk.chunkId)) { reasons.push("Chunk inventory contains an unknown or duplicate chunk."); continue; }
      seen.add(chunk.chunkId);
      if (!isText(chunk.artifactReference)) reasons.push("A chunk is missing its local artifact reference.");
      if (!finite(chunk.sourceStartMs) || Math.abs(chunk.sourceStartMs - target.sourceStartMs) > 1) reasons.push("A chunk has an incorrect source start timestamp.");
      if (!finite(chunk.sourceEndMs) || Math.abs(chunk.sourceEndMs - target.sourceEndMs) > 1) reasons.push("A chunk has an incorrect source end timestamp.");
      if (!positive(chunk.durationMs) || Math.abs(chunk.durationMs - target.durationMs) > 1) reasons.push("A chunk has an incorrect duration.");
      if (chunk.sampleRateHz !== plan.audio.sampleRateHz || chunk.channels !== plan.audio.channels) reasons.push("A chunk's audio format differs from the source derivative.");
      if (chunk.boundaryClickCheck !== "passed" && chunk.boundaryClickCheck !== "not_applicable") reasons.push("A chunk boundary integrity check is missing or failed.");
    }
  }
  if (result.timelineMappingPreserved !== true) reasons.push("Chunk-to-source timeline mapping was not confirmed.");
  return Object.freeze({ valid: reasons.length === 0, reasons: [...new Set(reasons)] });
}
