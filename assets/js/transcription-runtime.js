// ViralCut native local-ASR runtime bridge, Phase 5 Step 39.
// Defines the shared adapter boundary and guarded execution lifecycle.
// Platform packages must supply the actual whisper.cpp or alternative native runtime.
import { validateTranscriptionCapabilities, validateTranscriptionResult } from "./transcription-contract.js";
import { validateModelManifest, validateInstalledModel } from "./transcription-models.js";
import { createModelUseLease, validateModelUseLeases } from "./model-store-manager.js";

export const TRANSCRIPTION_RUNTIME_VERSION = 1;
export const TRANSCRIPTION_RUNTIME_STATES = Object.freeze([
  "checking", "loading", "ready", "transcribing", "cancelling", "completed", "failed", "released"
]);

const isRecord = value => value !== null && typeof value === "object" && !Array.isArray(value);
const isText = value => typeof value === "string" && value.trim().length > 0;
const finite = value => Number.isFinite(value);

export function createRuntimeDescriptor({ platform, backend, runtimeVersion, buildId, native = true } = {}) {
  if (!isText(platform) || !isText(backend) || !isText(runtimeVersion) || !isText(buildId)) {
    throw new TypeError("Platform, backend, runtime version, and build ID are required.");
  }
  if (native !== true) throw new Error("A native local inference runtime is required.");
  return Object.freeze({
    contractVersion: TRANSCRIPTION_RUNTIME_VERSION,
    platform, backend, runtimeVersion, buildId, native: true,
    localOnly: true,
    inferenceNetworkRequired: false
  });
}

export function validateRuntimeAdapter(adapter, descriptor, request, manifest, installedModel) {
  const reasons = [];
  if (!isRecord(adapter) || typeof adapter.getCapabilities !== "function" ||
      typeof adapter.loadModel !== "function" || typeof adapter.transcribeChunk !== "function" ||
      typeof adapter.releaseModel !== "function") {
    reasons.push("Native adapter must implement capabilities, model loading, chunk inference, and model release.");
  }
  if (!isRecord(descriptor) || descriptor.contractVersion !== TRANSCRIPTION_RUNTIME_VERSION ||
      descriptor.native !== true || descriptor.localOnly !== true || descriptor.inferenceNetworkRequired !== false) {
    reasons.push("A validated native, local-only runtime descriptor is required.");
  }
  const manifestCheck = validateModelManifest(manifest);
  if (!manifestCheck.valid) reasons.push(...manifestCheck.reasons);
  else {
    if (descriptor.backend !== manifest.backend) reasons.push("Runtime backend does not match the model manifest.");
    const installedCheck = validateInstalledModel(installedModel, manifest);
    if (!installedCheck.valid) reasons.push(...installedCheck.reasons);
  }
  if (request?.model?.backend && request.model.backend !== descriptor?.backend) {
    reasons.push("Requested model backend does not match the runtime.");
  }
  return Object.freeze({ valid: reasons.length === 0, reasons: [...new Set(reasons)] });
}

export function validateRuntimeChunkResult(result, { request, chunk, manifest } = {}) {
  const reasons = [];
  if (!isRecord(result) || !isRecord(request) || !isRecord(chunk)) {
    return Object.freeze({ valid: false, reasons: ["Runtime chunk result, request, or chunk is invalid."] });
  }
  if (result.jobId !== request.jobId || result.requestId !== request.requestId || result.chunkId !== chunk.id) {
    reasons.push("Chunk result identifiers do not match the active request.");
  }
  if (result.model?.id !== request.model.id || result.model?.version !== request.model.version) {
    reasons.push("Chunk result model identity does not match the pinned model.");
  }
  if (result.localOnly !== true || result.networkUsed === true || result.sourceModified === true) {
    reasons.push("Inference must remain local and leave source artifacts unchanged.");
  }
  if (!isText(result.language) || !Array.isArray(result.segments)) reasons.push("Chunk result language or segments are missing.");
  else {
    let previous = -Infinity;
    for (const segment of result.segments) {
      if (!isRecord(segment) || !isText(segment.text) || !finite(segment.startMs) ||
          !finite(segment.endMs) || segment.startMs < chunk.sourceStartMs - 50 ||
          segment.endMs > chunk.sourceEndMs + 50 || segment.endMs <= segment.startMs ||
          segment.startMs < previous) {
        reasons.push("Chunk segments must be ordered and remain inside the chunk's source-time range.");
        break;
      }
      previous = segment.startMs;
    }
  }
  if (manifest && result.sampleRateHz !== manifest.sampleRateHz) reasons.push("Runtime input sample rate does not match the model manifest.");
  return Object.freeze({ valid: reasons.length === 0, reasons: [...new Set(reasons)] });
}

// The host supplies already-extracted, timestamp-mapped local audio chunks.
// Inference is sequential by default; the runtime never opens the source video.
export async function runLocalTranscription({
  request, manifest, installedModel, adapter, descriptor, chunks,
  activeLeases = [], leaseId, signal, onProgress = () => {}
} = {}) {
  const adapterCheck = validateRuntimeAdapter(adapter, descriptor, request, manifest, installedModel);
  if (!adapterCheck.valid) throw new Error("Native transcription runtime is not ready: " + adapterCheck.reasons.join(" "));
  if (!Array.isArray(chunks) || chunks.length === 0) throw new TypeError("A non-empty list of extracted audio chunks is required.");
  if (!isText(leaseId)) throw new TypeError("A stable model-use lease ID is required.");
  const existing = validateModelUseLeases(activeLeases, manifest.modelId, manifest.version);
  if (!existing.valid) throw new Error(existing.reasons.join(" "));
  const capabilities = await adapter.getCapabilities({ descriptor, manifest, installedModel });
  const capabilityCheck = validateTranscriptionCapabilities(capabilities, request);
  if (!capabilityCheck.supported) throw new Error("Native runtime does not support this request: " + capabilityCheck.reasons.join(" "));
  if (signal?.aborted) throw new DOMException("Transcription cancelled.", "AbortError");

  const lease = createModelUseLease({
    modelId: manifest.modelId, version: manifest.version,
    jobId: request.jobId, leaseId
  });
  let loaded = false;
  const segments = [], warnings = [];
  let language = request.language === "auto" ? null : request.language;
  try {
    const load = await adapter.loadModel({ descriptor, manifest, installedModel, request, signal });
    if (!isRecord(load) || load.loaded !== true || load.modelId !== manifest.modelId ||
        load.version !== manifest.version || load.checksumVerified !== true) {
      throw new Error("Native runtime did not confirm loading the exact verified model.");
    }
    loaded = true;
    for (let index = 0; index < chunks.length; index++) {
      if (signal?.aborted) throw new DOMException("Transcription cancelled.", "AbortError");
      const chunk = chunks[index];
      if (!isRecord(chunk) || !isText(chunk.id) || !isText(chunk.audioArtifactReference) ||
          !finite(chunk.sourceStartMs) || !finite(chunk.sourceEndMs) ||
          chunk.sourceStartMs < 0 || chunk.sourceEndMs <= chunk.sourceStartMs) {
        throw new TypeError("Each chunk needs a local audio reference and valid source-time bounds.");
      }
      const output = await adapter.transcribeChunk({
        descriptor, request, manifest, lease, chunk, signal,
        concurrency: 1
      });
      const checked = validateRuntimeChunkResult(output, { request, chunk, manifest });
      if (!checked.valid) throw new Error("Native chunk output rejected: " + checked.reasons.join(" "));
      if (language && output.language !== language) warnings.push("Chunk " + chunk.id + " reported a different language tag.");
      language ||= output.language;
      segments.push(...output.segments);
      onProgress(Object.freeze({
        state: "transcribing", jobId: request.jobId, requestId: request.requestId,
        completedChunks: index + 1, totalChunks: chunks.length,
        percent: (index + 1) / chunks.length * 100
      }));
    }
    segments.sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs);
    const normalized = Object.freeze({
      contractVersion: request.contractVersion,
      jobId: request.jobId, requestId: request.requestId,
      audioArtifactReference: request.audioArtifactReference,
      timestampManifestReference: request.timestampManifestReference,
      model: Object.freeze({ id: request.model.id, version: request.model.version }),
      status: "completed",
      language: language || "und",
      segments: Object.freeze(segments),
      warnings: Object.freeze(warnings),
      networkUsed: false, realtimePlaybackUsed: false, sourceModified: false
    });
    const resultCheck = validateTranscriptionResult(normalized, request);
    if (!resultCheck.valid) throw new Error("Normalized transcript rejected: " + resultCheck.reasons.join(" "));
    return Object.freeze({ state: "completed", result: normalized, lease });
  } finally {
    if (loaded) await adapter.releaseModel({ descriptor, manifest, lease });
  }
}
