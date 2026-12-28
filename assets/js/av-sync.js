// ViralCut audio/video synchronization contract, Phase 4 Step 31.
// Defines a common source timeline and synchronization checks. It does not mux or decode media.
export const AV_SYNC_VERSION = 1;
const isRecord = value => value !== null && typeof value === "object" && !Array.isArray(value);
const isText = value => typeof value === "string" && value.trim().length > 0;
const finite = value => Number.isFinite(value);
const positive = value => finite(value) && value > 0;

export function createAvSyncPlan({ jobId, requestId, sourceReference, audio, video, maxDriftMs = 40, allowDurationDifferenceMs = 250 } = {}) {
  if (![jobId, requestId, sourceReference].every(isText)) throw new TypeError("jobId, requestId, and durable sourceReference are required.");
  if (!isRecord(audio) || !isRecord(video)) throw new TypeError("Audio and video timeline metadata are required.");
  if (!isText(audio.artifactReference) || !isText(video.indexArtifactReference)) throw new TypeError("Verified audio and video index artifact references are required.");
  for (const [name, timeline] of [["audio", audio], ["video", video]]) {
    if (!finite(timeline.startTimeMs) || !positive(timeline.durationMs)) throw new RangeError(name + " start timestamp and positive duration are required.");
    if (timeline.timestampsPreserved !== true) throw new TypeError(name + " source timestamps must be confirmed as preserved.");
  }
  if (!finite(maxDriftMs) || maxDriftMs < 0 || maxDriftMs > 1000) throw new RangeError("maxDriftMs must be between 0 and 1000.");
  if (!finite(allowDurationDifferenceMs) || allowDurationDifferenceMs < 0 || allowDurationDifferenceMs > 10000) throw new RangeError("allowDurationDifferenceMs must be between 0 and 10000.");
  const timelineOriginMs = Math.min(audio.startTimeMs, video.startTimeMs);
  const audioOffsetMs = audio.startTimeMs - timelineOriginMs;
  const videoOffsetMs = video.startTimeMs - timelineOriginMs;
  const overlapStartMs = Math.max(audioOffsetMs, videoOffsetMs);
  const overlapEndMs = Math.min(audioOffsetMs + audio.durationMs, videoOffsetMs + video.durationMs);
  return Object.freeze({
    contractVersion: AV_SYNC_VERSION,
    jobId,
    requestId,
    sourceReference,
    timeline: Object.freeze({ unit: "milliseconds", origin: "earliest_selected_stream_presentation_timestamp", originSourceTimeMs: timelineOriginMs, preserveOriginalPtsAndTimeBases: true }),
    audio: Object.freeze({ artifactReference: audio.artifactReference, startTimeMs: audio.startTimeMs, durationMs: audio.durationMs, offsetMs: audioOffsetMs }),
    video: Object.freeze({ indexArtifactReference: video.indexArtifactReference, startTimeMs: video.startTimeMs, durationMs: video.durationMs, offsetMs: videoOffsetMs }),
    overlap: Object.freeze({ startMs: overlapStartMs, endMs: Math.max(overlapStartMs, overlapEndMs), durationMs: Math.max(0, overlapEndMs - overlapStartMs), hasOverlap: overlapEndMs > overlapStartMs }),
    policy: Object.freeze({ maxMeasuredDriftMs: maxDriftMs, allowDurationDifferenceMs, doNotStretchOrResampleToForceSync: true, doNotAssumeConstantFrameRate: true, preserveGapsAndDiscontinuities: true }),
    execution: Object.freeze({ localOnly: true, networkRequired: false, realtimePlaybackRequired: false, sourceMustRemainUnmodified: true })
  });
}

export function validateAvSyncCapabilities(capabilities) {
  if (!isRecord(capabilities)) return { supported: false, reasons: ["Synchronization capability report is invalid."] };
  const reasons = [];
  if (capabilities.localProcessing !== true) reasons.push("Adapter does not confirm local processing.");
  if (capabilities.timestampPreservation !== true) reasons.push("Adapter cannot preserve source timestamps.");
  if (capabilities.commonTimeline !== true) reasons.push("Adapter cannot align streams to a common source timeline.");
  if (capabilities.variableFrameRateSupport !== true) reasons.push("Adapter does not support variable-frame-rate timestamp handling.");
  if (capabilities.realtimePlaybackRequired === true) reasons.push("Synchronization cannot depend on real-time playback.");
  return Object.freeze({ supported: reasons.length === 0, reasons });
}

export function validateAvSyncResult(result, plan) {
  if (!isRecord(result) || !isRecord(plan)) return { valid: false, reasons: ["Synchronization result or plan is invalid."], warnings: [] };
  const reasons = [], warnings = [];
  if (result.contractVersion !== AV_SYNC_VERSION || result.jobId !== plan.jobId || result.requestId !== plan.requestId) reasons.push("Synchronization identifiers or contract version do not match.");
  if (result.status !== "completed") reasons.push("Synchronization analysis has not completed successfully.");
  if (result.timelineOriginMs !== plan.timeline.originSourceTimeMs) reasons.push("The common timeline origin does not match the plan.");
  if (result.audioArtifactReference !== plan.audio.artifactReference || result.videoIndexArtifactReference !== plan.video.indexArtifactReference) reasons.push("Synchronization result references different source artifacts.");
  if (result.timestampsPreserved !== true) reasons.push("Original stream timestamps were not preserved.");
  if (result.sourceModified === true) reasons.push("The original source must remain unmodified.");
  if (!finite(result.measuredDriftMs) || result.measuredDriftMs < 0) reasons.push("Measured synchronization drift is missing or invalid.");
  else if (result.measuredDriftMs > plan.policy.maxMeasuredDriftMs) reasons.push("Measured synchronization drift exceeds the permitted tolerance.");
  if (!finite(result.audioOffsetMs) || Math.abs(result.audioOffsetMs - plan.audio.offsetMs) > plan.policy.maxMeasuredDriftMs) reasons.push("Audio offset differs from the source timeline.");
  if (!finite(result.videoOffsetMs) || Math.abs(result.videoOffsetMs - plan.video.offsetMs) > plan.policy.maxMeasuredDriftMs) reasons.push("Video offset differs from the source timeline.");
  if (finite(result.durationDifferenceMs) && Math.abs(result.durationDifferenceMs) > plan.policy.allowDurationDifferenceMs) warnings.push("Audio and video durations differ beyond the configured review threshold.");
  if (result.variableFrameRateHandled !== true) warnings.push("Variable-frame-rate handling was not explicitly confirmed.");
  if (result.discontinuitiesPreserved !== true) warnings.push("Timestamp gaps or discontinuities were not explicitly confirmed as preserved.");
  if (result.forcedTimeStretch === true) reasons.push("The adapter altered playback duration to force synchronization.");
  return Object.freeze({ valid: reasons.length === 0, reasons: [...new Set(reasons)], warnings: [...new Set(warnings)] });
}
