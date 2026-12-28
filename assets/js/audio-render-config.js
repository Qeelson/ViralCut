// ViralCut audio rendering and mux configuration, Phase 8 Step 70.
// Defines audio encoder and mux timing requirements; it does not encode or mux media.
import { CLIP_RENDER_CONTRACT_VERSION } from "./clip-rendering-contract.js";

export const AUDIO_RENDER_CONFIG_VERSION = 1;
const isRecord = value => value !== null && typeof value === "object" && !Array.isArray(value);
const isText = value => typeof value === "string" && value.trim().length > 0;
const finite = value => Number.isFinite(value);
const positive = value => finite(value) && value > 0;
const unique = values => [...new Set(values)];

const codecDefaults = Object.freeze({
  aac: Object.freeze({ sampleRateHz: 48000, channelLimit: 2, mimeFamily: "mp4_audio" }),
  opus: Object.freeze({ sampleRateHz: 48000, channelLimit: 2, mimeFamily: "webm_audio" })
});

function invalid(reasons) {
  return Object.freeze({
    contractVersion: AUDIO_RENDER_CONFIG_VERSION,
    valid: false,
    status: "unsupported",
    reasons: Object.freeze(unique(reasons))
  });
}

export function createAudioRenderConfig({
  renderRequest, capabilities, sourceAudio = {}, processingMode = "balanced"
} = {}) {
  const reasons = [];
  if (!isRecord(renderRequest) || !isRecord(capabilities)) {
    throw new TypeError("A render request and audio encoder capability report are required.");
  }
  if (renderRequest.contractVersion !== CLIP_RENDER_CONTRACT_VERSION ||
      !isRecord(renderRequest.output) || !isRecord(renderRequest.audio)) {
    reasons.push("Render request contract or audio policy is invalid.");
  }
  if (!["low", "balanced", "high"].includes(processingMode)) {
    reasons.push("Processing mode must be low, balanced, or high.");
  }
  if (renderRequest.audio?.include === false) {
    return Object.freeze({
      contractVersion: AUDIO_RENDER_CONFIG_VERSION,
      valid: true,
      status: "audio_excluded",
      codec: "none",
      mux: Object.freeze({ audioTrackRequired: false, preserveVideoTimestamps: true }),
      execution: Object.freeze({ localOnly: true, networkRequired: false, encodesAudio: false, muxesMedia: false })
    });
  }

  const output = renderRequest.output || {};
  const codec = output.audioCodec;
  const baseline = codecDefaults[codec];
  if (!baseline) reasons.push("Requested audio codec has no supported baseline profile.");
  if (output.container === "mp4" && codec !== "aac") reasons.push("MP4 baseline requires AAC audio.");
  if (output.container === "webm" && codec !== "opus") reasons.push("WebM baseline requires Opus audio.");
  if (!Array.isArray(capabilities.audioCodecs) || !capabilities.audioCodecs.includes(codec)) {
    reasons.push("Audio adapter does not advertise the requested codec.");
  }
  const sampleRateHz = sourceAudio.sampleRateHz && capabilities.sampleRates?.includes(sourceAudio.sampleRateHz)
    ? sourceAudio.sampleRateHz : baseline?.sampleRateHz;
  if (!capabilities.sampleRates?.includes(sampleRateHz)) reasons.push("Audio adapter does not advertise the selected sample rate.");
  const channelCount = Number.isInteger(sourceAudio.channelCount) && sourceAudio.channelCount > 0
    ? Math.min(sourceAudio.channelCount, baseline?.channelLimit || 2) : 2;
  if (!capabilities.channelCounts?.includes(channelCount)) {
    reasons.push("Audio adapter does not advertise the selected channel count.");
  }
  if (!positive(output.audioBitrateKbps) || output.audioBitrateKbps > 512) {
    reasons.push("Requested audio bitrate is outside supported bounds.");
  }
  if (capabilities.localProcessing !== true) reasons.push("Audio rendering must be confirmed local.");
  if (capabilities.realtimePlaybackRequired === true) reasons.push("Audio rendering may not depend on real-time playback.");
  if (capabilities.timestampPreservation !== true || capabilities.audioVideoSync !== true) {
    reasons.push("Adapter must support source timestamp preservation and synchronized muxing.");
  }
  if (capabilities.gaplessTrim !== true) reasons.push("Adapter must support timestamp-accurate trim boundaries without stretching audio.");
  if (reasons.length) return invalid(reasons);

  const scale = processingMode === "low" ? 0.75 : processingMode === "high" ? 1 : 0.9;
  const bitrateKbps = Math.max(codec === "opus" ? 48 : 64, Math.round(output.audioBitrateKbps * scale));
  const config = Object.freeze({
    contractVersion: AUDIO_RENDER_CONFIG_VERSION,
    valid: true,
    status: "configured",
    codec,
    profile: codec === "aac" ? "aac-lc" : "opus",
    sampleRateHz,
    channelCount,
    bitrateKbps,
    sampleFormat: codec === "aac" ? "fltp" : "s16",
    source: Object.freeze({
      streamSelection: "selected_audio_stream",
      sourceStartMs: renderRequest.clip.sourceStartMs,
      sourceEndMs: renderRequest.clip.sourceEndMs,
      preserveSourceTiming: renderRequest.audio.preserveSourceTiming === true,
      preserveChannelLayoutWhenSupported: true,
      resampleOnlyWhenRequired: true,
      loudnessNormalization: renderRequest.audio.normalizeLoudness === true ? "explicitly_requested" : "none",
      noTimeStretch: true
    }),
    mux: Object.freeze({
      container: output.container,
      commonTimebase: "source_presentation_timestamps",
      preserveInitialAudioOffset: true,
      preserveTimestampGaps: true,
      trimAtRequestedBoundaries: true,
      accountForEncoderPrimingAndPadding: true,
      maximumMeasuredDriftMs: 40,
      verifyDecodedDurationAndSynchronization: true,
      publishOnlyAfterMuxVerification: true
    }),
    processingMode,
    execution: Object.freeze({
      localOnly: true,
      networkRequired: false,
      realtimePlaybackRequired: false,
      encodesAudio: false,
      muxesMedia: false
    })
  });
  return config;
}

export function validateAudioRenderConfig(config, renderRequest, capabilities) {
  const reasons = [];
  if (!isRecord(config) || !isRecord(renderRequest) || !isRecord(capabilities)) {
    return Object.freeze({ valid: false, reasons: Object.freeze(["Audio config, render request, or capabilities are invalid."]) });
  }
  if (renderRequest.audio?.include === false) {
    if (config.status !== "audio_excluded" || config.codec !== "none") reasons.push("Audio-excluded request must not create an audio encoder track.");
    return Object.freeze({ valid: reasons.length === 0, reasons: Object.freeze(reasons) });
  }
  if (config.contractVersion !== AUDIO_RENDER_CONFIG_VERSION || config.valid !== true ||
      config.status !== "configured" || config.codec !== renderRequest.output?.audioCodec ||
      config.mux?.container !== renderRequest.output?.container) {
    reasons.push("Audio configuration does not match the render request.");
  }
  if (!capabilities.audioCodecs?.includes(config.codec) ||
      !capabilities.sampleRates?.includes(config.sampleRateHz) ||
      !capabilities.channelCounts?.includes(config.channelCount)) {
    reasons.push("Configured audio codec, sample rate, or channel count is unsupported.");
  }
  if (!positive(config.bitrateKbps) || config.bitrateKbps > renderRequest.output?.audioBitrateKbps) {
    reasons.push("Configured audio bitrate is invalid or exceeds the request.");
  }
  if (config.source?.sourceStartMs !== renderRequest.clip?.sourceStartMs ||
      config.source?.sourceEndMs !== renderRequest.clip?.sourceEndMs ||
      config.source?.noTimeStretch !== true) {
    reasons.push("Audio trim boundaries or timing policy do not match the clip.");
  }
  if (config.mux?.commonTimebase !== "source_presentation_timestamps" ||
      config.mux?.maximumMeasuredDriftMs !== 40 ||
      config.mux?.accountForEncoderPrimingAndPadding !== true ||
      config.mux?.publishOnlyAfterMuxVerification !== true) {
    reasons.push("Mux timing and verification policy is incomplete.");
  }
  if (config.execution?.localOnly !== true || config.execution?.networkRequired !== false ||
      config.execution?.encodesAudio !== false || config.execution?.muxesMedia !== false) {
    reasons.push("Audio configuration must remain local and non-executing.");
  }
  return Object.freeze({ valid: reasons.length === 0, reasons: Object.freeze(unique(reasons)) });
}

export function validateAudioMuxResult(result, renderRequest, config) {
  const reasons = [];
  if (!isRecord(result) || !isRecord(renderRequest) || !isRecord(config)) {
    return Object.freeze({ valid: false, reasons: Object.freeze(["Mux result, request, or audio config is invalid."]) });
  }
  if (result.status !== "completed" || result.sourceModified !== false) {
    reasons.push("Mux must complete successfully without modifying the source.");
  }
  if (result.audioIncluded !== renderRequest.audio.include) reasons.push("Mux audio-track inclusion does not match the request.");
  if (renderRequest.audio.include && result.audioCodec !== config.codec) reasons.push("Muxed audio codec does not match the configuration.");
  if (!finite(result.durationMs) || Math.abs(result.durationMs - renderRequest.clip.durationMs) > 100) {
    reasons.push("Muxed duration differs from the requested clip by more than 100 ms.");
  }
  if (renderRequest.audio.include && (!finite(result.measuredAvDriftMs) ||
      Math.abs(result.measuredAvDriftMs) > config.mux.maximumMeasuredDriftMs)) {
    reasons.push("Measured audio/video drift exceeds the 40 ms tolerance.");
  }
  if (result.sourceTimestampsPreserved !== true || result.encoderDelayHandled !== true ||
      result.timestampGapsPreserved !== true) {
    reasons.push("Mux did not confirm timestamp, encoder-delay, and discontinuity preservation.");
  }
  if (result.partialOutputPublished !== false || !isText(result.outputArtifactReference) ||
      result.outputArtifactReference === renderRequest.sourceReference || !isText(result.checksum)) {
    reasons.push("Only a verified new output artifact may be published.");
  }
  return Object.freeze({ valid: reasons.length === 0, reasons: Object.freeze(unique(reasons)) });
}
