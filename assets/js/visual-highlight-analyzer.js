// ViralCut visual highlight evidence analysis, Phase 6 Step 51.
// Scores sampled visual change and scene diversity; it does not infer emotion or story meaning.
import { validateFrameExtractionResult } from "./frame-extraction.js";
import { validateHighlightDetectionResult } from "./highlight-detection-contract.js";

const isRecord = value => value !== null && typeof value === "object" && !Array.isArray(value);
const isText = value => typeof value === "string" && value.trim().length > 0;
const finite = value => Number.isFinite(value);
const clamp = value => Math.max(0, Math.min(1, value));

function validateVisualMetrics(metrics) {
  if (!isRecord(metrics)) throw new TypeError("Visual frame metrics are required.");
  for (const key of ["lumaMean", "lumaStdDev", "edgeDensity"]) {
    if (!finite(metrics[key]) || metrics[key] < 0 || metrics[key] > 1) {
      throw new RangeError("Visual metric " + key + " must be normalized between zero and one.");
    }
  }
  if (metrics.histogram != null &&
      (!Array.isArray(metrics.histogram) || metrics.histogram.length < 2 ||
       metrics.histogram.length > 256 ||
       metrics.histogram.some(value => !finite(value) || value < 0))) {
    throw new RangeError("Color histogram must contain 2 to 256 non-negative finite bins.");
  }
  return metrics;
}

function histogramDistance(a, b) {
  if (!a || !b || a.length !== b.length) return null;
  const sumA = a.reduce((sum, value) => sum + value, 0);
  const sumB = b.reduce((sum, value) => sum + value, 0);
  if (sumA <= 0 || sumB <= 0) return null;
  const distance = a.reduce((sum, value, index) =>
    sum + Math.abs(value / sumA - b[index] / sumB), 0
  ) / 2;
  return clamp(distance);
}

function compareFrames(previous, current) {
  const luma = Math.abs(current.metrics.lumaMean - previous.metrics.lumaMean);
  const texture = Math.abs(current.metrics.lumaStdDev - previous.metrics.lumaStdDev);
  const edges = Math.abs(current.metrics.edgeDensity - previous.metrics.edgeDensity);
  const color = histogramDistance(previous.metrics.histogram, current.metrics.histogram);
  const components = [
    { value: luma, weight: 0.25 },
    { value: texture, weight: 0.20 },
    { value: edges, weight: 0.20 },
    ...(color === null ? [] : [{ value: color, weight: 0.35 }])
  ];
  const weightTotal = components.reduce((sum, item) => sum + item.weight, 0);
  const score = components.reduce((sum, item) => sum + item.value * item.weight, 0) / weightTotal;
  return Object.freeze({
    score: clamp(score),
    lumaChange: luma,
    textureChange: texture,
    edgeChange: edges,
    colorHistogramDistance: color
  });
}

/**
 * Enriches existing highlight candidates using sampled-frame metrics.
 * frameMetricsByRequestId maps frame request IDs to metrics computed locally from
 * the corresponding returned frame artifacts. No pixels are decoded in this module.
 */
export function analyzeVisualHighlightEvidence({
  highlightRequest, frameExtractionRequest, frameExtractionResult,
  frameMetricsByRequestId, transcriptCandidates,
  sceneChangeThreshold = 0.22
} = {}) {
  if (!isRecord(highlightRequest) || !isRecord(frameExtractionRequest) ||
      !Array.isArray(transcriptCandidates) || !isRecord(frameMetricsByRequestId)) {
    throw new TypeError("Highlight request, frame request/result, frame metrics, and transcript candidates are required.");
  }
  if (!highlightRequest.includeSignals.includes("visual_change")) {
    throw new Error("The highlight request did not enable the visual_change signal.");
  }
  if (frameExtractionRequest.jobId !== highlightRequest.jobId ||
      frameExtractionRequest.sourceReference.length === 0) {
    throw new Error("Frame extraction job identity does not match the highlight request.");
  }
  if (!finite(sceneChangeThreshold) || sceneChangeThreshold < 0 || sceneChangeThreshold > 1) {
    throw new RangeError("sceneChangeThreshold must be between zero and one.");
  }
  const checked = validateFrameExtractionResult(frameExtractionResult, frameExtractionRequest);
  if (!checked.valid) throw new Error("Frame extraction result rejected: " + checked.reasons.join(" "));
  const frames = frameExtractionResult.frames.map(frame => {
    const metrics = validateVisualMetrics(frameMetricsByRequestId[frame.frameRequestId]);
    return Object.freeze({
      frameRequestId: frame.frameRequestId,
      artifactReference: frame.artifactReference,
      timestampMs: frame.timestampMs,
      metrics
    });
  }).sort((a, b) => a.timestampMs - b.timestampMs);
  if (frames.length < 2) throw new Error("At least two sampled frames are needed to measure visual change.");

  const comparisons = [];
  for (let index = 1; index < frames.length; index++) {
    const comparison = compareFrames(frames[index - 1], frames[index]);
    comparisons.push(Object.freeze({
      startMs: frames[index - 1].timestampMs,
      endMs: frames[index].timestampMs,
      beforeFrameRequestId: frames[index - 1].frameRequestId,
      afterFrameRequestId: frames[index].frameRequestId,
      beforeArtifactReference: frames[index - 1].artifactReference,
      afterArtifactReference: frames[index].artifactReference,
      ...comparison,
      likelySceneChange: comparison.score >= sceneChangeThreshold
    }));
  }

  const enriched = transcriptCandidates.map(candidate => {
    if (!isRecord(candidate) || !finite(candidate.startMs) || !finite(candidate.endMs) ||
        candidate.startMs < 0 || candidate.endMs <= candidate.startMs) {
      throw new TypeError("Transcript candidates must have valid source-time intervals.");
    }
    const relevant = comparisons.filter(item =>
      item.endMs >= candidate.startMs && item.startMs <= candidate.endMs
    );
    if (!relevant.length) return Object.freeze({
      ...candidate,
      signals: Object.freeze({ ...(candidate.signals || {}) })
    });
    const peak = Math.max(...relevant.map(item => item.score));
    const average = relevant.reduce((sum, item) => sum + item.score, 0) / relevant.length;
    const sceneChanges = relevant.filter(item => item.likelySceneChange);
    const signal = clamp(peak * 0.65 + average * 0.35);
    const evidence = sceneChanges.length ? sceneChanges : relevant
      .filter(item => item.score === peak).slice(0, 2);
    return Object.freeze({
      ...candidate,
      signals: Object.freeze({ ...(candidate.signals || {}), visual_change: signal }),
      evidence: Object.freeze([
        ...(Array.isArray(candidate.evidence) ? candidate.evidence : []),
        ...evidence.map(item => Object.freeze({
          type: "visual_frame_comparison",
          reference: item.afterArtifactReference,
          startMs: Math.max(candidate.startMs, item.startMs),
          endMs: Math.min(candidate.endMs, item.endMs),
          beforeFrameReference: item.beforeArtifactReference,
          afterFrameReference: item.afterArtifactReference,
          metrics: Object.freeze({
            changeScore: item.score,
            lumaChange: item.lumaChange,
            textureChange: item.textureChange,
            edgeChange: item.edgeChange,
            colorHistogramDistance: item.colorHistogramDistance,
            likelySceneChange: item.likelySceneChange
          })
        }))
      ]),
      visualDiagnostics: Object.freeze({
        sampledComparisons: relevant.length,
        likelySceneChanges: sceneChanges.length,
        peakVisualChange: peak,
        averageVisualChange: average
      }),
      reason: candidate.reason + "; visual evidence: " +
        (sceneChanges.length ? "one or more likely scene changes" : "measurable visual variation")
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
      "Visual-change scores measure sampled pixel-statistic differences, not emotional impact, story quality, or visual appeal.",
      "Camera cuts, motion, lighting changes, and edits can raise scores without making a moment interesting.",
      "Sparse sampling can miss brief events between sampled frames.",
      "No face, gesture, object, or scene-semantic recognition is performed in this step.",
      ...checked.warnings
    ])
  });
  const resultCheck = validateHighlightDetectionResult(result, highlightRequest);
  if (!resultCheck.valid) throw new Error("Visual-enriched highlight result rejected: " + resultCheck.reasons.join(" "));
  return result;
}
