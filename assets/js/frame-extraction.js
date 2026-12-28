// ViralCut on-demand video frame extraction contract, Phase 4 Step 30.
import { createVideoDecodePolicy } from "./video-decoding-optimization.js";
// Defines bounded timestamp-based frame requests. It does not decode or write image files.
export const FRAME_EXTRACTION_VERSION = 1;
export const FRAME_OUTPUT_FORMATS = Object.freeze(["jpeg", "png", "webp"]);
const isRecord = value => value !== null && typeof value === "object" && !Array.isArray(value);
const isText = value => typeof value === "string" && value.trim().length > 0;
const positive = value => Number.isFinite(value) && value > 0;
const nonNegative = value => Number.isFinite(value) && value >= 0;
const positiveInt = value => Number.isInteger(value) && value > 0;

export function createFrameExtractionRequest({ jobId, requestId, sourceReference, videoStreamIndex, videoIndexReport, timestampsMs, maxWidth = 1280, maxHeight = 1280, outputFormat = "jpeg", quality = 0.86, timestampToleranceMs = 250 } = {}) {
  if (![jobId, requestId, sourceReference].every(isText)) throw new TypeError("jobId, requestId, and durable sourceReference are required.");
  if (!Number.isInteger(videoStreamIndex) || videoStreamIndex < 0) throw new RangeError("A valid original video stream index is required.");
  if (!isRecord(videoIndexReport) || videoIndexReport.jobId !== jobId || videoIndexReport.sourceStreamIndex !== videoStreamIndex || videoIndexReport.status !== "completed" || videoIndexReport.indexComplete !== true) throw new TypeError("A completed keyframe index for the selected stream is required.");
  if (!Array.isArray(timestampsMs) || timestampsMs.length < 1 || timestampsMs.length > 500) throw new RangeError("Request between 1 and 500 frame timestamps per batch.");
  if (!positiveInt(maxWidth) || !positiveInt(maxHeight) || maxWidth > 4096 || maxHeight > 4096) throw new RangeError("Frame dimensions must be between 1 and 4096 pixels.");
  if (!FRAME_OUTPUT_FORMATS.includes(outputFormat)) throw new RangeError("Unsupported frame output format.");
  if (!Number.isFinite(quality) || quality <= 0 || quality > 1) throw new RangeError("quality must be greater than 0 and at most 1.");
  if (!Number.isFinite(timestampToleranceMs) || timestampToleranceMs < 0 || timestampToleranceMs > 5000) throw new RangeError("timestampToleranceMs must be between 0 and 5000.");
  const durationMs = videoIndexReport.durationMs;
  const normalized = timestampsMs.map((timestampMs, index) => {
    if (!nonNegative(timestampMs) || !positive(durationMs) || timestampMs > durationMs) throw new RangeError("Frame timestamp at index " + index + " is outside the indexed video duration.");
    return { frameRequestId: "frame-" + index, timestampMs };
  }).sort((a, b) => a.timestampMs - b.timestampMs);
  if (new Set(normalized.map(item => item.timestampMs)).size !== normalized.length) throw new RangeError("Frame timestamps must be unique within a batch.");
  const decodePolicy = createVideoDecodePolicy({ sourceWidth: videoIndexReport.width, sourceHeight: videoIndexReport.height, outputWidth: maxWidth, outputHeight: maxHeight });
  return Object.freeze({
    contractVersion: FRAME_EXTRACTION_VERSION,
    jobId,
    requestId,
    sourceReference,
    videoStreamIndex,
    indexArtifactReference: videoIndexReport.indexArtifactReference,
    frames: Object.freeze(normalized.map(item => Object.freeze(item))),
    output: Object.freeze({ format: outputFormat, maxWidth, maxHeight, quality, preserveAspectRatio: true, applyDisplayRotation: true, preserveColorMetadata: true }),
    seek: Object.freeze({ startAtPrecedingRandomAccessPoint: true, decodeForwardToTarget: true, chooseClosestPresentationTimestamp: true, toleranceMs: timestampToleranceMs }),
    decodePolicy,
    execution: Object.freeze({ localOnly: true, networkRequired: false, realtimePlaybackRequired: false, decodeEntireVideo: false, maxFramesPerBatch: 500 })
  });
}

export function validateFrameExtractionCapabilities(capabilities, request) {
  if (!isRecord(capabilities) || !isRecord(request)) return { supported: false, reasons: ["Capability report or frame request is invalid."] };
  const reasons = [];
  if (capabilities.localProcessing !== true) reasons.push("Adapter does not confirm local processing.");
  if (capabilities.realtimePlaybackRequired === true) reasons.push("Frame extraction cannot depend on real-time playback.");
  if (capabilities.timestampSeeking !== true) reasons.push("Adapter cannot seek using source timestamps.");
  if (capabilities.keyframeIndexConsumption !== true) reasons.push("Adapter cannot use the verified keyframe index.");
  if (!Array.isArray(capabilities.frameOutputFormats) || !capabilities.frameOutputFormats.includes(request.output.format)) reasons.push("Requested frame output format is unsupported.");
  if (capabilities.maxFrameWidth < request.output.maxWidth || capabilities.maxFrameHeight < request.output.maxHeight) reasons.push("Adapter cannot meet the requested frame dimension limits.");
  return Object.freeze({ supported: reasons.length === 0, reasons });
}

export function validateFrameExtractionResult(result, request) {
  if (!isRecord(result) || !isRecord(request)) return { valid: false, reasons: ["Frame extraction result or request is invalid."], warnings: [] };
  const reasons = [], warnings = [];
  if (result.contractVersion !== FRAME_EXTRACTION_VERSION || result.jobId !== request.jobId || result.requestId !== request.requestId) reasons.push("Frame extraction identifiers or contract version do not match.");
  if (result.status !== "completed") reasons.push("Frame extraction has not completed successfully.");
  if (result.sourceStreamIndex !== request.videoStreamIndex) reasons.push("Extracted frames came from a different video stream.");
  if (result.sourceModified === true) reasons.push("The source file must remain unmodified.");
  if (!Array.isArray(result.frames)) reasons.push("Frame result inventory is missing.");
  else {
    const expected = new Map(request.frames.map(frame => [frame.frameRequestId, frame]));
    const seen = new Set();
    for (const frame of result.frames) {
      if (!isRecord(frame) || !expected.has(frame?.frameRequestId)) { reasons.push("Result contains an unknown or malformed frame request."); continue; }
      if (seen.has(frame.frameRequestId)) reasons.push("A requested frame was returned more than once.");
      seen.add(frame.frameRequestId);
      const target = expected.get(frame.frameRequestId);
      if (!isText(frame.artifactReference)) reasons.push("A frame is missing its local artifact reference.");
      if (!nonNegative(frame.timestampMs) || Math.abs(frame.timestampMs - target.timestampMs) > request.seek.toleranceMs) reasons.push("A returned frame is outside the requested timestamp tolerance.");
      if (!positiveInt(frame.width) || !positiveInt(frame.height) || frame.width > request.output.maxWidth || frame.height > request.output.maxHeight) reasons.push("A frame has invalid or oversized dimensions.");
      if (frame.randomAccessSource !== true && !Number.isInteger(frame.decodeStartPts)) warnings.push("A frame lacks explicit decode-start metadata.");
      if (frame.rotationApplied !== true) reasons.push("Display rotation was not applied to the extracted frame.");
      if (frame.colorMetadataPreserved !== true) warnings.push("Color metadata preservation was not confirmed.");
    }
    if (seen.size !== expected.size) reasons.push("One or more requested frames are missing.");
  }
  if (result.entireVideoDecoded === true) warnings.push("The adapter decoded the entire video instead of seeking to requested timestamps.");
  return Object.freeze({ valid: reasons.length === 0, reasons: [...new Set(reasons)], warnings: [...new Set(warnings)] });
}
