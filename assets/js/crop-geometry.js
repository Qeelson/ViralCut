// ViralCut crop geometry contract, Phase 7 Step 62.
// Produces validated source-space crop rectangles; it does not render pixels.
export const CROP_GEOMETRY_CONTRACT_VERSION = 1;
export const CROP_ASPECT_PRESETS = Object.freeze({
  vertical: Object.freeze({ width: 9, height: 16 }),
  square: Object.freeze({ width: 1, height: 1 }),
  landscape: Object.freeze({ width: 16, height: 9 })
});
const isRecord = value => value !== null && typeof value === "object" && !Array.isArray(value);
const isText = value => typeof value === "string" && value.trim().length > 0;
const finite = value => Number.isFinite(value);
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

export function createCropGeometryRequest({
  jobId, requestId, sourceFingerprint, displayWidth, displayHeight,
  aspectPresets = ["vertical"], safeMargins = { top: 0.08, bottom: 0.12, left: 0.05, right: 0.05 },
  preferredAnchor = { x: 0.5, y: 0.5 }
} = {}) {
  if (![jobId, requestId, sourceFingerprint].every(isText)) {
    throw new TypeError("Job identity and source fingerprint are required.");
  }
  if (!Number.isInteger(displayWidth) || displayWidth < 1 || !Number.isInteger(displayHeight) || displayHeight < 1) {
    throw new RangeError("Display-oriented source dimensions must be positive integers.");
  }
  if (!Array.isArray(aspectPresets) || !aspectPresets.length ||
      aspectPresets.some(name => !Object.hasOwn(CROP_ASPECT_PRESETS, name)) ||
      new Set(aspectPresets).size !== aspectPresets.length) {
    throw new RangeError("Select unique supported output aspect presets.");
  }
  if (!isRecord(safeMargins) || !["top", "bottom", "left", "right"].every(key =>
      finite(safeMargins[key]) && safeMargins[key] >= 0 && safeMargins[key] < 0.5) ||
      safeMargins.left + safeMargins.right >= 0.9 || safeMargins.top + safeMargins.bottom >= 0.9) {
    throw new RangeError("Safe margins must be finite fractions that leave a usable frame.");
  }
  if (!isRecord(preferredAnchor) || !finite(preferredAnchor.x) || !finite(preferredAnchor.y) ||
      preferredAnchor.x < 0 || preferredAnchor.x > 1 || preferredAnchor.y < 0 || preferredAnchor.y > 1) {
    throw new RangeError("Preferred crop anchor must be normalized to the source frame.");
  }
  return Object.freeze({
    contractVersion: CROP_GEOMETRY_CONTRACT_VERSION,
    jobId, requestId, sourceFingerprint,
    source: Object.freeze({ width: displayWidth, height: displayHeight, coordinates: "display_oriented_pixels" }),
    aspectPresets: Object.freeze(aspectPresets.map(name => Object.freeze({
      name, ratioWidth: CROP_ASPECT_PRESETS[name].width, ratioHeight: CROP_ASPECT_PRESETS[name].height
    }))),
    safeMargins: Object.freeze({ ...safeMargins }),
    preferredAnchor: Object.freeze({ x: preferredAnchor.x, y: preferredAnchor.y }),
    execution: Object.freeze({ localOnly: true, networkRequired: false, sourceMustRemainUnmodified: true, rendersPixels: false })
  });
}

export function calculateCropGeometry(request, presetName, anchor = request?.preferredAnchor) {
  if (!isRecord(request) || request.contractVersion !== CROP_GEOMETRY_CONTRACT_VERSION ||
      !request.aspectPresets.some(item => item.name === presetName) || !isRecord(anchor) ||
      !finite(anchor.x) || !finite(anchor.y)) {
    throw new TypeError("A valid crop request, selected preset, and normalized anchor are required.");
  }
  const { width: sourceWidth, height: sourceHeight } = request.source;
  const preset = request.aspectPresets.find(item => item.name === presetName);
  const targetRatio = preset.ratioWidth / preset.ratioHeight;
  const sourceRatio = sourceWidth / sourceHeight;
  const margin = request.safeMargins;
  const minX = margin.left * sourceWidth;
  const minY = margin.top * sourceHeight;
  const safeWidth = sourceWidth * (1 - margin.left - margin.right);
  const safeHeight = sourceHeight * (1 - margin.top - margin.bottom);
  let cropWidth = safeWidth;
  let cropHeight = safeHeight;
  if (safeWidth / safeHeight > targetRatio) cropWidth = safeHeight * targetRatio;
  else cropHeight = safeWidth / targetRatio;
  const maxSafeX = (1 - margin.right) * sourceWidth - cropWidth;
  const maxSafeY = (1 - margin.bottom) * sourceHeight - cropHeight;
  const centerX = clamp(anchor.x, 0, 1) * sourceWidth;
  const centerY = clamp(anchor.y, 0, 1) * sourceHeight;
  const x = clamp(centerX - cropWidth / 2, minX, maxSafeX);
  const y = clamp(centerY - cropHeight / 2, minY, maxSafeY);
  return Object.freeze({
    preset: presetName,
    source: Object.freeze({ width: sourceWidth, height: sourceHeight }),
    crop: Object.freeze({ x, y, width: cropWidth, height: cropHeight }),
    targetAspectRatio: targetRatio,
    actualAspectRatio: cropWidth / cropHeight,
    anchor: Object.freeze({ x: (x + cropWidth / 2) / sourceWidth, y: (y + cropHeight / 2) / sourceHeight }),
    safeMarginsApplied: true,
    requiresUpscale: cropWidth < 1 || cropHeight < 1
  });
}

export function validateCropGeometry(geometry, request) {
  const reasons = [];
  if (!isRecord(geometry) || !isRecord(request)) {
    return Object.freeze({ valid: false, reasons: Object.freeze(["Crop geometry or request is invalid."]) });
  }
  const preset = request.aspectPresets.find(item => item.name === geometry.preset);
  if (!preset) reasons.push("Crop geometry uses an unrequested output preset.");
  if (!isRecord(geometry.source) || geometry.source.width !== request.source.width || geometry.source.height !== request.source.height) {
    reasons.push("Crop source dimensions do not match the request.");
  }
  const crop = geometry.crop;
  if (!isRecord(crop) || !["x", "y", "width", "height"].every(key => finite(crop[key]))) {
    reasons.push("Crop rectangle must contain finite coordinates and dimensions.");
  } else {
    if (crop.x < 0 || crop.y < 0 || crop.width <= 0 || crop.height <= 0 ||
        crop.x + crop.width > request.source.width + 0.001 ||
        crop.y + crop.height > request.source.height + 0.001) {
      reasons.push("Crop rectangle must remain fully inside the source frame.");
    }
    if (preset && Math.abs(crop.width / crop.height - preset.ratioWidth / preset.ratioHeight) > 0.002) {
      reasons.push("Crop rectangle does not match the selected aspect ratio.");
    }
    const m = request.safeMargins;
    if (crop.x + 0.001 < m.left * request.source.width ||
        crop.y + 0.001 < m.top * request.source.height ||
        crop.x + crop.width > (1 - m.right) * request.source.width + 0.001 ||
        crop.y + crop.height > (1 - m.bottom) * request.source.height + 0.001) {
      reasons.push("Crop rectangle violates the configured safe margins.");
    }
  }
  return Object.freeze({ valid: reasons.length === 0, reasons: Object.freeze(reasons) });
}
