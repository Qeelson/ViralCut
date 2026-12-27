// ViralCut media extraction contract, Phase 4 Step 26.
// Shared request/response shapes only. This module does not decode media or start a worker.

export const EXTRACTION_CONTRACT_VERSION = 1;
export const EXTRACTION_MODES = Object.freeze(["audio_only", "video_only", "audio_and_video"]);
export const AUDIO_INTERMEDIATE_FORMATS = Object.freeze(["wav_pcm_s16le", "wav_pcm_f32le", "flac"]);
export const VIDEO_INTERMEDIATE_FORMATS = Object.freeze(["source_packets", "keyframe_index", "frame_sequence"]);

const isRecord = value => value !== null && typeof value === "object" && !Array.isArray(value);
const nonEmpty = value => typeof value === "string" && value.trim().length > 0;

export function createExtractionRequest({ jobId, sourceReference, mode = "audio_and_video", audioFormat = "wav_pcm_s16le", videoFormat = "keyframe_index", outputDirectoryReference, options = {} } = {}) {
  if (!nonEmpty(jobId)) throw new TypeError("jobId is required.");
  if (!nonEmpty(sourceReference)) throw new TypeError("A durable platform-managed sourceReference is required.");
  if (!EXTRACTION_MODES.includes(mode)) throw new RangeError("Unsupported extraction mode.");
  if (!isRecord(options)) throw new TypeError("options must be an object.");
  if (mode !== "video_only" && !AUDIO_INTERMEDIATE_FORMATS.includes(audioFormat)) throw new RangeError("Unsupported audio intermediate format.");
  if (mode !== "audio_only" && !VIDEO_INTERMEDIATE_FORMATS.includes(videoFormat)) throw new RangeError("Unsupported video intermediate format.");
  if (outputDirectoryReference !== undefined && !nonEmpty(outputDirectoryReference)) throw new TypeError("outputDirectoryReference must be a non-empty opaque reference.");

  return Object.freeze({
    contractVersion: EXTRACTION_CONTRACT_VERSION,
    requestId: globalThis.crypto?.randomUUID?.() || "extract-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2),
    jobId,
    sourceReference,
    mode,
    audio: mode === "video_only" ? null : Object.freeze({ format: audioFormat, preserveChannels: options.preserveAudioChannels !== false, targetSampleRateHz: options.targetSampleRateHz ?? null }),
    video: mode === "audio_only" ? null : Object.freeze({ format: videoFormat, includeTimestamps: true, includeKeyframeIndex: true }),
    outputDirectoryReference: outputDirectoryReference ?? null,
    execution: Object.freeze({ realtimePlaybackRequired: false, networkRequired: false, localOnly: true }),
    options: Object.freeze({ ...options })
  });
}

export function validateExtractionCapabilities(capabilities, request) {
  if (!isRecord(capabilities) || !isRecord(request)) return { supported: false, reasons: ["Capability report or request is invalid."] };
  const reasons = [];
  if (capabilities.localProcessing !== true) reasons.push("Adapter does not confirm local processing.");
  if (capabilities.realtimePlaybackRequired === true) reasons.push("Adapter requires real-time playback; this is not supported by the extraction contract.");
  if (request.audio && !capabilities.audioExtraction?.includes?.(request.audio.format)) reasons.push("Requested audio intermediate format is not supported.");
  if (request.video && !capabilities.videoExtraction?.includes?.(request.video.format)) reasons.push("Requested video intermediate format is not supported.");
  return Object.freeze({ supported: reasons.length === 0, reasons });
}

export function validateExtractionResult(result, request) {
  if (!isRecord(result) || !isRecord(request)) return { valid: false, reasons: ["Extraction result or request is invalid."] };
  const reasons = [];
  if (result.jobId !== request.jobId) reasons.push("Result jobId does not match the request.");
  if (result.requestId !== request.requestId) reasons.push("Result requestId does not match the request.");
  if (result.status !== "completed") reasons.push("Extraction has not completed successfully.");
  if (request.audio && (!isRecord(result.audio) || !nonEmpty(result.audio.artifactReference))) reasons.push("Audio artifact reference is missing.");
  if (request.video && (!isRecord(result.video) || !nonEmpty(result.video.artifactReference))) reasons.push("Video artifact reference is missing.");
  if (result.sourceDurationMs !== null && result.sourceDurationMs !== undefined && (!Number.isFinite(result.sourceDurationMs) || result.sourceDurationMs <= 0)) reasons.push("Source duration is invalid.");
  return Object.freeze({ valid: reasons.length === 0, reasons });
}
