// ViralCut source inspection contract, Phase 4 Step 27.
// Defines normalized inspection data and validation. It does not inspect/decode media itself.
export const SOURCE_INSPECTION_VERSION = 1;
export const STREAM_TYPES = Object.freeze(["video", "audio", "subtitle", "data", "attachment", "unknown"]);
export const INSPECTION_STATUSES = Object.freeze(["completed", "completed_with_warnings", "unsupported", "failed"]);
const isRecord = value => value !== null && typeof value === "object" && !Array.isArray(value);
const isText = value => typeof value === "string" && value.trim().length > 0;
const isPositive = value => Number.isFinite(value) && value > 0;
const isNonNegative = value => Number.isFinite(value) && value >= 0;

export function createSourceInspectionRequest({ jobId, sourceReference, includePacketProbe = true, probeDurationMs = 3000 } = {}) {
  if (!isText(jobId)) throw new TypeError("jobId is required.");
  if (!isText(sourceReference)) throw new TypeError("A durable platform-managed sourceReference is required.");
  if (!Number.isFinite(probeDurationMs) || probeDurationMs < 0 || probeDurationMs > 10000) throw new RangeError("probeDurationMs must be between 0 and 10000.");
  return Object.freeze({ contractVersion: SOURCE_INSPECTION_VERSION, requestId: globalThis.crypto?.randomUUID?.() || "inspect-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2), jobId, sourceReference, inspect: Object.freeze({ container: true, streams: true, duration: true, timestamps: true, rotation: true, colorMetadata: true, packetProbe: Boolean(includePacketProbe), probeDurationMs: includePacketProbe ? probeDurationMs : 0 }), execution: Object.freeze({ localOnly: true, networkRequired: false, sourceMustRemainUnmodified: true }) });
}

export function validateSourceInspection(report, request) {
  if (!isRecord(report) || !isRecord(request)) return { valid: false, reasons: ["Inspection report or request is invalid."], warnings: [] };
  const reasons = [], warnings = [];
  if (report.contractVersion !== SOURCE_INSPECTION_VERSION) reasons.push("Unsupported source inspection contract version.");
  if (report.jobId !== request.jobId || report.requestId !== request.requestId) reasons.push("Inspection identifiers do not match the request.");
  if (!INSPECTION_STATUSES.includes(report.status)) reasons.push("Inspection status is missing or invalid.");
  if (!isRecord(report.container) || !isText(report.container.formatName)) reasons.push("Container format was not identified.");
  if (!Array.isArray(report.streams)) reasons.push("Stream inventory is missing.");
  else {
    if (report.streams.some(stream => !isRecord(stream) || !STREAM_TYPES.includes(stream.type))) reasons.push("One or more stream entries are malformed.");
    const indexes = report.streams.map(stream => stream?.index);
    if (indexes.some(index => !Number.isInteger(index) || index < 0)) reasons.push("Every stream must preserve a non-negative original stream index.");
    if (new Set(indexes).size !== indexes.length) reasons.push("Stream indexes must be unique within the source.");
    const videos = report.streams.filter(stream => stream.type === "video"), audios = report.streams.filter(stream => stream.type === "audio");
    if (!videos.length) warnings.push("No video stream was identified.");
    if (!audios.length) warnings.push("No audio stream was identified.");
    for (const stream of videos) {
      if (!isText(stream.codec)) warnings.push("A video stream codec is unknown.");
      if (!isPositive(stream.width) || !isPositive(stream.height)) warnings.push("A video stream has unknown or invalid dimensions.");
      if (stream.durationMs != null && !isNonNegative(stream.durationMs)) reasons.push("A video stream has invalid duration metadata.");
    }
    for (const stream of audios) {
      if (!isText(stream.codec)) warnings.push("An audio stream codec is unknown.");
      if (stream.sampleRateHz != null && !isPositive(stream.sampleRateHz)) reasons.push("An audio stream has invalid sample-rate metadata.");
      if (stream.channelCount != null && !isPositive(stream.channelCount)) reasons.push("An audio stream has invalid channel metadata.");
    }
  }
  if (report.durationMs != null && !isPositive(report.durationMs)) reasons.push("Source duration must be positive when supplied.");
  if (report.sizeBytes != null && !isNonNegative(report.sizeBytes)) reasons.push("Source size is invalid.");
  if (report.encryption?.detected === true) warnings.push("The source appears encrypted or protected and may not be processable.");
  if (report.integrity?.packetErrors > 0) warnings.push("The inspection found packet or timestamp errors in the source.");
  if (report.status === "unsupported") reasons.push("The adapter reports that this source is unsupported.");
  if (report.status === "failed") reasons.push("Source inspection failed.");
  return Object.freeze({ valid: reasons.length === 0, reasons: [...new Set(reasons)], warnings: [...new Set([...(Array.isArray(report.warnings) ? report.warnings : []), ...warnings])] });
}

export function selectSourceStreams(report, { videoStreamIndex = "default", audioStreamIndex = "default" } = {}) {
  if (!isRecord(report) || !Array.isArray(report.streams)) throw new TypeError("A validated stream inventory is required.");
  const videos = report.streams.filter(stream => stream.type === "video"), audios = report.streams.filter(stream => stream.type === "audio");
  const choose = (streams, requested) => requested === "none" ? null : requested === "default" ? (streams.find(stream => stream.isDefault) || streams[0] || null) : streams.find(stream => stream.index === requested) || null;
  const video = choose(videos, videoStreamIndex), audio = choose(audios, audioStreamIndex);
  if (videoStreamIndex !== "none" && !video) throw new RangeError("Requested video stream was not found.");
  if (audioStreamIndex !== "none" && !audio) throw new RangeError("Requested audio stream was not found.");
  return Object.freeze({ videoStreamIndex: video?.index ?? null, audioStreamIndex: audio?.index ?? null });
}
