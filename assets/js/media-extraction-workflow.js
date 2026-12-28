// ViralCut extraction workflow coordinator, Phase 4 Step 34.
// Composes the versioned contracts; it does not run native media work.
import { createExtractionRequest, validateExtractionCapabilities, validateExtractionResult } from "./media-extraction-contract.js";
import { createSourceInspectionRequest, validateSourceInspection, selectSourceStreams } from "./source-inspection.js";
import { createAudioPipelinePlan, validateAudioPipelineCapabilities, validateAudioPipelineResult } from "./audio-pipeline.js";
import { createVideoIndexPlan, validateVideoIndexCapabilities, validateVideoIndexResult } from "./video-index.js";
import { createFrameExtractionRequest, validateFrameExtractionResult } from "./frame-extraction.js";
import { createAvSyncPlan, validateAvSyncResult } from "./av-sync.js";
import { createAudioChunkPlan, validateAudioChunkResult } from "./audio-chunking.js";
import { createAudioAnalysisRequest, validateAudioAnalysisResult } from "./audio-analysis.js";

export const EXTRACTION_WORKFLOW_VERSION = 1;
const isRecord = value => value !== null && typeof value === "object" && !Array.isArray(value);
const isText = value => typeof value === "string" && value.trim().length > 0;
const makeRequestId = prefix => globalThis.crypto?.randomUUID?.() || prefix + "-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2);

export function createMediaExtractionWorkflow({ jobId, sourceReference, mode = "audio_and_video", audioStreamIndex = "default", videoStreamIndex = "default", audioFormat = "wav_pcm_s16le", videoIndexFormat = "keyframe_index", chunkDurationMs = 30000, chunkOverlapMs = 1500, analysis = {} } = {}) {
  if (!isText(jobId) || !isText(sourceReference)) throw new TypeError("jobId and durable sourceReference are required.");
  if (!["audio_only", "video_only", "audio_and_video"].includes(mode)) throw new RangeError("Unsupported extraction workflow mode.");
  if (mode === "audio_only" && videoStreamIndex !== "none") videoStreamIndex = "none";
  if (mode === "video_only" && audioStreamIndex !== "none") audioStreamIndex = "none";
  if (mode === "audio_and_video" && (audioStreamIndex === "none" || videoStreamIndex === "none")) throw new RangeError("Combined extraction requires both audio and video streams.");
  const inspectionRequest = createSourceInspectionRequest({ jobId, sourceReference, includePacketProbe: true, probeDurationMs: 3000 });
  const extractionRequest = createExtractionRequest({ jobId, sourceReference, mode, audioFormat, videoFormat: videoIndexFormat, options: { preserveAudioChannels: true, includeTimestamps: true, includeKeyframeIndex: true } });
  return Object.freeze({
    workflowVersion: EXTRACTION_WORKFLOW_VERSION,
    jobId,
    sourceReference,
    mode,
    requestedStreams: Object.freeze({ audioStreamIndex, videoStreamIndex }),
    inspectionRequest,
    extractionRequest,
    chunking: Object.freeze({ chunkDurationMs, overlapMs: chunkOverlapMs }),
    analysisOptions: Object.freeze({ ...analysis }),
    stages: Object.freeze(["source_inspection", "stream_selection", "audio_extraction", "video_indexing", "av_synchronization", "audio_chunking", "audio_quality_analysis", "on_demand_frame_extraction", "verification"]),
    execution: Object.freeze({ localOnly: true, networkRequired: false, realtimePlaybackRequired: false, boundedProcessingRequired: true, sourceMustRemainUnmodified: true })
  });
}

export function buildMediaExtractionPlan(workflow, inspectionReport) {
  if (!isRecord(workflow) || workflow.workflowVersion !== EXTRACTION_WORKFLOW_VERSION) throw new TypeError("A supported media extraction workflow is required.");
  const inspection = validateSourceInspection(inspectionReport, workflow.inspectionRequest);
  if (!inspection.valid) return Object.freeze({ ready: false, stage: "source_inspection", reasons: inspection.reasons, warnings: inspection.warnings });
  if (inspectionReport.status === "completed_with_warnings" && inspectionReport.encryption?.detected === true) return Object.freeze({ ready: false, stage: "source_inspection", reasons: ["Encrypted or protected media cannot proceed without a verified supported local path."], warnings: inspection.warnings });
  const selected = selectSourceStreams(inspectionReport, workflow.requestedStreams);
  const audioStream = selected.audioStreamIndex === null ? null : inspectionReport.streams.find(stream => stream.index === selected.audioStreamIndex);
  const videoStream = selected.videoStreamIndex === null ? null : inspectionReport.streams.find(stream => stream.index === selected.videoStreamIndex);
  if (workflow.mode !== "video_only" && !audioStream) return Object.freeze({ ready: false, stage: "stream_selection", reasons: ["No usable audio stream was selected."], warnings: inspection.warnings });
  if (workflow.mode !== "audio_only" && !videoStream) return Object.freeze({ ready: false, stage: "stream_selection", reasons: ["No usable video stream was selected."], warnings: inspection.warnings });
  const audioPlan = audioStream ? createAudioPipelinePlan({
    jobId: workflow.jobId, requestId: makeRequestId("audio"), sourceReference: workflow.sourceReference,
    inspectionReport, selectedAudioStreamIndex: selected.audioStreamIndex, target: "speech",
    outputFormat: workflow.extractionRequest.audio.format
  }) : null;
  const videoPlan = videoStream ? createVideoIndexPlan({
    jobId: workflow.jobId, requestId: makeRequestId("video-index"), sourceReference: workflow.sourceReference,
    inspectionReport, selectedVideoStreamIndex: selected.videoStreamIndex, indexFormat: workflow.extractionRequest.video.format,
    includePacketOffsets: true
  }) : null;
  return Object.freeze({
    ready: true, workflowVersion: EXTRACTION_WORKFLOW_VERSION, jobId: workflow.jobId, sourceReference: workflow.sourceReference,
    inspection: Object.freeze({ request: workflow.inspectionRequest, report: inspectionReport, warnings: inspection.warnings }),
    selectedStreams: selected,
    extractionRequest: workflow.extractionRequest,
    audioPlan, videoPlan,
    expectedArtifacts: Object.freeze({ audioMaster: Boolean(audioPlan), speechAudio: Boolean(audioPlan), videoIndex: Boolean(videoPlan), sampledFrames: false }),
    nextStage: audioPlan && videoPlan ? "parallel_audio_and_video" : audioPlan ? "audio_extraction" : "video_indexing",
    execution: workflow.execution
  });
}

export function validateMediaExtractionCapabilities(capabilities, plan) {
  if (!isRecord(capabilities) || !isRecord(plan) || plan.ready !== true) return { supported: false, reasons: ["Capability report or ready extraction plan is invalid."] };
  const reasons = [];
  const extraction = validateExtractionCapabilities(capabilities.extraction, plan.extractionRequest);
  reasons.push(...extraction.reasons);
  if (plan.audioPlan) reasons.push(...validateAudioPipelineCapabilities(capabilities.audio, plan.audioPlan).reasons);
  if (plan.videoPlan) reasons.push(...validateVideoIndexCapabilities(capabilities.video, plan.videoPlan).reasons);
  return Object.freeze({ supported: reasons.length === 0, reasons: [...new Set(reasons)] });
}

export function validateMediaExtractionResults(results, plan) {
  if (!isRecord(results) || !isRecord(plan) || plan.ready !== true) return { valid: false, reasons: ["Extraction results or ready plan are invalid."], warnings: [] };
  const reasons = [], warnings = [];
  const base = validateExtractionResult(results.extraction, plan.extractionRequest);
  reasons.push(...base.reasons);
  if (plan.audioPlan) {
    const audio = validateAudioPipelineResult(results.audio, plan.audioPlan);
    reasons.push(...audio.reasons);
    if (audio.valid && results.audio.speech) warnings.push("Speech derivative is ready for chunking and signal analysis.");
  }
  if (plan.videoPlan) {
    const video = validateVideoIndexResult(results.video, plan.videoPlan);
    reasons.push(...video.reasons);
    warnings.push(...(video.warnings || []));
  }
  if (results.extraction?.sourceModified === true || results.audio?.sourceModified === true || results.video?.sourceModified === true) reasons.push("The original source must remain unchanged.");
  return Object.freeze({ valid: reasons.length === 0, reasons: [...new Set(reasons)], warnings: [...new Set(warnings)] });
}

export function buildMediaPostExtractionPlan({ workflow, extractionPlan, results, frameTimestampsMs = [] } = {}) {
  const validation = validateMediaExtractionResults(results, extractionPlan);
  if (!validation.valid) return Object.freeze({ ready: false, stage: "verification", reasons: validation.reasons, warnings: validation.warnings });
  const post = { ready: true, jobId: workflow.jobId, audioChunkPlan: null, audioAnalysisRequest: null, avSyncPlan: null, frameRequest: null };
  if (extractionPlan.audioPlan) {
    const speech = results.audio.speech;
    const sourceStartTimeMs = speech.startTimeMs ?? extractionPlan.audioPlan.sourceStream.startTimeMs ?? 0;
    const durationMs = speech.durationMs ?? extractionPlan.audioPlan.sourceStream.durationMs ?? results.extraction.sourceDurationMs;
    if (!Number.isFinite(durationMs) || durationMs <= 0) return Object.freeze({ ready: false, stage: "audio_extraction", reasons: ["Speech audio duration is missing; downstream time mapping cannot be safely created."], warnings: [] });
    post.audioChunkPlan = createAudioChunkPlan({
      jobId: workflow.jobId, requestId: makeRequestId("audio-chunks"), audioArtifactReference: speech.artifactReference,
      sourceStartTimeMs, durationMs, sampleRateHz: speech.sampleRateHz ?? extractionPlan.audioPlan.speech.sampleRateHz,
      channels: speech.channelCount ?? extractionPlan.audioPlan.speech.channels,
      chunkDurationMs: workflow.chunking.chunkDurationMs, overlapMs: workflow.chunking.overlapMs
    });
    post.audioAnalysisRequest = createAudioAnalysisRequest({
      ...workflow.analysisOptions,
      jobId: workflow.jobId, requestId: makeRequestId("audio-analysis"), audioArtifactReference: speech.artifactReference,
      sourceStartTimeMs, durationMs, sampleRateHz: speech.sampleRateHz ?? extractionPlan.audioPlan.speech.sampleRateHz,
      channels: speech.channelCount ?? extractionPlan.audioPlan.speech.channels
    });
  }
  if (extractionPlan.audioPlan && extractionPlan.videoPlan) {
    post.avSyncPlan = createAvSyncPlan({
      jobId: workflow.jobId, requestId: makeRequestId("av-sync"), sourceReference: workflow.sourceReference,
      audio: { artifactReference: results.audio.master.artifactReference, startTimeMs: results.audio.master.startTimeMs ?? extractionPlan.audioPlan.sourceStream.startTimeMs ?? 0, durationMs: results.audio.master.durationMs ?? results.extraction.sourceDurationMs, timestampsPreserved: results.audio.timestampsPreserved },
      video: { indexArtifactReference: results.video.indexArtifactReference, startTimeMs: results.video.startTimeMs ?? extractionPlan.videoPlan.sourceStream.startTimeMs ?? 0, durationMs: results.video.durationMs, timestampsPreserved: results.video.timestampsPreserved }
    });
  }
  if (extractionPlan.videoPlan && frameTimestampsMs.length) {
    post.frameRequest = createFrameExtractionRequest({
      jobId: workflow.jobId, requestId: makeRequestId("frames"), sourceReference: workflow.sourceReference,
      videoStreamIndex: extractionPlan.selectedStreams.videoStreamIndex, videoIndexReport: results.video,
      timestampsMs: frameTimestampsMs
    });
  }
  return Object.freeze({ ...post, warnings: validation.warnings, nextStages: Object.freeze([...(post.audioChunkPlan ? ["audio_chunking", "audio_quality_analysis"] : []), ...(post.avSyncPlan ? ["av_synchronization"] : []), ...(post.frameRequest ? ["on_demand_frame_extraction"] : [])]) });
}

export function validateMediaPostExtractionResults({ workflow, extractionPlan, postPlan, results } = {}) {
  if (!isRecord(postPlan) || postPlan.ready !== true || !isRecord(results)) return { valid: false, reasons: ["Post-extraction plan or results are invalid."] };
  const reasons = [], warnings = [];
  if (postPlan.audioChunkPlan) reasons.push(...validateAudioChunkResult(results.audioChunks, postPlan.audioChunkPlan).reasons);
  if (postPlan.audioAnalysisRequest) {
    const analysis = validateAudioAnalysisResult(results.audioAnalysis, postPlan.audioAnalysisRequest);
    reasons.push(...analysis.reasons); warnings.push(...analysis.warnings);
  }
  if (postPlan.avSyncPlan) {
    const sync = validateAvSyncResult(results.avSync, postPlan.avSyncPlan);
    reasons.push(...sync.reasons); warnings.push(...sync.warnings);
  }
  if (postPlan.frameRequest) {
    const frames = validateFrameExtractionResult(results.frames, postPlan.frameRequest);
    reasons.push(...frames.reasons); warnings.push(...frames.warnings);
  }
  return Object.freeze({ valid: reasons.length === 0, reasons: [...new Set(reasons)], warnings: [...new Set(warnings)] });
}
