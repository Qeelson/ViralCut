// ViralCut video extraction and keyframe-index contract, Phase 4 Step 29.
// Defines a platform-neutral plan and validators. It does not demux or decode video.
export const VIDEO_PIPELINE_VERSION = 1;
export const VIDEO_PIPELINE_OUTPUTS = Object.freeze(["keyframe_index", "source_packets"]);
const isRecord = value => value !== null && typeof value === "object" && !Array.isArray(value);
const isText = value => typeof value === "string" && value.trim().length > 0;
const positiveInt = value => Number.isInteger(value) && value > 0;
const nonNegative = value => Number.isFinite(value) && value >= 0;

export function createVideoPipelinePlan({ jobId, requestId, sourceReference, inspectionReport, selectedVideoStreamIndex, output = "keyframe_index", includePacketIndex = true, probeIntervalMs = 1000, maxIndexEntries = 200000 } = {}) {
  if (!isText(jobId) || !isText(requestId) || !isText(sourceReference)) throw new TypeError("jobId, requestId, and durable sourceReference are required.");
  if (!isRecord(inspectionReport) || inspectionReport.jobId !== jobId || !Array.isArray(inspectionReport.streams)) throw new TypeError("A matching source inspection report is required.");
  if (!VIDEO_PIPELINE_OUTPUTS.includes(output)) throw new RangeError("Unsupported video pipeline output.");
  if (!positiveInt(probeIntervalMs) || probeIntervalMs > 10000) throw new RangeError("probeIntervalMs must be between 1 and 10000.");
  if (!positiveInt(maxIndexEntries) || maxIndexEntries > 1000000) throw new RangeError("maxIndexEntries must be between 1 and 1000000.");
  const stream = inspectionReport.streams.find(item => item?.type === "video" && item.index === selectedVideoStreamIndex);
  if (!stream) throw new RangeError("The selected video stream does not exist in the inspection report.");
  if (!positiveInt(stream.width) || !positiveInt(stream.height)) throw new RangeError("The selected video stream must have valid dimensions.");
  if (stream.durationMs != null && !nonNegative(stream.durationMs)) throw new RangeError("The selected video stream has invalid duration metadata.");
  return Object.freeze({
    contractVersion: VIDEO_PIPELINE_VERSION,
    jobId,
    requestId,
    sourceReference,
    sourceStream: Object.freeze({
      index: stream.index,
      codec: stream.codec ?? null,
      width: stream.width,
      height: stream.height,
      startTimeMs: stream.startTimeMs ?? null,
      durationMs: stream.durationMs ?? inspectionReport.durationMs ?? null,
      frameRate: stream.frameRate ?? null,
      averageFrameRate: stream.averageFrameRate ?? null,
      variableFrameRate: stream.variableFrameRate ?? null,
      rotationDegrees: stream.rotationDegrees ?? 0,
      displayAspectRatio: stream.displayAspectRatio ?? null,
      pixelAspectRatio: stream.pixelAspectRatio ?? null,
      colorPrimaries: stream.colorPrimaries ?? null,
      colorTransfer: stream.colorTransfer ?? null,
      colorSpace: stream.colorSpace ?? null,
      bitDepth: stream.bitDepth ?? null
    }),
    output,
    keyframeIndex: Object.freeze({ required: true, includePacketIndex: Boolean(includePacketIndex), includeByteOffsetsWhenAvailable: true, timestampsRelativeToSource: true, preserveOriginalTimeBase: true, probeIntervalMs, maxEntries: maxIndexEntries }),
    frameDecoding: Object.freeze({ decodeAllFrames: false, decodeOnDemand: true, preservePresentationTimestamps: true, applyRotationOnlyAsDisplayTransform: true }),
    execution: Object.freeze({ localOnly: true, networkRequired: false, realtimePlaybackRequired: false, sourceMustRemainUnmodified: true })
  });
}

export function validateVideoPipelineCapabilities(capabilities, plan) {
  if (!isRecord(capabilities) || !isRecord(plan)) return { supported: false, reasons: ["Capability report or video plan is invalid."] };
  const reasons = [];
  if (capabilities.localProcessing !== true) reasons.push("Adapter does not confirm local processing.");
  if (capabilities.realtimePlaybackRequired === true) reasons.push("Video indexing cannot depend on real-time playback.");
  if (capabilities.keyframeIndexing !== true) reasons.push("Adapter cannot create a source keyframe index.");
  if (capabilities.timestampPreservation !== true) reasons.push("Adapter cannot confirm presentation timestamp preservation.");
  if (plan.keyframeIndex.includePacketIndex && capabilities.packetIndexing !== true) reasons.push("Adapter cannot provide the requested packet index.");
  if (capabilities.sourceMutation === true) reasons.push("Adapter may modify the original source.");
  return Object.freeze({ supported: reasons.length === 0, reasons });
}

export function validateVideoPipelineResult(result, plan) {
  if (!isRecord(result) || !isRecord(plan)) return { valid: false, reasons: ["Video result or plan is invalid."] };
  const reasons = [];
  if (result.contractVersion !== VIDEO_PIPELINE_VERSION || result.jobId !== plan.jobId || result.requestId !== plan.requestId) reasons.push("Video result identifiers or contract version do not match.");
  if (result.status !== "completed") reasons.push("Video pipeline has not completed successfully.");
  if (!isText(result.keyframeIndexArtifactReference)) reasons.push("Verified keyframe-index artifact is missing.");
  if (plan.keyframeIndex.includePacketIndex && !isText(result.packetIndexArtifactReference)) reasons.push("Requested packet-index artifact is missing.");
  if (!Array.isArray(result.keyframes) || result.keyframes.length === 0) reasons.push("Keyframe entries are missing.");
  else {
    let previousTimestamp = -Infinity;
    for (const entry of result.keyframes) {
      if (!isRecord(entry) || !nonNegative(entry.timestampMs) || entry.timestampMs <= previousTimestamp || entry.isKeyframe !== true) {
        reasons.push("Keyframe entries must have strictly increasing source-relative timestamps and be marked as keyframes.");
        break;
      }
      if (entry.byteOffset != null && !nonNegative(entry.byteOffset)) {
        reasons.push("A keyframe byte offset is invalid.");
        break;
      }
      previousTimestamp = entry.timestampMs;
    }
  }
  if (result.durationMs != null && (!Number.isFinite(result.durationMs) || result.durationMs <= 0)) reasons.push("Video duration metadata is invalid.");
  if (result.timestampsPreserved !== true) reasons.push("Original presentation timestamps were not confirmed.");
  if (result.sourceModified === true) reasons.push("The source file must remain unmodified.");
  if (result.fullDecodePerformed === true) reasons.push("The indexing stage must not decode every frame by default.");
  return Object.freeze({ valid: reasons.length === 0, reasons: [...new Set(reasons)] });
}
