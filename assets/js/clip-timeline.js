// ViralCut clip timeline assembly, Phase 8 Step 68.
// Converts an explicitly approved crop/reframing plan into a source-timestamped render timeline.
// This is timeline planning only; it does not decode, composite, or encode frames.
import { validateVideoReframingWorkflowResult } from "./video-reframing-workflow.js";

export const CLIP_TIMELINE_VERSION = 1;
const isRecord = value => value !== null && typeof value === "object" && !Array.isArray(value);
const isText = value => typeof value === "string" && value.trim().length > 0;
const finite = value => Number.isFinite(value);

const presetForDimensions = (width, height) => {
  const ratio = width / height;
  if (Math.abs(ratio - 9 / 16) <= 0.002) return "vertical";
  if (Math.abs(ratio - 1) <= 0.002) return "square";
  if (Math.abs(ratio - 16 / 9) <= 0.002) return "landscape";
  return null;
};

function invalid(reasons) {
  return Object.freeze({
    contractVersion: CLIP_TIMELINE_VERSION,
    valid: false,
    status: "invalid",
    reasons: Object.freeze([...new Set(reasons)]),
    tracks: Object.freeze([])
  });
}

function cropAt(keyframes, timestampMs) {
  let nearest = keyframes[0];
  for (const frame of keyframes) {
    if (frame.timestampMs > timestampMs) break;
    nearest = frame;
  }
  return nearest;
}

export function assembleClipTimeline({
  timelineId, renderRequest, reframingWorkflowResult,
  approvedReframePlanReference, userApproved = false, presetName = null
} = {}) {
  const reasons = [];
  if (!isText(timelineId) || !isRecord(renderRequest) || !isRecord(reframingWorkflowResult) ||
      !isText(approvedReframePlanReference)) {
    throw new TypeError("Timeline ID, render request, reframing result, and approved plan reference are required.");
  }
  if (userApproved !== true) reasons.push("The user must explicitly approve the reframing preview before timeline assembly.");
  if (renderRequest.contractVersion !== 1 || !isRecord(renderRequest.clip) ||
      !finite(renderRequest.clip.sourceStartMs) || !finite(renderRequest.clip.sourceEndMs) ||
      renderRequest.clip.sourceStartMs < 0 || renderRequest.clip.sourceEndMs <= renderRequest.clip.sourceStartMs ||
      Math.abs(renderRequest.clip.durationMs - (renderRequest.clip.sourceEndMs - renderRequest.clip.sourceStartMs)) > 0.001) {
    reasons.push("Render request clip boundaries are invalid.");
  }
  if (renderRequest.execution?.localOnly !== true || renderRequest.execution?.networkRequired !== false) {
    reasons.push("Render request must be local-only.");
  }
  const workflowCheck = validateVideoReframingWorkflowResult(reframingWorkflowResult, {
    jobId: renderRequest.jobId,
    sourceFingerprint: renderRequest.sourceFingerprint
  });
  if (!workflowCheck.valid) reasons.push(...workflowCheck.reasons.map(reason => "Reframing workflow: " + reason));
  if (reframingWorkflowResult.jobId !== renderRequest.jobId ||
      reframingWorkflowResult.sourceFingerprint !== renderRequest.sourceFingerprint) {
    reasons.push("Reframing workflow and render request must reference the same job and source.");
  }

  const expectedPreset = presetForDimensions(renderRequest.output?.width, renderRequest.output?.height);
  const selectedPreset = presetName || expectedPreset;
  if (!selectedPreset || selectedPreset !== expectedPreset) {
    reasons.push("The selected reframing preset must match the requested output aspect ratio.");
  }
  const plan = reframingWorkflowResult.plans?.find(item => item?.preset === selectedPreset);
  if (!plan || plan.reviewRequired !== true || !isRecord(plan.cropPath) ||
      !isRecord(plan.compositionGuides)) {
    reasons.push("A reviewable crop path and composition guide for the selected preset are required.");
  }
  if (plan?.cropPath?.jobId !== renderRequest.jobId ||
      plan?.cropPath?.sourceFingerprint !== renderRequest.sourceFingerprint) {
    reasons.push("Crop path identity does not match the render source.");
  }
  if (!Array.isArray(plan?.cropPath?.keyframes) || !plan.cropPath.keyframes.length) {
    reasons.push("The approved crop path has no keyframes.");
  }
  if (reasons.length) return invalid(reasons);

  const start = renderRequest.clip.sourceStartMs;
  const end = renderRequest.clip.sourceEndMs;
  const cropFrames = plan.cropPath.keyframes;
  let previous = -Infinity;
  for (const frame of cropFrames) {
    if (!isRecord(frame) || !finite(frame.timestampMs) || frame.timestampMs <= previous ||
        !isRecord(frame.crop) || !["x", "y", "width", "height"].every(key => finite(frame.crop[key]))) {
      reasons.push("Crop keyframes must contain ordered timestamps and finite crop geometry.");
      break;
    }
    previous = frame.timestampMs;
  }
  if (reasons.length) return invalid(reasons);

  const inRange = cropFrames.filter(frame => frame.timestampMs >= start && frame.timestampMs <= end);
  const first = cropAt(cropFrames, start);
  const last = cropAt(cropFrames, end);
  const selectedFrames = [];
  const append = (frame, timestampMs) => {
    const prior = selectedFrames[selectedFrames.length - 1];
    const mapped = Object.freeze({
      timelineTimeMs: timestampMs - start,
      sourceTimeMs: timestampMs,
      crop: frame.crop,
      anchor: frame.anchor,
      trackId: frame.trackId ?? null,
      subjectFound: frame.subjectFound === true
    });
    if (!prior || prior.timelineTimeMs !== mapped.timelineTimeMs) selectedFrames.push(mapped);
  };
  append(first, start);
  for (const frame of inRange) {
    if (frame.timestampMs > start && frame.timestampMs < end) append(frame, frame.timestampMs);
  }
  append(last, end);

  const durationMs = end - start;
  const videoTrack = Object.freeze({
    id: timelineId + ":video",
    kind: "video",
    sourceReference: renderRequest.sourceReference,
    sourceFingerprint: renderRequest.sourceFingerprint,
    sourceStreamSelection: "selected_video_stream",
    sourceStartMs: start,
    sourceEndMs: end,
    timelineStartMs: 0,
    timelineEndMs: durationMs,
    cropKeyframes: Object.freeze(selectedFrames),
    compositionGuides: plan.compositionGuides,
    preservePresentationTimestamps: true,
    frameRatePolicy: renderRequest.output.frameRateMode
  });
  const tracks = [videoTrack];
  if (renderRequest.audio.include) {
    tracks.push(Object.freeze({
      id: timelineId + ":audio",
      kind: "audio",
      sourceReference: renderRequest.sourceReference,
      sourceFingerprint: renderRequest.sourceFingerprint,
      sourceStreamSelection: "selected_audio_stream",
      sourceStartMs: start,
      sourceEndMs: end,
      timelineStartMs: 0,
      timelineEndMs: durationMs,
      preserveSourceTiming: renderRequest.audio.preserveSourceTiming,
      codec: renderRequest.output.audioCodec
    }));
  }

  return Object.freeze({
    contractVersion: CLIP_TIMELINE_VERSION,
    valid: true,
    status: "review_approved",
    timelineId,
    jobId: renderRequest.jobId,
    requestId: renderRequest.requestId,
    clipId: renderRequest.clipId,
    sourceFingerprint: renderRequest.sourceFingerprint,
    sourceReference: renderRequest.sourceReference,
    approvedReframePlanReference,
    preset: selectedPreset,
    durationMs,
    output: renderRequest.output,
    tracks: Object.freeze(tracks),
    assembly: Object.freeze({
      sourceTimebase: "milliseconds_on_original_source_timeline",
      timelineStartsAtZero: true,
      sourcePresentationTimestampsPreserved: true,
      audioVideoTracksShareSameSourceInterval: true,
      cropPathInterpolatedByRenderer: false,
      boundaryCropPolicy: "hold_nearest_preceding_keyframe",
      sourceMustRemainUnmodified: true
    }),
    execution: Object.freeze({
      localOnly: true,
      networkRequired: false,
      realtimePlaybackRequired: false,
      rendersPixels: false,
      startsRendering: false
    })
  });
}

export function validateClipTimeline(timeline, renderRequest) {
  const reasons = [];
  if (!isRecord(timeline) || !isRecord(renderRequest)) {
    return Object.freeze({ valid: false, reasons: Object.freeze(["Timeline or render request is invalid."]) });
  }
  if (timeline.contractVersion !== CLIP_TIMELINE_VERSION ||
      timeline.jobId !== renderRequest.jobId || timeline.requestId !== renderRequest.requestId ||
      timeline.clipId !== renderRequest.clipId ||
      timeline.sourceFingerprint !== renderRequest.sourceFingerprint ||
      timeline.sourceReference !== renderRequest.sourceReference) {
    reasons.push("Timeline identity does not match the render request.");
  }
  const expectedDuration = renderRequest.clip?.sourceEndMs - renderRequest.clip?.sourceStartMs;
  if (!finite(timeline.durationMs) || Math.abs(timeline.durationMs - expectedDuration) > 0.001) {
    reasons.push("Timeline duration does not match the requested source interval.");
  }
  if (timeline.status !== "review_approved" || !Array.isArray(timeline.tracks) ||
      !timeline.tracks.some(track => track.kind === "video")) {
    reasons.push("An approved timeline with a video track is required.");
  }
  const expectedKinds = renderRequest.audio?.include ? ["video", "audio"] : ["video"];
  if (JSON.stringify(timeline.tracks?.map(track => track.kind)) !== JSON.stringify(expectedKinds)) {
    reasons.push("Timeline track selection does not match the requested audio policy.");
  }
  for (const track of timeline.tracks || []) {
    if (!isRecord(track) || track.sourceStartMs !== renderRequest.clip.sourceStartMs ||
        track.sourceEndMs !== renderRequest.clip.sourceEndMs ||
        track.timelineStartMs !== 0 || track.timelineEndMs !== expectedDuration ||
        track.sourceFingerprint !== renderRequest.sourceFingerprint) {
      reasons.push("A timeline track has inconsistent source or timeline boundaries.");
      break;
    }
  }
  const video = timeline.tracks?.find(track => track.kind === "video");
  if (video && (!Array.isArray(video.cropKeyframes) || video.cropKeyframes.length < 2 ||
      video.cropKeyframes[0].timelineTimeMs !== 0 ||
      video.cropKeyframes[video.cropKeyframes.length - 1].timelineTimeMs !== expectedDuration)) {
    reasons.push("Video crop keyframes must cover the complete clip timeline.");
  }
  if (timeline.execution?.localOnly !== true || timeline.execution?.networkRequired !== false ||
      timeline.execution?.rendersPixels !== false || timeline.execution?.startsRendering !== false) {
    reasons.push("Timeline assembly must not perform rendering or network processing.");
  }
  if (timeline.assembly?.sourceMustRemainUnmodified !== true ||
      timeline.assembly?.sourcePresentationTimestampsPreserved !== true) {
    reasons.push("Timeline must preserve source timestamps and leave the source unchanged.");
  }
  return Object.freeze({ valid: reasons.length === 0, reasons: Object.freeze([...new Set(reasons)]) });
}
