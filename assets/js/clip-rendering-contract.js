// ViralCut clip-rendering contract, Phase 8 Step 66.
// Defines a platform-neutral render request and result contract; no encoder is started here.
export const CLIP_RENDER_CONTRACT_VERSION = 1;
export const RENDER_CONTAINERS = Object.freeze(["mp4", "webm"]);
export const RENDER_VIDEO_CODECS = Object.freeze(["h264", "vp9", "av1"]);
export const RENDER_AUDIO_CODECS = Object.freeze(["aac", "opus", "none"]);
const isRecord = value => value !== null && typeof value === "object" && !Array.isArray(value);
const isText = value => typeof value === "string" && value.trim().length > 0;
const finite = value => Number.isFinite(value);
const positive = value => finite(value) && value > 0;

export function createClipRenderRequest({
  jobId, requestId, sourceFingerprint, sourceReference, clipId,
  sourceStartMs, sourceEndMs, approvedReframePlanReference,
  output = { width: 1080, height: 1920, container: "mp4", videoCodec: "h264", audioCodec: "aac", frameRateMode: "source_capped", maxFrameRate: 30, videoBitrateKbps: 6000, audioBitrateKbps: 128 },
  audio = { include: true, preserveSourceTiming: true, normalizeLoudness: false },
  overwritePolicy = "never"
} = {}) {
  if (![jobId, requestId, sourceFingerprint, sourceReference, clipId, approvedReframePlanReference].every(isText)) {
    throw new TypeError("Job, source, clip, and approved reframing-plan references are required.");
  }
  if (!finite(sourceStartMs) || !finite(sourceEndMs) || sourceStartMs < 0 || sourceEndMs <= sourceStartMs) {
    throw new RangeError("Clip source timestamps must be finite, non-negative, and ordered.");
  }
  if (!isRecord(output) || !Number.isInteger(output.width) || output.width < 2 ||
      !Number.isInteger(output.height) || output.height < 2 || output.width % 2 || output.height % 2 ||
      !RENDER_CONTAINERS.includes(output.container) || !RENDER_VIDEO_CODECS.includes(output.videoCodec) ||
      !RENDER_AUDIO_CODECS.includes(output.audioCodec) ||
      !["source", "source_capped", "constant"].includes(output.frameRateMode) ||
      !positive(output.maxFrameRate) || output.maxFrameRate > 120 ||
      !positive(output.videoBitrateKbps) || output.videoBitrateKbps > 100000 ||
      !positive(output.audioBitrateKbps) || output.audioBitrateKbps > 512) {
    throw new RangeError("Output dimensions, container, codecs, frame-rate policy, or bitrates are invalid.");
  }
  if (output.container === "mp4" && output.audioCodec === "opus") {
    throw new RangeError("Opus audio is not selected for this MP4 baseline profile.");
  }
  if (output.container === "webm" && output.audioCodec === "aac") {
    throw new RangeError("AAC audio is not selected for this WebM baseline profile.");
  }
  if (!isRecord(audio) || typeof audio.include !== "boolean" ||
      typeof audio.preserveSourceTiming !== "boolean" || typeof audio.normalizeLoudness !== "boolean") {
    throw new TypeError("Audio render policy is invalid.");
  }
  if (!audio.include && output.audioCodec !== "none") {
    throw new RangeError("Choose audioCodec 'none' when audio is excluded.");
  }
  if (audio.include && output.audioCodec === "none") {
    throw new RangeError("An included audio stream requires an audio codec.");
  }
  if (!["never", "replace_same_job_artifact"].includes(overwritePolicy)) {
    throw new RangeError("Unsupported output overwrite policy.");
  }
  return Object.freeze({
    contractVersion: CLIP_RENDER_CONTRACT_VERSION,
    jobId, requestId, sourceFingerprint, sourceReference, clipId,
    clip: Object.freeze({ sourceStartMs, sourceEndMs, durationMs: sourceEndMs - sourceStartMs }),
    approvedReframePlanReference,
    output: Object.freeze({ ...output }),
    audio: Object.freeze({ ...audio }),
    timeline: Object.freeze({
      timestampsRelativeToSource: true,
      preservePresentationTimestamps: true,
      trimAtRequestedBoundaries: true,
      audioVideoSyncRequired: true
    }),
    safety: Object.freeze({
      sourceMustRemainUnmodified: true,
      outputMustBeNewArtifact: true,
      overwritePolicy,
      partialOutputMustNotBePublished: true
    }),
    execution: Object.freeze({
      localOnly: true, networkRequired: false, realtimePlaybackRequired: false,
      requiresApprovedReframePlan: true, rendersPixels: false
    })
  });
}

export function validateClipRenderCapabilities(capabilities, request) {
  const reasons = [];
  if (!isRecord(capabilities) || !isRecord(request)) {
    return Object.freeze({ supported: false, reasons: Object.freeze(["Capability report or render request is invalid."]) });
  }
  if (capabilities.localProcessing !== true) reasons.push("Render adapter must confirm local processing.");
  if (capabilities.realtimePlaybackRequired === true) reasons.push("Rendering must not depend on real-time playback.");
  if (capabilities.sourceMutation === true) reasons.push("Render adapter may not modify the source.");
  if (!Array.isArray(capabilities.containers) || !capabilities.containers.includes(request.output.container)) {
    reasons.push("Requested output container is not supported.");
  }
  if (!Array.isArray(capabilities.videoCodecs) || !capabilities.videoCodecs.includes(request.output.videoCodec)) {
    reasons.push("Requested video codec is not supported.");
  }
  if (request.audio.include && (!Array.isArray(capabilities.audioCodecs) || !capabilities.audioCodecs.includes(request.output.audioCodec))) {
    reasons.push("Requested audio codec is not supported.");
  }
  if (capabilities.maxWidth != null && request.output.width > capabilities.maxWidth) reasons.push("Requested output width exceeds adapter capability.");
  if (capabilities.maxHeight != null && request.output.height > capabilities.maxHeight) reasons.push("Requested output height exceeds adapter capability.");
  if (capabilities.maxFrameRate != null && request.output.maxFrameRate > capabilities.maxFrameRate) reasons.push("Requested frame rate exceeds adapter capability.");
  if (capabilities.atomicOutputCommit !== true) reasons.push("Adapter must support atomic publication of completed output artifacts.");
  if (capabilities.timestampPreservation !== true) reasons.push("Adapter must preserve source presentation timestamps.");
  if (capabilities.audioVideoSync !== true && request.audio.include) reasons.push("Adapter cannot confirm synchronized audio and video output.");
  return Object.freeze({ supported: reasons.length === 0, reasons: Object.freeze([...new Set(reasons)]) });
}

export function validateClipRenderResult(result, request) {
  const reasons = [];
  if (!isRecord(result) || !isRecord(request)) {
    return Object.freeze({ valid: false, reasons: Object.freeze(["Render result or request is invalid."]) });
  }
  if (result.contractVersion !== CLIP_RENDER_CONTRACT_VERSION ||
      result.jobId !== request.jobId || result.requestId !== request.requestId ||
      result.clipId !== request.clipId || result.sourceFingerprint !== request.sourceFingerprint) {
    reasons.push("Render result identity does not match the request.");
  }
  if (result.status !== "completed") reasons.push("Render has not completed successfully.");
  if (!isText(result.outputArtifactReference) || result.outputArtifactReference === request.sourceReference) {
    reasons.push("A new output artifact reference is required.");
  }
  if (result.container !== request.output.container || result.videoCodec !== request.output.videoCodec) {
    reasons.push("Rendered container or video codec does not match the requested profile.");
  }
  if (request.audio.include && result.audioCodec !== request.output.audioCodec) reasons.push("Rendered audio codec does not match the request.");
  if (!request.audio.include && result.audioCodec !== "none") reasons.push("Unexpected audio stream was included.");
  if (!finite(result.durationMs) || Math.abs(result.durationMs - request.clip.durationMs) > 100) {
    reasons.push("Rendered duration does not match the requested clip boundaries within 100 ms.");
  }
  if (result.timestampsPreserved !== true) reasons.push("Source presentation timestamp preservation was not confirmed.");
  if (request.audio.include && result.audioVideoSyncVerified !== true) reasons.push("Audio/video synchronization was not verified.");
  if (result.sourceModified !== false) reasons.push("The original source must remain unchanged.");
  if (result.partialOutputPublished === true) reasons.push("Incomplete output must never be published as a finished clip.");
  if (!isText(result.checksum)) reasons.push("A checksum for the completed output artifact is required.");
  return Object.freeze({ valid: reasons.length === 0, reasons: Object.freeze([...new Set(reasons)]) });
}
