// ViralCut audio signal and silence analysis contract, Phase 4 Step 33.
// Defines bounded analysis settings and result validation; native PCM analysis is not included.
export const AUDIO_ANALYSIS_VERSION = 1;
const isRecord = value => value !== null && typeof value === "object" && !Array.isArray(value);
const isText = value => typeof value === "string" && value.trim().length > 0;
const finite = value => Number.isFinite(value);
const positive = value => finite(value) && value > 0;
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

export function createAudioAnalysisRequest({ jobId, requestId, audioArtifactReference, sourceStartTimeMs, durationMs, sampleRateHz, channels, windowMs = 20, silenceThresholdDbfs = -48, lowVolumeThresholdDbfs = -35, clippingThresholdDbfs = -0.5, minSilenceMs = 250, maxWindowsPerBatch = 5000 } = {}) {
  if (![jobId, requestId, audioArtifactReference].every(isText)) throw new TypeError("Job, request, and verified audio artifact references are required.");
  if (!finite(sourceStartTimeMs) || !positive(durationMs)) throw new RangeError("Valid source start time and duration are required.");
  if (!Number.isInteger(sampleRateHz) || sampleRateHz < 8000 || sampleRateHz > 192000) throw new RangeError("Invalid audio sample rate.");
  if (!Number.isInteger(channels) || channels < 1 || channels > 8) throw new RangeError("Invalid audio channel count.");
  if (!Number.isInteger(windowMs) || windowMs < 10 || windowMs > 100) throw new RangeError("Analysis window must be between 10 and 100 ms.");
  if (![silenceThresholdDbfs, lowVolumeThresholdDbfs, clippingThresholdDbfs].every(finite) || silenceThresholdDbfs >= lowVolumeThresholdDbfs || lowVolumeThresholdDbfs >= clippingThresholdDbfs || clippingThresholdDbfs > 0) throw new RangeError("Audio thresholds must be ordered from silence to low-volume to clipping.");
  if (!Number.isInteger(minSilenceMs) || minSilenceMs < 50 || minSilenceMs > 10000) throw new RangeError("Minimum silence duration must be between 50 and 10000 ms.");
  if (!Number.isInteger(maxWindowsPerBatch) || maxWindowsPerBatch < 100 || maxWindowsPerBatch > 20000) throw new RangeError("Invalid bounded analysis batch size.");
  return Object.freeze({
    contractVersion: AUDIO_ANALYSIS_VERSION, jobId, requestId, audioArtifactReference,
    audio: Object.freeze({ sourceStartTimeMs, durationMs, sampleRateHz, channels }),
    analysis: Object.freeze({
      windowMs, silenceThresholdDbfs: clamp(silenceThresholdDbfs, -96, 0),
      lowVolumeThresholdDbfs: clamp(lowVolumeThresholdDbfs, -96, 0),
      clippingThresholdDbfs: clamp(clippingThresholdDbfs, -12, 0),
      minSilenceMs, maxWindowsPerBatch,
      metrics: Object.freeze(["rms_dbfs", "peak_dbfs", "clipped_sample_ratio", "zero_or_near_zero_ratio"]),
      detect: Object.freeze(["silence", "low_volume", "clipping", "signal_gaps"]),
      preserveOriginalAudio: true, neverAutoTrim: true, neverAutoNormalize: true
    }),
    execution: Object.freeze({ localOnly: true, networkRequired: false, realtimePlaybackRequired: false, boundedMemory: true })
  });
}

export function validateAudioAnalysisCapabilities(capabilities) {
  if (!isRecord(capabilities)) return { supported: false, reasons: ["Audio analysis capability report is invalid."] };
  const reasons = [];
  if (capabilities.localProcessing !== true) reasons.push("Adapter does not confirm local processing.");
  if (capabilities.pcmWindowAnalysis !== true) reasons.push("Adapter cannot analyze decoded PCM windows.");
  if (capabilities.rmsAndPeakMetrics !== true) reasons.push("Adapter cannot calculate RMS and peak levels.");
  if (capabilities.clippingDetection !== true) reasons.push("Adapter cannot detect clipped samples.");
  if (capabilities.realtimePlaybackRequired === true) reasons.push("Analysis cannot depend on real-time playback.");
  return Object.freeze({ supported: reasons.length === 0, reasons });
}

export function validateAudioAnalysisResult(result, request) {
  if (!isRecord(result) || !isRecord(request)) return { valid: false, reasons: ["Audio analysis result or request is invalid."], warnings: [] };
  const reasons = [], warnings = [];
  if (result.contractVersion !== AUDIO_ANALYSIS_VERSION || result.jobId !== request.jobId || result.requestId !== request.requestId) reasons.push("Audio analysis identifiers or contract version do not match.");
  if (result.status !== "completed") reasons.push("Audio analysis has not completed successfully.");
  if (result.audioArtifactReference !== request.audioArtifactReference) reasons.push("Analysis references a different audio artifact.");
  if (result.sourceAudioModified === true) reasons.push("The original audio must remain unchanged.");
  if (!Array.isArray(result.windows) || result.windows.length === 0) reasons.push("Audio level window results are missing.");
  else {
    let previous = -Infinity;
    for (const [index, window] of result.windows.entries()) {
      if (!isRecord(window) || !finite(window.startMs) || !positive(window.durationMs) || window.startMs < previous || window.startMs + window.durationMs > request.audio.durationMs + 1) {
        reasons.push("Audio analysis window " + index + " has invalid or unordered timestamps."); continue;
      }
      previous = window.startMs;
      if (!finite(window.rmsDbfs) || window.rmsDbfs > 0 || !finite(window.peakDbfs) || window.peakDbfs > 0) reasons.push("Audio analysis window " + index + " has invalid dBFS metrics.");
      if (!finite(window.clippedSampleRatio) || window.clippedSampleRatio < 0 || window.clippedSampleRatio > 1) reasons.push("Audio analysis window " + index + " has invalid clipping ratio.");
    }
  }
  if (!Array.isArray(result.silenceRegions)) reasons.push("Silence region inventory is missing.");
  else for (const region of result.silenceRegions) {
    if (!isRecord(region) || !finite(region.startMs) || !positive(region.durationMs) || region.startMs < 0 || region.startMs + region.durationMs > request.audio.durationMs + 1) reasons.push("A silence region has invalid source-relative timing.");
  }
  if (result.speechContentRemoved === true || result.audioTrimmed === true || result.gainChanged === true) reasons.push("Analysis must not alter, trim, or normalize source audio.");
  if (result.thresholdsUsed && (result.thresholdsUsed.silenceDbfs !== request.analysis.silenceThresholdDbfs || result.thresholdsUsed.lowVolumeDbfs !== request.analysis.lowVolumeThresholdDbfs)) warnings.push("Analysis thresholds differ from the requested configuration.");
  return Object.freeze({ valid: reasons.length === 0, reasons: [...new Set(reasons)], warnings });
}
