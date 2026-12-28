// ViralCut video stream extraction and keyframe index contract, Phase 4 Step 29.
import { createVideoDecodePolicy, validateVideoDecodePolicy } from "./video-decoding-optimization.js";
// Defines a local, timestamp-preserving index plan. It does not demux or decode media.
export const VIDEO_INDEX_VERSION = 1;
export const VIDEO_INDEX_FORMATS = Object.freeze(["keyframe_index", "source_packets"]);
const isRecord = value => value !== null && typeof value === "object" && !Array.isArray(value);
const isText = value => typeof value === "string" && value.trim().length > 0;
const positive = value => Number.isFinite(value) && value > 0;
const nonNegative = value => Number.isFinite(value) && value >= 0;

export function createVideoIndexPlan({ jobId, requestId, sourceReference, inspectionReport, selectedVideoStreamIndex, includePacketOffsets = true, indexFormat = "keyframe_index", memoryBudgetBytes = 32 * 1024 * 1024 } = {}) {
  if (!isText(jobId) || !isText(requestId) || !isText(sourceReference)) throw new TypeError("jobId, requestId, and durable sourceReference are required.");
  if (!isRecord(inspectionReport) || inspectionReport.jobId !== jobId || !Array.isArray(inspectionReport.streams)) throw new TypeError("A matching source inspection report is required.");
  if (!VIDEO_INDEX_FORMATS.includes(indexFormat)) throw new RangeError("Unsupported video index format.");
  const stream = inspectionReport.streams.find(item => item?.type === "video" && item.index === selectedVideoStreamIndex);
  if (!stream) throw new RangeError("The selected video stream does not exist in the inspection report.");
  if (!positive(stream.width) || !positive(stream.height)) throw new RangeError("The selected video stream must have valid dimensions.");
  if (stream.durationMs != null && !positive(stream.durationMs)) throw new RangeError("The selected video stream has invalid duration metadata.");
  const decodePolicy = createVideoDecodePolicy({ sourceWidth: stream.width, sourceHeight: stream.height, memoryBudgetBytes });
  return Object.freeze({
    contractVersion: VIDEO_INDEX_VERSION,
    jobId,
    requestId,
    sourceReference,
    sourceStream: Object.freeze({
      index: stream.index,
      codec: stream.codec ?? null,
      profile: stream.profile ?? null,
      width: stream.width,
      height: stream.height,
      startTimeMs: stream.startTimeMs ?? null,
      durationMs: stream.durationMs ?? inspectionReport.durationMs ?? null,
      timeBase: stream.timeBase ?? null,
      frameRate: stream.frameRate ?? null,
      averageFrameRate: stream.averageFrameRate ?? null,
      variableFrameRate: stream.variableFrameRate ?? null,
      rotationDegrees: stream.rotationDegrees ?? 0,
      pixelAspectRatio: stream.pixelAspectRatio ?? null,
      colorMetadata: stream.colorMetadata ?? null
    }),
    index: Object.freeze({ format: indexFormat, includePacketOffsets: Boolean(includePacketOffsets), preservePtsAndDts: true, preserveSourceTimeBase: true, includeRandomAccessPoints: true, presentationOrder: true }),
    decodePolicy,
    execution: Object.freeze({ localOnly: true, networkRequired: false, realtimePlaybackRequired: false, sourceMustRemainUnmodified: true, decodeAllFrames: false })
  });
}

export function validateVideoIndexCapabilities(capabilities, plan) {
  if (!isRecord(capabilities) || !isRecord(plan)) return { supported: false, reasons: ["Capability report or video index plan is invalid."] };
  const reasons = [];
  reasons.push(...validateVideoDecodePolicy(plan.decodePolicy).reasons);
  if (capabilities.localProcessing !== true) reasons.push("Adapter does not confirm local processing.");
  if (capabilities.realtimePlaybackRequired === true) reasons.push("Video indexing cannot depend on real-time playback.");
  if (capabilities.timestampPreservation !== true) reasons.push("Adapter cannot confirm source timestamp preservation.");
  if (capabilities.keyframeIndexing !== true) reasons.push("Adapter does not support keyframe indexing.");
  if (plan.index.includePacketOffsets && capabilities.packetOffsets !== true) reasons.push("Adapter cannot provide the requested packet offsets.");
  if (!Array.isArray(capabilities.videoIndexFormats) || !capabilities.videoIndexFormats.includes(plan.index.format)) reasons.push("Requested video index format is not supported.");
  return Object.freeze({ supported: reasons.length === 0, reasons });
}

export function validateVideoIndexResult(result, plan) {
  if (!isRecord(result) || !isRecord(plan)) return { valid: false, reasons: ["Video index result or plan is invalid."] };
  const reasons = [], warnings = [];
  if (result.contractVersion !== VIDEO_INDEX_VERSION || result.jobId !== plan.jobId || result.requestId !== plan.requestId) reasons.push("Video index identifiers or contract version do not match.");
  if (result.status !== "completed") reasons.push("Video indexing has not completed successfully.");
  if (!isText(result.indexArtifactReference)) reasons.push("Verified keyframe index artifact is missing.");
  if (result.sourceStreamIndex !== plan.sourceStream.index) reasons.push("Indexed stream does not match the requested video stream.");
  if (!positive(result.width) || !positive(result.height)) reasons.push("Indexed video dimensions are invalid.");
  if (!positive(result.durationMs)) reasons.push("Indexed video duration is invalid.");
  if (!isText(result.timeBase)) reasons.push("Original stream time base was not preserved.");
  if (result.timestampsPreserved !== true) reasons.push("Source presentation/decode timestamps were not confirmed.");
  if (result.sourceModified === true) reasons.push("The source file must remain unmodified.");
  if (!Array.isArray(result.keyframes)) reasons.push("Keyframe inventory is missing.");
  else {
    let previousPresentationMs = -Infinity;
    for (let i = 0; i < result.keyframes.length; i++) {
      const frame = result.keyframes[i];
      if (!isRecord(frame) || !Number.isInteger(frame.pts) || !Number.isInteger(frame.dts) || !nonNegative(frame.timestampMs) || frame.randomAccess !== true) {
        reasons.push("Keyframe entry " + i + " is missing valid timestamps or random-access metadata.");
        continue;
      }
      if (frame.timestampMs < previousPresentationMs) reasons.push("Keyframes must be ordered by presentation timestamp.");
      previousPresentationMs = frame.timestampMs;
      if (plan.index.includePacketOffsets && !nonNegative(frame.packetOffset)) reasons.push("Keyframe entry " + i + " is missing its requested packet offset.");
    }
    if (result.keyframes.length === 0) warnings.push("No random-access keyframes were found; seeking or frame extraction may be limited.");
  }
  if (result.indexComplete !== true) reasons.push("The adapter did not confirm that the keyframe index is complete.");
  if (result.decodeAllFrames === true) warnings.push("The adapter decoded every frame; this is not the expected indexing-only path.");
  return Object.freeze({ valid: reasons.length === 0, reasons: [...new Set(reasons)], warnings });
}
