// ViralCut frame extraction and sampling contract, Phase 4 Step 30.
// Creates bounded sample schedules and validates adapter results; it does not decode frames.
export const FRAME_SAMPLING_VERSION = 1;
export const FRAME_SAMPLING_STRATEGIES = Object.freeze(["uniform", "uniform_plus_keyframes"]);
const isRecord = value => value !== null && typeof value === "object" && !Array.isArray(value);
const isText = value => typeof value === "string" && value.trim().length > 0;
const positive = value => Number.isFinite(value) && value > 0;
const positiveInt = value => Number.isInteger(value) && value > 0;
const nonNegative = value => Number.isFinite(value) && value >= 0;

export function createFrameSamplingPlan({ jobId, requestId, sourceReference, inspectionReport, selectedVideoStreamIndex, durationMs, strategy = "uniform_plus_keyframes", intervalMs = 2000, maxFrames = 1200, maxLongSidePx = 640, outputFormat = "jpeg", includeSceneBoundaries = true } = {}) {
  if (!isText(jobId) || !isText(requestId) || !isText(sourceReference)) throw new TypeError("jobId, requestId, and durable sourceReference are required.");
  if (!isRecord(inspectionReport) || inspectionReport.jobId !== jobId || !Array.isArray(inspectionReport.streams)) throw new TypeError("A matching source inspection report is required.");
  if (!FRAME_SAMPLING_STRATEGIES.includes(strategy)) throw new RangeError("Unsupported frame sampling strategy.");
  if (!positive(intervalMs) || intervalMs < 100 || intervalMs > 60000) throw new RangeError("intervalMs must be between 100 and 60000.");
  if (!positiveInt(maxFrames) || maxFrames < 2 || maxFrames > 10000) throw new RangeError("maxFrames must be between 2 and 10000 so both timeline endpoints can be retained.");
  if (!positiveInt(maxLongSidePx) || maxLongSidePx > 4096) throw new RangeError("maxLongSidePx must be between 1 and 4096.");
  if (!["jpeg", "webp", "png"].includes(outputFormat)) throw new RangeError("Unsupported frame image format.");
  const stream = inspectionReport.streams.find(item => item?.type === "video" && item.index === selectedVideoStreamIndex);
  if (!stream) throw new RangeError("The selected video stream does not exist in the inspection report.");
  const resolvedDuration = durationMs ?? stream.durationMs ?? inspectionReport.durationMs;
  if (!positive(resolvedDuration)) throw new RangeError("A positive source duration is required for frame sampling.");
  return Object.freeze({
    contractVersion: FRAME_SAMPLING_VERSION,
    jobId,
    requestId,
    sourceReference,
    sourceStream: Object.freeze({ index: stream.index, width: stream.width, height: stream.height, startTimeMs: stream.startTimeMs ?? 0, durationMs: resolvedDuration, variableFrameRate: stream.variableFrameRate ?? null, rotationDegrees: stream.rotationDegrees ?? 0 }),
    sampling: Object.freeze({ strategy, intervalMs, maxFrames, includeSceneBoundaries: Boolean(includeSceneBoundaries), includeFirstDecodableFrame: true, includeLastDecodableFrame: true, timestampsRelativeToSource: true }),
    frames: Object.freeze({ outputFormat, maxLongSidePx, preserveAspectRatio: true, applyDisplayRotation: true, preserveSourceColorMetadata: true, includeTimestampMetadata: true }),
    execution: Object.freeze({ localOnly: true, networkRequired: false, realtimePlaybackRequired: false, decodeOnDemand: true, sourceMustRemainUnmodified: true })
  });
}

export function buildFrameSampleSchedule({ durationMs, intervalMs = 2000, maxFrames = 1200, keyframes = [], strategy = "uniform_plus_keyframes" } = {}) {
  if (!positive(durationMs) || !positive(intervalMs) || !positiveInt(maxFrames) || maxFrames < 2) throw new RangeError("durationMs and intervalMs must be positive; maxFrames must be at least 2.");
  if (!FRAME_SAMPLING_STRATEGIES.includes(strategy)) throw new RangeError("Unsupported frame sampling strategy.");
  const candidates = new Set([0, durationMs]);
  for (let timestamp = intervalMs; timestamp < durationMs; timestamp += intervalMs) candidates.add(Math.round(timestamp));
  if (strategy === "uniform_plus_keyframes" && Array.isArray(keyframes)) {
    for (const entry of keyframes) if (isRecord(entry) && Number.isFinite(entry.timestampMs) && entry.timestampMs >= 0 && entry.timestampMs <= durationMs) candidates.add(Math.round(entry.timestampMs));
  }
  const ordered = [...candidates].sort((a, b) => a - b);
  if (ordered.length <= maxFrames) return Object.freeze(ordered);
  // Preserve the timeline endpoints while reducing the schedule deterministically.
  const sampled = [];
  for (let i = 0; i < maxFrames; i++) sampled.push(ordered[Math.round(i * (ordered.length - 1) / (maxFrames - 1 || 1))]);
  return Object.freeze([...new Set(sampled)]);
}

export function validateFrameSamplingCapabilities(capabilities, plan) {
  if (!isRecord(capabilities) || !isRecord(plan)) return { supported: false, reasons: ["Capability report or frame plan is invalid."] };
  const reasons = [];
  if (capabilities.localProcessing !== true) reasons.push("Adapter does not confirm local processing.");
  if (capabilities.realtimePlaybackRequired === true) reasons.push("Frame extraction cannot depend on real-time playback.");
  if (capabilities.timestampSeeking !== true) reasons.push("Adapter cannot seek using source timestamps.");
  if (capabilities.onDemandFrameDecode !== true) reasons.push("Adapter cannot decode requested frames on demand.");
  if (!Array.isArray(capabilities.frameOutputFormats) || !capabilities.frameOutputFormats.includes(plan.frames.outputFormat)) reasons.push("Adapter does not support the requested frame output format.");
  if (capabilities.sourceMutation === true) reasons.push("Adapter may modify the original source.");
  return Object.freeze({ supported: reasons.length === 0, reasons });
}

export function validateFrameSamplingResult(result, plan) {
  if (!isRecord(result) || !isRecord(plan)) return { valid: false, reasons: ["Frame result or plan is invalid."] };
  const reasons = [];
  if (result.contractVersion !== FRAME_SAMPLING_VERSION || result.jobId !== plan.jobId || result.requestId !== plan.requestId) reasons.push("Frame result identifiers or contract version do not match.");
  if (result.status !== "completed") reasons.push("Frame extraction has not completed successfully.");
  if (!Array.isArray(result.frames) || result.frames.length === 0) reasons.push("No extracted frame records were returned.");
  else {
    if (result.frames.length > plan.sampling.maxFrames) reasons.push("The returned frame count exceeds the plan limit.");
    const seen = new Set();
    for (const frame of result.frames) {
      if (!isRecord(frame) || !isText(frame.artifactReference) || !nonNegative(frame.timestampMs) || frame.timestampMs > plan.sourceStream.durationMs || !positiveInt(frame.width) || !positiveInt(frame.height)) {
        reasons.push("A frame record is missing its artifact reference, timestamp, or valid dimensions.");
        break;
      }
      if (seen.has(frame.timestampMs)) {
        reasons.push("Frame timestamps must be unique.");
        break;
      }
      if (Math.max(frame.width, frame.height) > plan.frames.maxLongSidePx) {
        reasons.push("A frame exceeds the configured maximum long-side dimension.");
        break;
      }
      seen.add(frame.timestampMs);
    }
  }
  if (result.sourceModified === true) reasons.push("The source file must remain unmodified.");
  if (result.timestampsPreserved !== true) reasons.push("Source-relative frame timestamps were not confirmed.");
  if (result.realtimePlaybackUsed === true) reasons.push("Frame extraction must not require real-time playback.");
  return Object.freeze({ valid: reasons.length === 0, reasons: [...new Set(reasons)] });
}
