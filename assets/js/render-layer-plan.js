// ViralCut render layer and overlay plan, Phase 8 Step 71.
// Combines timeline crop motion with approved overlay placements; it does not render pixels.
import { validateClipTimeline } from "./clip-timeline.js";
import { validateOverlayPlacement } from "./composition-safe-zones.js";

export const RENDER_LAYERS_VERSION = 1;
const isRecord = value => value !== null && typeof value === "object" && !Array.isArray(value);
const isText = value => typeof value === "string" && value.trim().length > 0;
const finite = value => Number.isFinite(value);
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const unique = values => [...new Set(values)];

const fail = reasons => Object.freeze({
  contractVersion: RENDER_LAYERS_VERSION,
  valid: false,
  status: "invalid",
  reasons: Object.freeze(unique(reasons)),
  layers: Object.freeze([])
});

function interpolateCrop(keyframes, timeMs) {
  let rightIndex = keyframes.findIndex(frame => frame.timelineTimeMs >= timeMs);
  if (rightIndex < 0) rightIndex = keyframes.length - 1;
  const right = keyframes[rightIndex];
  const left = keyframes[Math.max(0, rightIndex - 1)];
  if (left === right || right.timelineTimeMs === left.timelineTimeMs) return left.crop;
  const ratio = clamp((timeMs - left.timelineTimeMs) / (right.timelineTimeMs - left.timelineTimeMs), 0, 1);
  return Object.freeze({
    x: left.crop.x + (right.crop.x - left.crop.x) * ratio,
    y: left.crop.y + (right.crop.y - left.crop.y) * ratio,
    width: left.crop.width + (right.crop.width - left.crop.width) * ratio,
    height: left.crop.height + (right.crop.height - left.crop.height) * ratio
  });
}

export function createRenderLayerPlan({
  timeline, renderRequest, overlays = [], protectedSubjectRegions = []
} = {}) {
  const reasons = [];
  if (!isRecord(timeline) || !isRecord(renderRequest)) {
    throw new TypeError("An assembled clip timeline and matching render request are required.");
  }
  const timelineCheck = validateClipTimeline(timeline, renderRequest);
  if (!timelineCheck.valid) reasons.push(...timelineCheck.reasons);
  if (!Array.isArray(overlays) || !Array.isArray(protectedSubjectRegions)) {
    reasons.push("Overlay and protected-subject inputs must be arrays.");
  }
  if (reasons.length) return fail(reasons);

  const videoTrack = timeline.tracks.find(track => track.kind === "video");
  const guides = videoTrack.compositionGuides;
  if (!isRecord(guides) || guides.contractVersion !== 1 ||
      guides.jobId !== timeline.jobId || guides.sourceFingerprint !== timeline.sourceFingerprint ||
      guides.presetName !== timeline.preset) {
    return fail(["Composition guides must match the approved timeline, source, and output preset."]);
  }

  const seenIds = new Set();
  const plannedOverlays = [];
  for (let index = 0; index < overlays.length; index += 1) {
    const overlay = overlays[index];
    if (!isRecord(overlay) || !isText(overlay.id) || seenIds.has(overlay.id)) {
      reasons.push("Every overlay requires a unique stable ID.");
      continue;
    }
    seenIds.add(overlay.id);
    if (!["title", "caption", "lowerThird", "callToAction", "sticker", "watermark"].includes(overlay.type)) {
      reasons.push("Overlay " + overlay.id + " uses an unsupported overlay type.");
      continue;
    }
    if (!isText(overlay.content) && !isText(overlay.assetReference)) {
      reasons.push("Overlay " + overlay.id + " requires text content or a local asset reference.");
      continue;
    }
    const startMs = overlay.startMs ?? 0;
    const endMs = overlay.endMs ?? timeline.durationMs;
    if (!finite(startMs) || !finite(endMs) || startMs < 0 || endMs <= startMs ||
        endMs > timeline.durationMs) {
      reasons.push("Overlay " + overlay.id + " has invalid clip-relative timing.");
      continue;
    }
    const zone = overlay.zone ? guides.zones?.[overlay.zone] : null;
    const placement = overlay.placement || zone;
    if (!isRecord(placement)) {
      reasons.push("Overlay " + overlay.id + " requires a known composition zone or explicit placement.");
      continue;
    }
    const placementCheck = validateOverlayPlacement(placement, guides);
    if (!placementCheck.valid) {
      reasons.push(...placementCheck.reasons.map(reason => "Overlay " + overlay.id + ": " + reason));
      continue;
    }
    const subjectHits = protectedSubjectRegions.filter(region =>
      region && finite(region.startMs) && finite(region.endMs) &&
      region.startMs < endMs && region.endMs > startMs &&
      isRecord(region.box) &&
      placement.x < region.box.x + region.box.width && placement.x + placement.width > region.box.x &&
      placement.y < region.box.y + region.box.height && placement.y + placement.height > region.box.y
    );
    if (subjectHits.length && overlay.allowSubjectOverlap !== true) {
      reasons.push("Overlay " + overlay.id + " overlaps a protected subject region during its display interval.");
      continue;
    }
    plannedOverlays.push(Object.freeze({
      id: overlay.id,
      kind: "overlay",
      type: overlay.type,
      content: overlay.content ?? null,
      assetReference: overlay.assetReference ?? null,
      zone: overlay.zone ?? null,
      placement: Object.freeze({
        x: placement.x, y: placement.y, width: placement.width, height: placement.height,
        coordinateSpace: "normalized_output_frame"
      }),
      style: Object.freeze({ ...(isRecord(overlay.style) ? overlay.style : {}) }),
      startMs,
      endMs,
      zIndex: Number.isInteger(overlay.zIndex) ? overlay.zIndex : 10,
      allowSubjectOverlap: overlay.allowSubjectOverlap === true
    }));
  }
  if (reasons.length) return fail(reasons);

  const cropLayer = Object.freeze({
    id: timeline.timelineId + ":crop",
    kind: "transform",
    sourceTrackId: videoTrack.id,
    keyframes: videoTrack.cropKeyframes,
    interpolation: "linear_between_approved_keyframes",
    timestampSpace: "clip_relative_milliseconds",
    cropAppliedBeforeOverlays: true
  });
  const orderedLayers = [cropLayer, ...plannedOverlays].sort((a, b) =>
    a.kind === "transform" ? -1 : b.kind === "transform" ? 1 : a.zIndex - b.zIndex
  );

  return Object.freeze({
    contractVersion: RENDER_LAYERS_VERSION,
    valid: true,
    status: "planned",
    timelineId: timeline.timelineId,
    jobId: timeline.jobId,
    requestId: timeline.requestId,
    clipId: timeline.clipId,
    sourceFingerprint: timeline.sourceFingerprint,
    durationMs: timeline.durationMs,
    output: timeline.output,
    layers: Object.freeze(orderedLayers),
    composition: Object.freeze({
      order: Object.freeze(["decode_source_frame", "apply_crop_transform", "draw_overlays", "encode_output_frame"]),
      cropInterpolation: "linear",
      overlayCoordinates: "normalized_output_frame",
      overlayTimes: "clip_relative_milliseconds",
      subjectOverlapRequiresExplicitOverride: true,
      preserveSourceAspectAndTimestampMetadata: true
    }),
    execution: Object.freeze({
      localOnly: true,
      networkRequired: false,
      realtimePlaybackRequired: false,
      rendersPixels: false,
      startsRendering: false,
      sourceMustRemainUnmodified: true
    })
  });
}

export function validateRenderLayerPlan(plan, timeline, renderRequest) {
  const reasons = [];
  if (!isRecord(plan) || !isRecord(timeline) || !isRecord(renderRequest)) {
    return Object.freeze({ valid: false, reasons: Object.freeze(["Render layer plan, timeline, or request is invalid."]) });
  }
  if (plan.contractVersion !== RENDER_LAYERS_VERSION || plan.status !== "planned" ||
      plan.timelineId !== timeline.timelineId || plan.jobId !== timeline.jobId ||
      plan.requestId !== timeline.requestId || plan.clipId !== timeline.clipId ||
      plan.sourceFingerprint !== timeline.sourceFingerprint || plan.durationMs !== timeline.durationMs) {
    reasons.push("Render layer plan identity does not match the approved timeline.");
  }
  const timelineCheck = validateClipTimeline(timeline, renderRequest);
  if (!timelineCheck.valid) reasons.push(...timelineCheck.reasons);
  if (!Array.isArray(plan.layers) || plan.layers[0]?.kind !== "transform" ||
      plan.layers[0]?.interpolation !== "linear_between_approved_keyframes") {
    reasons.push("A crop transform layer with approved keyframe interpolation is required.");
  }
  const ids = new Set();
  for (const layer of plan.layers || []) {
    if (!isRecord(layer) || !isText(layer.id) || ids.has(layer.id)) {
      reasons.push("Render layer IDs must be present and unique.");
      break;
    }
    ids.add(layer.id);
    if (layer.kind === "overlay" && (!finite(layer.startMs) || !finite(layer.endMs) ||
        layer.startMs < 0 || layer.endMs > timeline.durationMs || layer.endMs <= layer.startMs)) {
      reasons.push("An overlay layer has invalid clip-relative timing.");
      break;
    }
  }
  if (plan.execution?.localOnly !== true || plan.execution?.networkRequired !== false ||
      plan.execution?.rendersPixels !== false || plan.execution?.startsRendering !== false ||
      plan.execution?.sourceMustRemainUnmodified !== true) {
    reasons.push("Layer planning must remain local, non-rendering, and source-preserving.");
  }
  return Object.freeze({ valid: reasons.length === 0, reasons: Object.freeze(unique(reasons)) });
}
