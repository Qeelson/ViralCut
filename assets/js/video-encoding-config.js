// ViralCut video encoding configuration, Phase 8 Step 69.
// Produces a deterministic encoder configuration from a render request and adapter capabilities.
// This is configuration only; it does not initialize an encoder or process media.
import { CLIP_RENDER_CONTRACT_VERSION } from "./clip-rendering-contract.js";

export const VIDEO_ENCODING_CONFIG_VERSION = 1;
const isRecord = value => value !== null && typeof value === "object" && !Array.isArray(value);
const isText = value => typeof value === "string" && value.trim().length > 0;
const finite = value => Number.isFinite(value);
const positive = value => finite(value) && value > 0;

const profiles = Object.freeze({
  h264: "high",
  vp9: "profile0",
  av1: "main"
});

const pixelFormats = Object.freeze({
  h264: "yuv420p",
  vp9: "yuv420p",
  av1: "yuv420p"
});

const fail = reasons => Object.freeze({
  contractVersion: VIDEO_ENCODING_CONFIG_VERSION,
  valid: false,
  status: "unsupported",
  reasons: Object.freeze([...new Set(reasons)])
});

export function createVideoEncodingConfig({
  renderRequest, capabilities, processingMode = "balanced"
} = {}) {
  const reasons = [];
  if (!isRecord(renderRequest) || !isRecord(capabilities)) {
    throw new TypeError("A render request and encoder capability report are required.");
  }
  if (renderRequest.contractVersion !== CLIP_RENDER_CONTRACT_VERSION ||
      !isRecord(renderRequest.output)) {
    reasons.push("Render request contract or output profile is invalid.");
  }
  if (!["low", "balanced", "high"].includes(processingMode)) {
    reasons.push("Processing mode must be low, balanced, or high.");
  }

  const output = renderRequest.output || {};
  const codec = output.videoCodec;
  if (!Object.hasOwn(profiles, codec)) reasons.push("Requested video codec has no supported baseline profile.");
  if (!Array.isArray(capabilities.videoCodecs) || !capabilities.videoCodecs.includes(codec)) {
    reasons.push("Encoder adapter does not advertise the requested video codec.");
  }
  const profile = profiles[codec];
  const pixelFormat = pixelFormats[codec];
  if (!Array.isArray(capabilities.profiles) || !capabilities.profiles.includes(profile)) {
    reasons.push("Encoder adapter does not advertise the required codec profile.");
  }
  if (!Array.isArray(capabilities.pixelFormats) || !capabilities.pixelFormats.includes(pixelFormat)) {
    reasons.push("Encoder adapter does not advertise the required pixel format.");
  }
  if (!Number.isInteger(output.width) || output.width < 2 || output.width % 2 ||
      !Number.isInteger(output.height) || output.height < 2 || output.height % 2) {
    reasons.push("Output dimensions must be positive even integers.");
  }
  if (finite(capabilities.maxWidth) && output.width > capabilities.maxWidth) reasons.push("Output width exceeds encoder capability.");
  if (finite(capabilities.maxHeight) && output.height > capabilities.maxHeight) reasons.push("Output height exceeds encoder capability.");

  const fps = output.frameRateMode === "source" ? null : output.maxFrameRate;
  if (fps !== null && (!positive(fps) || fps > 120)) reasons.push("Configured frame rate is invalid.");
  if (fps !== null && finite(capabilities.maxFrameRate) && fps > capabilities.maxFrameRate) {
    reasons.push("Requested frame rate exceeds encoder capability.");
  }
  if (!positive(output.videoBitrateKbps) || output.videoBitrateKbps > 100000) {
    reasons.push("Video bitrate is outside supported bounds.");
  }
  if (reasons.length) return fail(reasons);

  const bitrateScale = processingMode === "low" ? 0.7 : processingMode === "high" ? 1 : 0.85;
  const targetBitrateKbps = Math.max(250, Math.round(output.videoBitrateKbps * bitrateScale));
  const maxBitrateKbps = Math.max(targetBitrateKbps, Math.round(targetBitrateKbps * 1.25));
  const gopSeconds = codec === "h264" ? 2 : 2;
  const rateControl = capabilities.rateControlModes?.includes("vbr") ? "vbr" :
    capabilities.rateControlModes?.includes("cbr") ? "cbr" : null;
  if (!rateControl) return fail(["Encoder adapter must advertise VBR or CBR rate control."]);

  const config = Object.freeze({
    contractVersion: VIDEO_ENCODING_CONFIG_VERSION,
    status: "configured",
    codec,
    profile,
    pixelFormat,
    width: output.width,
    height: output.height,
    frameRate: Object.freeze({
      mode: output.frameRateMode,
      maxFramesPerSecond: fps,
      preserveSourcePresentationTimestamps: true,
      duplicateOrDropPolicy: "adapter_timestamp_driven"
    }),
    rateControl: Object.freeze({
      mode: rateControl,
      targetBitrateKbps,
      maxBitrateKbps,
      bufferSizeKbits: maxBitrateKbps * 2
    }),
    keyframes: Object.freeze({
      maximumIntervalSeconds: gopSeconds,
      sceneCutInsertion: capabilities.sceneCutKeyframes === true,
      closedGop: true
    }),
    color: Object.freeze({
      range: "limited",
      matrix: "bt709",
      transfer: "bt709",
      primaries: "bt709",
      metadataPolicy: "preserve_when_compatible_else_tag_bt709"
    }),
    processingMode,
    hardwareAcceleration: capabilities.hardwareAcceleration === true ? "adapter_selected" : "software",
    fallback: Object.freeze({
      allowed: true,
      codecMustRemainRequestedCodec: true,
      lowerResolutionRequiresNewUserApproval: true,
      silentQualityReduction: false
    }),
    execution: Object.freeze({
      localOnly: true,
      networkRequired: false,
      initializesEncoder: false,
      encodesFrames: false
    })
  });
  return Object.freeze({ ...config, valid: true });
}

export function validateVideoEncodingConfig(config, renderRequest, capabilities) {
  const reasons = [];
  if (!isRecord(config) || !isRecord(renderRequest) || !isRecord(capabilities)) {
    return Object.freeze({ valid: false, reasons: Object.freeze(["Encoding config, render request, or capabilities are invalid."]) });
  }
  if (config.contractVersion !== VIDEO_ENCODING_CONFIG_VERSION ||
      config.status !== "configured" || config.codec !== renderRequest.output?.videoCodec ||
      config.width !== renderRequest.output?.width || config.height !== renderRequest.output?.height) {
    reasons.push("Encoding configuration does not match the render request.");
  }
  if (!capabilities.videoCodecs?.includes(config.codec) ||
      !capabilities.profiles?.includes(config.profile) ||
      !capabilities.pixelFormats?.includes(config.pixelFormat)) {
    reasons.push("Configured codec, profile, or pixel format is not supported by the adapter.");
  }
  if (!positive(config.rateControl?.targetBitrateKbps) ||
      config.rateControl.maxBitrateKbps < config.rateControl.targetBitrateKbps ||
      !["vbr", "cbr"].includes(config.rateControl.mode) ||
      !capabilities.rateControlModes?.includes(config.rateControl.mode)) {
    reasons.push("Rate-control settings are invalid or unsupported.");
  }
  if (config.frameRate?.preserveSourcePresentationTimestamps !== true ||
      config.execution?.localOnly !== true || config.execution?.networkRequired !== false ||
      config.execution?.encodesFrames !== false) {
    reasons.push("Configuration must preserve source timestamps and remain local and non-executing.");
  }
  if (config.fallback?.silentQualityReduction !== false ||
      config.fallback?.lowerResolutionRequiresNewUserApproval !== true) {
    reasons.push("Fallback policy must not silently reduce output quality.");
  }
  return Object.freeze({ valid: reasons.length === 0, reasons: Object.freeze([...new Set(reasons)]) });
}
