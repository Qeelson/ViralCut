// ViralCut audio extraction and normalization contract, Phase 4 Step 28.
import { createAudioExtractionPolicy, validateAudioExtractionPolicy } from "./audio-extraction-optimization.js";
// Defines a deterministic local audio pipeline plan. It does not decode or resample media.
export const AUDIO_PIPELINE_VERSION = 1;
export const AUDIO_SAMPLE_FORMATS = Object.freeze(["s16", "f32"]);
export const AUDIO_PIPELINE_TARGETS = Object.freeze(["preserve_source", "speech"]);
const isRecord = value => value !== null && typeof value === "object" && !Array.isArray(value);
const isText = value => typeof value === "string" && value.trim().length > 0;
const positiveInt = value => Number.isInteger(value) && value > 0;

export function createAudioPipelinePlan({ jobId, requestId, sourceReference, inspectionReport, selectedAudioStreamIndex, target = "speech", speechSampleRateHz = 16000, speechChannels = 1, outputFormat = "wav_pcm_s16le", memoryBudgetBytes = 8 * 1024 * 1024 } = {}) {
  if (!isText(jobId) || !isText(requestId) || !isText(sourceReference)) throw new TypeError("jobId, requestId, and durable sourceReference are required.");
  if (!isRecord(inspectionReport) || inspectionReport.jobId !== jobId || !Array.isArray(inspectionReport.streams)) throw new TypeError("A matching source inspection report is required.");
  if (!AUDIO_PIPELINE_TARGETS.includes(target)) throw new RangeError("Unsupported audio pipeline target.");
  if (!["wav_pcm_s16le", "wav_pcm_f32le", "flac"].includes(outputFormat)) throw new RangeError("Unsupported audio output format.");
  if (!positiveInt(speechSampleRateHz) || !positiveInt(speechChannels)) throw new RangeError("Speech sample rate and channel count must be positive integers.");
  const stream = inspectionReport.streams.find(item => item?.type === "audio" && item.index === selectedAudioStreamIndex);
  if (!stream) throw new RangeError("The selected audio stream does not exist in the inspection report.");
  if (stream.sampleRateHz != null && !positiveInt(stream.sampleRateHz)) throw new RangeError("The selected stream has invalid sample-rate metadata.");
  if (stream.channelCount != null && !positiveInt(stream.channelCount)) throw new RangeError("The selected stream has invalid channel metadata.");
  const extractionPolicy = createAudioExtractionPolicy({ sampleRateHz: stream.sampleRateHz ?? speechSampleRateHz, channelCount: stream.channelCount ?? speechChannels, memoryBudgetBytes });
  return Object.freeze({
    contractVersion: AUDIO_PIPELINE_VERSION,
    jobId,
    requestId,
    sourceReference,
    sourceStream: Object.freeze({ index: stream.index, codec: stream.codec ?? null, sampleRateHz: stream.sampleRateHz ?? null, channelCount: stream.channelCount ?? null, channelLayout: stream.channelLayout ?? null, startTimeMs: stream.startTimeMs ?? null, durationMs: stream.durationMs ?? inspectionReport.durationMs ?? null }),
    target,
    extractionPolicy,
    master: Object.freeze({ required: true, format: outputFormat, preserveSourceChannels: true, preserveTimelineTimestamps: true, gainChangeDb: 0 }),
    speech: target === "speech" ? Object.freeze({ required: true, format: "wav_pcm_s16le", sampleRateHz: speechSampleRateHz, channels: speechChannels, channelMix: speechChannels === 1 ? "downmix_to_mono" : "preserve_or_map", resampleOnlyIfDifferent: true, loudnessNormalization: "none", timestampsRelativeToSource: true }) : null,
    execution: Object.freeze({ localOnly: true, networkRequired: false, realtimePlaybackRequired: false, sourceMustRemainUnmodified: true })
  });
}

export function validateAudioPipelineCapabilities(capabilities, plan) {
  if (!isRecord(capabilities) || !isRecord(plan)) return { supported: false, reasons: ["Capability report or audio plan is invalid."] };
  const reasons = [];
  reasons.push(...validateAudioExtractionPolicy(plan.extractionPolicy).reasons);
  if (capabilities.localProcessing !== true) reasons.push("Adapter does not confirm local processing.");
  if (capabilities.realtimePlaybackRequired === true) reasons.push("Audio extraction cannot depend on real-time playback.");
  const formats = Array.isArray(capabilities.audioOutputFormats) ? capabilities.audioOutputFormats : [];
  if (!formats.includes(plan.master.format)) reasons.push("Adapter does not support the requested master format.");
  if (plan.speech && (!formats.includes(plan.speech.format) || capabilities.resampling !== true)) reasons.push("Adapter cannot produce the required speech-ready PCM output.");
  if (plan.speech?.channels === 1 && capabilities.channelMixing !== true) reasons.push("Adapter cannot perform the required mono downmix.");
  return Object.freeze({ supported: reasons.length === 0, reasons });
}

export function validateAudioPipelineResult(result, plan) {
  if (!isRecord(result) || !isRecord(plan)) return { valid: false, reasons: ["Audio result or plan is invalid."] };
  const reasons = [];
  if (result.contractVersion !== AUDIO_PIPELINE_VERSION || result.jobId !== plan.jobId || result.requestId !== plan.requestId) reasons.push("Audio result identifiers or contract version do not match.");
  if (result.status !== "completed") reasons.push("Audio pipeline has not completed successfully.");
  if (!isRecord(result.master) || !isText(result.master.artifactReference)) reasons.push("Verified audio master artifact is missing.");
  if (plan.speech && (!isRecord(result.speech) || !isText(result.speech.artifactReference))) reasons.push("Speech-ready audio artifact is missing.");
  for (const artifact of [result.master, result.speech].filter(Boolean)) {
    if (artifact?.durationMs != null && (!Number.isFinite(artifact.durationMs) || artifact.durationMs <= 0)) reasons.push("An audio artifact has invalid duration metadata.");
    if (artifact?.sampleRateHz != null && !positiveInt(artifact.sampleRateHz)) reasons.push("An audio artifact has invalid sample-rate metadata.");
    if (artifact?.channelCount != null && !positiveInt(artifact.channelCount)) reasons.push("An audio artifact has invalid channel metadata.");
  }
  if (result.sourceModified === true) reasons.push("The source file must remain unmodified.");
  if (result.timestampsPreserved !== true) reasons.push("Source-relative audio timestamps were not confirmed.");
  return Object.freeze({ valid: reasons.length === 0, reasons: [...new Set(reasons)] });
}
