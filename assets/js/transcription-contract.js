// ViralCut local transcription contract, Phase 5 Step 35.
// Defines model-neutral transcription requests and normalized transcript validation.
// It does not download, load, or execute a speech-recognition model.
export const TRANSCRIPTION_CONTRACT_VERSION = 1;
export const TRANSCRIPTION_TASKS = Object.freeze(["transcribe", "translate_to_english"]);
export const TRANSCRIPTION_STATUSES = Object.freeze(["completed", "completed_with_warnings", "no_speech", "unsupported_language", "failed"]);
const isRecord = value => value !== null && typeof value === "object" && !Array.isArray(value);
const isText = value => typeof value === "string" && value.trim().length > 0;
const finite = value => Number.isFinite(value);
const positiveInt = value => Number.isInteger(value) && value > 0;
const nonNegative = value => finite(value) && value >= 0;

export function createTranscriptionRequest({
  jobId, requestId, audioArtifactReference, timestampManifestReference,
  task = "transcribe", language = "auto", modelId, modelVersion,
  chunkDurationMs = 30000, chunkOverlapMs = 2000,
  wordTimestamps = true, maxSegments = 100000, maxCharacters = 2000000
} = {}) {
  if (!isText(jobId) || !isText(requestId) || !isText(audioArtifactReference) || !isText(timestampManifestReference)) {
    throw new TypeError("jobId, requestId, audio artifact, and timestamp manifest references are required.");
  }
  if (!TRANSCRIPTION_TASKS.includes(task)) throw new RangeError("Unsupported transcription task.");
  if (!(language === "auto" || isText(language))) throw new TypeError("language must be auto or a language tag.");
  if (!isText(modelId) || !isText(modelVersion)) throw new TypeError("A pinned model ID and version are required.");
  if (!positiveInt(chunkDurationMs) || chunkDurationMs < 5000 || chunkDurationMs > 120000) throw new RangeError("chunkDurationMs must be between 5000 and 120000.");
  if (!Number.isInteger(chunkOverlapMs) || chunkOverlapMs < 0 || chunkOverlapMs >= chunkDurationMs / 2) throw new RangeError("chunkOverlapMs must be non-negative and less than half the chunk duration.");
  if (!positiveInt(maxSegments) || maxSegments > 500000) throw new RangeError("maxSegments is outside the supported bound.");
  if (!positiveInt(maxCharacters) || maxCharacters > 10000000) throw new RangeError("maxCharacters is outside the supported bound.");
  return Object.freeze({
    contractVersion: TRANSCRIPTION_CONTRACT_VERSION,
    jobId, requestId, audioArtifactReference, timestampManifestReference,
    task, language, model: Object.freeze({ id: modelId, version: modelVersion }),
    chunking: Object.freeze({ durationMs: chunkDurationMs, overlapMs: chunkOverlapMs, preserveSourceGaps: true }),
    output: Object.freeze({ wordTimestamps: Boolean(wordTimestamps), segmentTimestamps: true, normalizedLanguageTag: true }),
    limits: Object.freeze({ maxSegments, maxCharacters }),
    execution: Object.freeze({ localOnly: true, networkRequired: false, realtimePlaybackRequired: false, sourceMustRemainUnmodified: true })
  });
}

export function validateTranscriptionCapabilities(capabilities, request) {
  if (!isRecord(capabilities) || !isRecord(request)) return { supported: false, reasons: ["Capability report or transcription request is invalid."] };
  const reasons = [];
  if (capabilities.localProcessing !== true) reasons.push("Speech recognition must run locally.");
  if (capabilities.networkRequired === true) reasons.push("The selected model requires network access.");
  if (capabilities.audioArtifactInput !== true) reasons.push("The adapter cannot consume the verified local audio artifact.");
  if (capabilities.timestampManifestInput !== true) reasons.push("The adapter cannot preserve source-time mapping.");
  if (capabilities.realtimePlaybackRequired === true) reasons.push("Transcription cannot depend on real-time playback.");
  if (!Array.isArray(capabilities.tasks) || !capabilities.tasks.includes(request.task)) reasons.push("The requested transcription task is unsupported.");
  if (!Array.isArray(capabilities.modelIds) || !capabilities.modelIds.includes(request.model.id)) reasons.push("The requested local model is unavailable in this adapter.");
  if (request.output.wordTimestamps && capabilities.wordTimestamps !== true) reasons.push("The adapter cannot provide requested word-level timestamps.");
  return Object.freeze({ supported: reasons.length === 0, reasons });
}

export function validateTranscriptionResult(result, request) {
  if (!isRecord(result) || !isRecord(request)) return { valid: false, reasons: ["Transcription result or request is invalid."] };
  const reasons = [], warnings = [];
  if (result.contractVersion !== TRANSCRIPTION_CONTRACT_VERSION || result.jobId !== request.jobId || result.requestId !== request.requestId) {
    reasons.push("Transcription identifiers or contract version do not match.");
  }
  if (!TRANSCRIPTION_STATUSES.includes(result.status)) reasons.push("Transcription status is missing or invalid.");
  if (result.audioArtifactReference !== request.audioArtifactReference ||
      result.timestampManifestReference !== request.timestampManifestReference) reasons.push("Transcription result references different input artifacts.");
  if (!isText(result.model?.id) || result.model.id !== request.model.id || result.model?.version !== request.model.version) {
    reasons.push("The result model identity does not match the pinned request.");
  }
  if (result.status === "completed" || result.status === "completed_with_warnings") {
    if (!isText(result.language)) reasons.push("A normalized detected language tag is required.");
    if (!Array.isArray(result.segments)) reasons.push("Transcript segment list is missing.");
    else {
      if (result.segments.length > request.limits.maxSegments) reasons.push("Transcript segment count exceeds the configured limit.");
      let previousStart = -Infinity, characters = 0;
      for (const segment of result.segments) {
        if (!isRecord(segment) || !isText(segment.text) || !nonNegative(segment.startMs) ||
            !finite(segment.endMs) || segment.endMs <= segment.startMs || segment.startMs < previousStart) {
          reasons.push("Transcript segments require text and ordered, positive source-time intervals.");
          break;
        }
        characters += segment.text.length;
        previousStart = segment.startMs;
        if (segment.words != null) {
          if (!Array.isArray(segment.words)) { reasons.push("Word timestamps must be an array when supplied."); break; }
          let previousWordEnd = segment.startMs;
          for (const word of segment.words) {
            if (!isRecord(word) || !isText(word.text) || !nonNegative(word.startMs) ||
                !finite(word.endMs) || word.endMs <= word.startMs ||
                word.startMs < segment.startMs - 50 || word.endMs > segment.endMs + 50 ||
                word.startMs < previousWordEnd - 50) {
              reasons.push("Word timestamps must be ordered and contained within their segment.");
              break;
            }
            previousWordEnd = word.endMs;
          }
        }
      }
      if (characters > request.limits.maxCharacters) reasons.push("Transcript text exceeds the configured character limit.");
      if (request.output.wordTimestamps && result.segments.some(segment => !Array.isArray(segment.words))) {
        reasons.push("Word-level timestamps were requested but are missing from one or more segments.");
      }
    }
  }
  if (result.status === "no_speech") warnings.push("No speech was detected; this is not necessarily an extraction failure.");
  if (Array.isArray(result.warnings)) warnings.push(...result.warnings.filter(isText));
  if (result.networkUsed === true || result.realtimePlaybackUsed === true || result.sourceModified === true) {
    reasons.push("Transcription must be local, non-real-time, and leave source media unchanged.");
  }
  return Object.freeze({ valid: reasons.length === 0, reasons: [...new Set(reasons)], warnings: [...new Set(warnings)] });
}


// Optional model-bound helper. Keeps the existing request API stable while binding it
// to a checksum-verified registry entry before native inference.
import { validateModelManifest } from "./transcription-models.js";

export function createModelBoundTranscriptionRequest({ modelManifest, ...requestOptions } = {}) {
  const validation = validateModelManifest(modelManifest);
  if (!validation.valid) throw new TypeError("A verified model manifest is required: " + validation.reasons.join(" "));
  if (!modelManifest.tasks.includes(requestOptions.task || "transcribe")) throw new RangeError("The selected model does not support this transcription task.");
  if (requestOptions.language && requestOptions.language !== "auto" && !modelManifest.languages.includes(requestOptions.language)) throw new RangeError("The selected model does not declare support for the requested language.");
  const request = createTranscriptionRequest({ ...requestOptions, modelId: modelManifest.modelId, modelVersion: modelManifest.version });
  return Object.freeze({
    ...request,
    model: Object.freeze({ ...request.model, backend: modelManifest.backend, format: modelManifest.format, quantization: modelManifest.quantization, sha256: modelManifest.sha256, sampleRateHz: modelManifest.sampleRateHz, weightsLicense: modelManifest.weightsLicense, runtimeLicense: modelManifest.runtimeLicense })
  });
}
