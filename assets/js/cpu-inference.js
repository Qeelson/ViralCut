// ViralCut CPU transcription execution path, Phase 5 Step 37.
// Orchestrates bounded, sequential CPU inference through an injected local runtime.
// This is an adapter contract/orchestrator, not a bundled speech-recognition engine.
export const CPU_INFERENCE_VERSION = 1;
const isRecord = value => value !== null && typeof value === "object" && !Array.isArray(value);
const isText = value => typeof value === "string" && value.trim().length > 0;
const finite = value => Number.isFinite(value);
const nonNegative = value => finite(value) && value >= 0;
const positive = value => finite(value) && value > 0;

function assertChunk(chunk, index) {
  if (!isRecord(chunk) || !isText(chunk.artifactReference) ||
      !nonNegative(chunk.sourceStartMs) || !positive(chunk.durationMs)) {
    throw new TypeError(`Audio chunk ${index} requires an artifact reference, source start, and positive duration.`);
  }
}

function mapChunkSegments(segments, chunk, maxDurationMs) {
  if (!Array.isArray(segments)) throw new TypeError("CPU runtime must return a segment array.");
  return segments.map((segment, index) => {
    if (!isRecord(segment) || !isText(segment.text) ||
        !nonNegative(segment.startMs) || !finite(segment.endMs) ||
        segment.endMs <= segment.startMs || segment.endMs > maxDurationMs + 100) {
      throw new Error(`CPU runtime returned an invalid timestamped segment at chunk segment ${index}.`);
    }
    const mapped = {
      text: segment.text,
      startMs: chunk.sourceStartMs + segment.startMs,
      endMs: chunk.sourceStartMs + segment.endMs
    };
    if (Array.isArray(segment.words)) {
      mapped.words = segment.words.map(word => {
        if (!isRecord(word) || !isText(word.text) || !nonNegative(word.startMs) ||
            !finite(word.endMs) || word.endMs <= word.startMs ||
            word.startMs < segment.startMs - 50 || word.endMs > segment.endMs + 50) {
          throw new Error("CPU runtime returned invalid word-level timestamps.");
        }
        return { text: word.text, startMs: chunk.sourceStartMs + word.startMs, endMs: chunk.sourceStartMs + word.endMs };
      });
    }
    return mapped;
  });
}

export async function runCpuTranscription({
  request, chunks, loadedModel, cpuRuntime, signal,
  onProgress = () => {}, maxChunkCount = 20000
} = {}) {
  if (!isRecord(request) || request.contractVersion !== 1) throw new TypeError("A valid transcription request is required.");
  if (!Array.isArray(chunks) || chunks.length === 0 || chunks.length > maxChunkCount) throw new RangeError("A non-empty, bounded chunk list is required.");
  if (!isRecord(loadedModel) || loadedModel.loaded !== true || !isText(loadedModel.modelId) || !isText(loadedModel.modelVersion)) {
    throw new TypeError("A successfully loaded local model is required.");
  }
  if (loadedModel.modelId !== request.model?.id || loadedModel.modelVersion !== request.model?.version) {
    throw new Error("Loaded model identity does not match the transcription request.");
  }
  if (!isRecord(cpuRuntime) || typeof cpuRuntime.getCapabilities !== "function" || typeof cpuRuntime.transcribeChunk !== "function") {
    throw new TypeError("A CPU runtime implementing getCapabilities and transcribeChunk is required.");
  }
  if (typeof onProgress !== "function") throw new TypeError("onProgress must be a function.");
  if (signal?.aborted) throw new DOMException("CPU transcription was cancelled.", "AbortError");

  const capabilities = await cpuRuntime.getCapabilities();
  if (!isRecord(capabilities) || capabilities.localProcessing !== true ||
      capabilities.cpuInference !== true || capabilities.networkRequired === true ||
      !Array.isArray(capabilities.modelIds) || !capabilities.modelIds.includes(request.model.id)) {
    throw Object.assign(new Error("The CPU runtime does not support this local model/task."), { code: "CPU_RUNTIME_UNAVAILABLE" });
  }
  if (request.output?.wordTimestamps && capabilities.wordTimestamps !== true) {
    throw Object.assign(new Error("The CPU runtime cannot provide the requested word timestamps."), { code: "CPU_WORD_TIMESTAMPS_UNAVAILABLE" });
  }

  let previousStart = -Infinity;
  for (let i = 0; i < chunks.length; i++) {
    assertChunk(chunks[i], i);
    if (chunks[i].sourceStartMs < previousStart) throw new RangeError("Audio chunks must be ordered by source start time.");
    previousStart = chunks[i].sourceStartMs;
  }

  const segments = [], warnings = [];
  let completedChunks = 0;
  for (let i = 0; i < chunks.length; i++) {
    if (signal?.aborted) throw new DOMException("CPU transcription was cancelled.", "AbortError");
    const chunk = chunks[i];
    const output = await cpuRuntime.transcribeChunk({
      modelHandle: loadedModel.runtimeHandle,
      audioArtifactReference: chunk.artifactReference,
      task: request.task,
      language: request.language,
      wordTimestamps: request.output.wordTimestamps,
      executionProvider: "cpu",
      signal
    });
    if (signal?.aborted) throw new DOMException("CPU transcription was cancelled.", "AbortError");
    if (!isRecord(output) || output.status !== "completed" && output.status !== "no_speech") {
      throw Object.assign(new Error(`CPU inference failed on audio chunk ${i + 1}.`), { code: "CPU_INFERENCE_FAILED", chunkIndex: i });
    }
    if (output.status === "completed") segments.push(...mapChunkSegments(output.segments, chunk, chunk.durationMs));
    if (Array.isArray(output.warnings)) warnings.push(...output.warnings.filter(isText));
    completedChunks++;
    onProgress(Object.freeze({ completedChunks, totalChunks: chunks.length, progress: Math.round(completedChunks / chunks.length * 100), currentChunk: i + 1 }));
  }

  segments.sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs);
  const characterCount = segments.reduce((total, segment) => total + segment.text.length, 0);
  if (segments.length > request.limits.maxSegments || characterCount > request.limits.maxCharacters) {
    throw Object.assign(new Error("CPU transcript exceeded configured output limits."), { code: "TRANSCRIPT_LIMIT_EXCEEDED" });
  }
  return Object.freeze({
    inferenceVersion: CPU_INFERENCE_VERSION,
    jobId: request.jobId,
    requestId: request.requestId,
    model: Object.freeze({ id: loadedModel.modelId, version: loadedModel.modelVersion }),
    executionProvider: "cpu",
    localOnly: true,
    networkUsed: false,
    completedChunks,
    totalChunks: chunks.length,
    status: segments.length ? "completed" : "no_speech",
    segments: Object.freeze(segments),
    warnings: Object.freeze([...new Set(warnings)])
  });
}
