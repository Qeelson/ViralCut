// ViralCut source timestamp preservation contract, Phase 4 Step 33.
// Maps extracted audio/chunk-local times back to the original media timeline; no media is decoded here.
export const TIMESTAMP_PRESERVATION_VERSION = 1;
const isRecord = value => value !== null && typeof value === "object" && !Array.isArray(value);
const isText = value => typeof value === "string" && value.trim().length > 0;
const finite = value => Number.isFinite(value);
const nonNegative = value => finite(value) && value >= 0;
const positive = value => finite(value) && value > 0;

export function createTimestampMapPlan({
  jobId, requestId, sourceReference, sourceStartTimeMs = 0,
  sourceDurationMs, audioSampleRateHz, chunkManifestReference = null,
  timestampBasis = "presentation_time"
} = {}) {
  if (!isText(jobId) || !isText(requestId) || !isText(sourceReference)) {
    throw new TypeError("jobId, requestId, and durable sourceReference are required.");
  }
  if (!finite(sourceStartTimeMs)) throw new RangeError("sourceStartTimeMs must be finite.");
  if (!positive(sourceDurationMs)) throw new RangeError("sourceDurationMs must be positive.");
  if (!Number.isInteger(audioSampleRateHz) || audioSampleRateHz <= 0) throw new RangeError("audioSampleRateHz must be a positive integer.");
  if (chunkManifestReference !== null && !isText(chunkManifestReference)) throw new TypeError("chunkManifestReference must be a non-empty reference or null.");
  if (!["presentation_time", "stream_time"].includes(timestampBasis)) throw new RangeError("Unsupported timestamp basis.");
  return Object.freeze({
    contractVersion: TIMESTAMP_PRESERVATION_VERSION,
    jobId, requestId, sourceReference, sourceStartTimeMs, sourceDurationMs,
    audioSampleRateHz, chunkManifestReference, timestampBasis,
    mapping: Object.freeze({
      sourceTimelineIsCanonical: true,
      chunkTimesAreRelativeToChunk: true,
      includeSourceStartOffset: true,
      sampleIndexIsFallbackClock: true,
      preserveGapsAndOverlaps: true,
      clampOnlyWithExplicitWarning: true
    }),
    execution: Object.freeze({ localOnly: true, networkRequired: false, sourceMustRemainUnmodified: true })
  });
}

// Convert chunk-relative milliseconds to the original source timeline.
export function mapChunkTimeToSource({ chunkStartMs, chunkLocalTimeMs, sourceStartTimeMs = 0 } = {}) {
  if (!finite(chunkStartMs) || !nonNegative(chunkLocalTimeMs) || !finite(sourceStartTimeMs)) {
    throw new RangeError("Chunk start, non-negative local time, and source start must be finite.");
  }
  return sourceStartTimeMs + chunkStartMs + chunkLocalTimeMs;
}

export function mapSampleIndexToChunkTime({ sampleIndex, sampleRateHz } = {}) {
  if (!Number.isInteger(sampleIndex) || sampleIndex < 0 || !Number.isInteger(sampleRateHz) || sampleRateHz <= 0) {
    throw new RangeError("sampleIndex must be non-negative and sampleRateHz must be a positive integer.");
  }
  return sampleIndex * 1000 / sampleRateHz;
}

export function validateTimestampManifest(manifest, plan) {
  if (!isRecord(manifest) || !isRecord(plan)) return { valid: false, reasons: ["Timestamp manifest or plan is invalid."] };
  const reasons = [];
  if (manifest.contractVersion !== TIMESTAMP_PRESERVATION_VERSION || manifest.jobId !== plan.jobId || manifest.requestId !== plan.requestId) {
    reasons.push("Timestamp manifest identifiers or contract version do not match.");
  }
  if (manifest.sourceReference !== plan.sourceReference) reasons.push("Timestamp manifest references a different source.");
  if (manifest.timestampBasis !== plan.timestampBasis) reasons.push("Timestamp basis does not match the plan.");
  if (!Array.isArray(manifest.chunks) || manifest.chunks.length === 0) reasons.push("Timestamp manifest has no chunks.");
  else {
    let previousStart = -Infinity;
    for (const chunk of manifest.chunks) {
      if (!isRecord(chunk) || !isText(chunk.artifactReference) || !finite(chunk.sourceStartMs) ||
          !positive(chunk.durationMs) || !finite(chunk.sourceEndMs) ||
          Math.abs(chunk.sourceEndMs - (chunk.sourceStartMs + chunk.durationMs)) > 2 ||
          chunk.sourceStartMs < previousStart) {
        reasons.push("Chunk records require ordered source timestamps, positive duration, and consistent start/end values.");
        break;
      }
      if (chunk.sourceStartMs < plan.sourceStartTimeMs - 2 ||
          chunk.sourceEndMs > plan.sourceStartTimeMs + plan.sourceDurationMs + 2) {
        reasons.push("A chunk timestamp falls outside the source timeline.");
        break;
      }
      if (chunk.sampleRateHz != null && (!Number.isInteger(chunk.sampleRateHz) || chunk.sampleRateHz <= 0)) {
        reasons.push("A chunk has an invalid sample rate.");
        break;
      }
      previousStart = chunk.sourceStartMs;
    }
  }
  if (manifest.networkUsed === true || manifest.sourceModified === true) reasons.push("Timestamp mapping must remain local and leave the source unchanged.");
  return Object.freeze({ valid: reasons.length === 0, reasons: [...new Set(reasons)] });
}

export function mapTranscriptSegmentToSource({ chunkStartMs, chunkLocalStartMs, chunkLocalEndMs, sourceStartTimeMs = 0 } = {}) {
  if (!finite(chunkStartMs) || !nonNegative(chunkLocalStartMs) || !finite(chunkLocalEndMs) ||
      chunkLocalEndMs <= chunkLocalStartMs || !finite(sourceStartTimeMs)) {
    throw new RangeError("Transcript segment times must be finite, non-negative, and ordered.");
  }
  return Object.freeze({
    startMs: sourceStartTimeMs + chunkStartMs + chunkLocalStartMs,
    endMs: sourceStartTimeMs + chunkStartMs + chunkLocalEndMs
  });
}
