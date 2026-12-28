// ViralCut audio-evidence highlight analysis, Phase 6 Step 50.
// Enriches existing transcript candidates with measured local PCM energy evidence.
// Loudness is not treated as quality, emotion, or virality.
import { validateAudioAnalysisResult } from "./audio-analysis.js";
import { validateHighlightDetectionResult } from "./highlight-detection-contract.js";

const isRecord = value => value !== null && typeof value === "object" && !Array.isArray(value);
const isText = value => typeof value === "string" && value.trim().length > 0;
const finite = value => Number.isFinite(value);
const clamp = value => Math.max(0, Math.min(1, value));

function percentile(values, fraction) {
  if (!values.length) return -96;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * fraction))];
}

function audioWindowSourceRange(window, audioRequest) {
  const offset = audioRequest.audio.sourceStartTimeMs;
  return {
    startMs: offset + window.startMs,
    endMs: offset + window.startMs + window.durationMs
  };
}

function summarizeInterval(candidate, audioRequest, audioResult, baselineDbfs) {
  const overlapping = audioResult.windows.map((window, index) => ({
    window, index, range: audioWindowSourceRange(window, audioRequest)
  })).filter(item =>
    item.range.endMs > candidate.startMs && item.range.startMs < candidate.endMs
  );
  if (!overlapping.length) return null;

  const rmsValues = overlapping.map(item => item.window.rmsDbfs);
  const peakValues = overlapping.map(item => item.window.peakDbfs);
  const activeThreshold = audioRequest.analysis.silenceThresholdDbfs;
  const activeRatio = rmsValues.filter(value => value > activeThreshold).length / rmsValues.length;
  const meanRms = rmsValues.reduce((sum, value) => sum + value, 0) / rmsValues.length;
  const peak = Math.max(...peakValues);
  const energyAboveBaseline = clamp((meanRms - baselineDbfs) / 24);
  const peakContrast = clamp((peak - baselineDbfs) / 30);
  const clippingRatio = overlapping.reduce((sum, item) => sum + item.window.clippedSampleRatio, 0) / overlapping.length;

  const silenceBefore = audioResult.silenceRegions.some(region => {
    const start = audioRequest.audio.sourceStartTimeMs + region.startMs;
    const end = start + region.durationMs;
    return end <= candidate.startMs && candidate.startMs - end <= 1800;
  });
  const silenceAfter = audioResult.silenceRegions.some(region => {
    const start = audioRequest.audio.sourceStartTimeMs + region.startMs;
    const end = start + region.durationMs;
    return start >= candidate.endMs && start - candidate.endMs <= 1800;
  });
  const transitionCue = silenceBefore || silenceAfter ? 1 : 0;

  // A restrained composite: sustained activity plus contrast and a modest boundary cue.
  // Clipping reduces the score; quiet speech is not rejected.
  const score = clamp(
    activeRatio * 0.45 +
    energyAboveBaseline * 0.25 +
    peakContrast * 0.20 +
    transitionCue * 0.10 -
    clamp(clippingRatio * 2) * 0.20
  );

  return Object.freeze({
    score,
    activeRatio,
    meanRmsDbfs: meanRms,
    peakDbfs: peak,
    baselineDbfs,
    clippingRatio,
    transitionCue: Boolean(transitionCue),
    evidence: Object.freeze(overlapping.map(item => {
      const startMs = Math.max(candidate.startMs, item.range.startMs);
      const endMs = Math.min(candidate.endMs, item.range.endMs);
      return Object.freeze({
        type: "audio_analysis_window",
        reference: audioRequest.audioArtifactReference,
        windowIndex: item.index,
        startMs, endMs,
        metrics: Object.freeze({
          rmsDbfs: item.window.rmsDbfs,
          peakDbfs: item.window.peakDbfs,
          clippedSampleRatio: item.window.clippedSampleRatio
        })
      });
    }).filter(item => item.endMs > item.startMs))
  });
}

/**
 * Adds audio-energy evidence to transcript-derived candidates.
 * Both audio request/result and transcript candidates must already be resolved
 * from trusted local artifact storage. No audio is decoded or played here.
 */
export function analyzeAudioHighlightEvidence({
  highlightRequest, audioAnalysisRequest, audioAnalysisResult,
  transcriptCandidates
} = {}) {
  if (!isRecord(highlightRequest) || !isRecord(audioAnalysisRequest) ||
      !Array.isArray(transcriptCandidates)) {
    throw new TypeError("Highlight request, audio analysis request, and transcript candidates are required.");
  }
  if (audioAnalysisRequest.jobId !== highlightRequest.jobId ||
      audioAnalysisRequest.audio.durationMs <= 0 ||
      audioAnalysisRequest.audio.sourceStartTimeMs < 0 ||
      audioAnalysisRequest.audio.sourceStartTimeMs + audioAnalysisRequest.audio.durationMs > highlightRequest.source.durationMs + 1) {
    throw new Error("Audio analysis timeline or job identity does not match the highlight source.");
  }
  if (!highlightRequest.includeSignals.includes("audio_energy")) {
    throw new Error("The highlight request did not enable the audio_energy signal.");
  }
  const checked = validateAudioAnalysisResult(audioAnalysisResult, audioAnalysisRequest);
  if (!checked.valid) throw new Error("Audio analysis result rejected: " + checked.reasons.join(" "));
  const rms = audioAnalysisResult.windows.map(window => window.rmsDbfs);
  const baseline = percentile(rms, 0.5);
  const enriched = transcriptCandidates.map(candidate => {
    if (!isRecord(candidate) || !finite(candidate.startMs) || !finite(candidate.endMs) ||
        candidate.startMs < 0 || candidate.endMs <= candidate.startMs) {
      throw new TypeError("Transcript candidates must have valid source-time intervals.");
    }
    const summary = summarizeInterval(candidate, audioAnalysisRequest, audioAnalysisResult, baseline);
    if (!summary) return Object.freeze({ ...candidate, signals: Object.freeze({ ...(candidate.signals || {}) }) });
    const evidence = [
      ...(Array.isArray(candidate.evidence) ? candidate.evidence : []),
      ...summary.evidence
    ];
    return Object.freeze({
      ...candidate,
      signals: Object.freeze({ ...(candidate.signals || {}), audio_energy: summary.score }),
      evidence: Object.freeze(evidence),
      audioDiagnostics: Object.freeze({
        activeRatio: summary.activeRatio,
        meanRmsDbfs: summary.meanRmsDbfs,
        peakDbfs: summary.peakDbfs,
        baselineDbfs: summary.baselineDbfs,
        clippingRatio: summary.clippingRatio,
        transitionCue: summary.transitionCue
      }),
      reason: candidate.reason + "; audio evidence: " +
        (summary.activeRatio >= 0.7 ? "sustained audio activity" : "mixed or quiet audio activity") +
        (summary.transitionCue ? " with a nearby pause boundary" : "")
    });
  });

  const result = Object.freeze({
    contractVersion: highlightRequest.contractVersion,
    jobId: highlightRequest.jobId,
    requestId: highlightRequest.requestId,
    sourceFingerprint: highlightRequest.sourceFingerprint,
    transcriptArtifactReference: highlightRequest.transcriptArtifactReference,
    networkUsed: false,
    realtimePlaybackUsed: false,
    sourceModified: false,
    viralityGuaranteed: false,
    candidates: Object.freeze(enriched),
    warnings: Object.freeze([
      "Audio-energy scoring measures signal activity and contrast, not excitement, emotion, speech quality, or audience interest.",
      "Quiet speech and low-volume sections are retained; silence is only a weak boundary cue.",
      "Audio analysis windows and transcript candidates must share the original source timeline.",
      ...checked.warnings
    ])
  });
  const resultCheck = validateHighlightDetectionResult(result, highlightRequest);
  if (!resultCheck.valid) throw new Error("Audio-enriched highlight result rejected: " + resultCheck.reasons.join(" "));
  return result;
}
