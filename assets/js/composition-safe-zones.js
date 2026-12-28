// ViralCut composition and caption safe-zone planning, Phase 7 Step 64.
// Returns normalized overlay guides; it does not render text or alter video pixels.
export const COMPOSITION_GUIDE_VERSION = 1;
const isRecord = value => value !== null && typeof value === "object" && !Array.isArray(value);
const finite = value => Number.isFinite(value);
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

export const COMPOSITION_PRESETS = Object.freeze({
  vertical: Object.freeze({ width: 9, height: 16, top: 0.12, bottom: 0.22, left: 0.07, right: 0.07 }),
  square: Object.freeze({ width: 1, height: 1, top: 0.08, bottom: 0.16, left: 0.07, right: 0.07 }),
  landscape: Object.freeze({ width: 16, height: 9, top: 0.08, bottom: 0.14, left: 0.06, right: 0.06 })
});

const ZONE_LAYOUTS = Object.freeze({
  vertical: Object.freeze({
    title: Object.freeze({ x: 0.08, y: 0.15, width: 0.84, height: 0.16, align: "center" }),
    caption: Object.freeze({ x: 0.08, y: 0.58, width: 0.84, height: 0.18, align: "center" }),
    lowerThird: Object.freeze({ x: 0.08, y: 0.76, width: 0.84, height: 0.08, align: "center" }),
    callToAction: Object.freeze({ x: 0.12, y: 0.42, width: 0.76, height: 0.1, align: "center" })
  }),
  square: Object.freeze({
    title: Object.freeze({ x: 0.08, y: 0.1, width: 0.84, height: 0.15, align: "center" }),
    caption: Object.freeze({ x: 0.08, y: 0.55, width: 0.84, height: 0.18, align: "center" }),
    lowerThird: Object.freeze({ x: 0.08, y: 0.76, width: 0.84, height: 0.08, align: "center" }),
    callToAction: Object.freeze({ x: 0.12, y: 0.37, width: 0.76, height: 0.1, align: "center" })
  }),
  landscape: Object.freeze({
    title: Object.freeze({ x: 0.08, y: 0.1, width: 0.84, height: 0.16, align: "center" }),
    caption: Object.freeze({ x: 0.12, y: 0.62, width: 0.76, height: 0.2, align: "center" }),
    lowerThird: Object.freeze({ x: 0.08, y: 0.78, width: 0.84, height: 0.08, align: "left" }),
    callToAction: Object.freeze({ x: 0.3, y: 0.4, width: 0.4, height: 0.1, align: "center" })
  })
});

export function createCompositionGuideRequest({
  jobId, requestId, sourceFingerprint, presetName, outputWidth, outputHeight,
  customSafeMargins = null, includeZones = ["title", "caption", "lowerThird", "callToAction"]
} = {}) {
  if (![jobId, requestId, sourceFingerprint].every(value => typeof value === "string" && value.trim())) {
    throw new TypeError("Composition guide job identity is required.");
  }
  const preset = COMPOSITION_PRESETS[presetName];
  if (!preset) throw new RangeError("A supported vertical, square, or landscape preset is required.");
  if (!Number.isInteger(outputWidth) || outputWidth < 1 || !Number.isInteger(outputHeight) || outputHeight < 1 ||
      Math.abs(outputWidth / outputHeight - preset.width / preset.height) > 0.002) {
    throw new RangeError("Output dimensions must match the selected composition aspect ratio.");
  }
  if (!Array.isArray(includeZones) || !includeZones.length ||
      includeZones.some(zone => !Object.hasOwn(ZONE_LAYOUTS[presetName], zone)) ||
      new Set(includeZones).size !== includeZones.length) {
    throw new RangeError("Select unique supported overlay zones.");
  }
  const margins = customSafeMargins || { top: preset.top, bottom: preset.bottom, left: preset.left, right: preset.right };
  if (!isRecord(margins) || !["top", "bottom", "left", "right"].every(key =>
      finite(margins[key]) && margins[key] >= 0 && margins[key] < 0.5) ||
      margins.left + margins.right >= 0.9 || margins.top + margins.bottom >= 0.9) {
    throw new RangeError("Safe margins must leave a usable output area.");
  }
  return Object.freeze({
    contractVersion: COMPOSITION_GUIDE_VERSION, jobId, requestId, sourceFingerprint,
    presetName, output: Object.freeze({ width: outputWidth, height: outputHeight }),
    safeMargins: Object.freeze({ ...margins }),
    includeZones: Object.freeze([...includeZones]),
    execution: Object.freeze({ localOnly: true, networkRequired: false, rendersPixels: false })
  });
}

export function calculateCompositionGuides(request) {
  if (!isRecord(request) || request.contractVersion !== COMPOSITION_GUIDE_VERSION ||
      !COMPOSITION_PRESETS[request.presetName]) throw new TypeError("A valid composition guide request is required.");
  const m = request.safeMargins;
  const safeFrame = Object.freeze({
    x: m.left, y: m.top, width: 1 - m.left - m.right, height: 1 - m.top - m.bottom
  });
  const zones = {};
  for (const name of request.includeZones) {
    const zone = ZONE_LAYOUTS[request.presetName][name];
    zones[name] = Object.freeze({ ...zone, width: Math.min(zone.width, safeFrame.width), height: Math.min(zone.height, safeFrame.height) });
  }
  return Object.freeze({
    contractVersion: COMPOSITION_GUIDE_VERSION,
    jobId: request.jobId, requestId: request.requestId, sourceFingerprint: request.sourceFingerprint,
    presetName: request.presetName, output: request.output, safeFrame,
    zones: Object.freeze(zones),
    notes: Object.freeze([
      "Platform interface overlays vary by app, device, and app version; these are conservative guides, not guarantees.",
      "Preview captions and titles against the actual footage before export."
    ]),
    execution: request.execution
  });
}

export function mapSubjectBoxToOutput(subjectBox, cropRect, sourceDimensions) {
  if (!isRecord(subjectBox) || !isRecord(cropRect) || !isRecord(sourceDimensions) ||
      !["x", "y", "width", "height"].every(key => finite(subjectBox[key]) && finite(cropRect[key])) ||
      !finite(sourceDimensions.width) || !finite(sourceDimensions.height) ||
      sourceDimensions.width <= 0 || sourceDimensions.height <= 0 || cropRect.width <= 0 || cropRect.height <= 0) {
    throw new TypeError("A subject box, crop rectangle, and valid source dimensions are required.");
  }
  const left = (subjectBox.x * sourceDimensions.width - cropRect.x) / cropRect.width;
  const top = (subjectBox.y * sourceDimensions.height - cropRect.y) / cropRect.height;
  const right = ((subjectBox.x + subjectBox.width) * sourceDimensions.width - cropRect.x) / cropRect.width;
  const bottom = ((subjectBox.y + subjectBox.height) * sourceDimensions.height - cropRect.y) / cropRect.height;
  return Object.freeze({
    x: clamp(left, 0, 1), y: clamp(top, 0, 1),
    width: clamp(right, 0, 1) - clamp(left, 0, 1),
    height: clamp(bottom, 0, 1) - clamp(top, 0, 1),
    partiallyOutsideCrop: left < 0 || top < 0 || right > 1 || bottom > 1
  });
}

export function validateOverlayPlacement(placement, guides, { avoidSubjectBoxes = [] } = {}) {
  const reasons = [];
  if (!isRecord(placement) || !isRecord(guides) ||
      !["x", "y", "width", "height"].every(key => finite(placement[key])) ||
      placement.width <= 0 || placement.height <= 0) {
    return Object.freeze({ valid: false, reasons: Object.freeze(["Overlay placement and guide data must be valid."]) });
  }
  const safe = guides.safeFrame;
  if (!isRecord(safe) || placement.x < safe.x || placement.y < safe.y ||
      placement.x + placement.width > safe.x + safe.width ||
      placement.y + placement.height > safe.y + safe.height) {
    reasons.push("Overlay placement extends outside the configured safe frame.");
  }
  if (!Array.isArray(avoidSubjectBoxes)) reasons.push("Subject avoidance input must be an array.");
  else for (const box of avoidSubjectBoxes) {
    if (!isRecord(box) || !["x", "y", "width", "height"].every(key => finite(box[key]))) continue;
    const overlaps = placement.x < box.x + box.width && placement.x + placement.width > box.x &&
      placement.y < box.y + box.height && placement.y + placement.height > box.y;
    if (overlaps) reasons.push("Overlay placement overlaps a protected subject region.");
  }
  return Object.freeze({ valid: reasons.length === 0, reasons: Object.freeze(reasons) });
}
