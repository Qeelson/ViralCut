// ViralCut intelligent clip-boundary refinement, Phase 6 Step 53.
// Aligns existing candidate intervals to speech and nearby silence without inventing moments.
import { validateHighlightDetectionResult } from "./highlight-detection-contract.js";
import { validateAudioAnalysisResult } from "./audio-analysis.js";

const isRecord = value => value !== null && typeof value === "object" && !Array.isArray(value);
const isText = value => typeof value === "string" && value.trim().length > 0;
const finite = value => Number.isFinite(value);

function validateTranscript(artifact, request) {
  if (!isRecord(artifact) || artifact.artifactReference !== request.transcriptArtifactReference ||
      artifact.sourceFingerprint !== request.sourceFingerprint || !Array.isArray(artifact.segments)) {
    throw new Error("Transcript artifact does not match the requested source.");
  }
  let previousStart = -Infinity;
  return artifact.segments.map((segment, index) => {
    if (!isRecord(segment) || !isText(segment.text) || !finite(segment.startMs) ||
        !finite(segment.endMs) || segment.startMs < 0 ||
        segment.endMs <= segment.startMs || segment.endMs > request.source.durationMs ||
        segment.startMs < previousStart) {
      throw new TypeError("Transcript segments must have valid ordered source timestamps.");
    }
    previousStart = segment.startMs;
    return Object.freeze({ index, startMs: segment.startMs, endMs: segment.endMs, text: segment.text });
  });
}

function nearestSpeechStart(segments, boundary, maxShiftMs) {
  const candidates = segments.filter(segment =>
    segment.startMs >= boundary - maxShiftMs && segment.startMs <= boundary + maxShiftMs
  );
  if (!candidates.length) return boundary;
  return candidates.sort((a, b) =>
    Math.abs(a.startMs - boundary) - Math.abs(b.startMs - boundary)
  )[0].startMs;
}

function nearestSpeechEnd(segments, boundary, maxShiftMs) {
  const candidates = segments.filter(segment =>
    segment.endMs >= boundary - maxShiftMs && segment.endMs <= boundary + maxShiftMs
  );
  if (!candidates.length) return boundary;
  return candidates.sort((a, b) =>
    Math.abs(a.endMs - boundary) - Math.abs(b.endMs - boundary)
  )[0].endMs;
}

function nearbySilenceBoundary(regions, sourceOffset, boundary, side, maxShiftMs) {
  const matches = regions.map(region => {
    const start = sourceOffset + region.startMs;
    const end = start + region.durationMs;
    const proposed = side === "start" ? end : start;
    return { start, end, proposed, distance: Math.abs(proposed - boundary) };
  }).filter(region =>
    region.distance <= maxShiftMs &&
    (side === "start" ? region.proposed <= boundary + maxShiftMs : region.proposed >= boundary - maxShiftMs)
  );
  if (!matches.length) return null;
  matches.sort((a, b) => a.distance - b.distance);
  return matches[0];
}

function fitDuration(start, end, center, bounds, sourceDuration) {
  let duration = end - start;
  if (duration < bounds.min) {
    const target = Math.min(bounds.min, sourceDuration);
    start = center - target / 2;
    end = start + target;
  } else if (duration > bounds.max) {
    const target = bounds.max;
    start = center - target / 2;
    end = start + target;
  }
  if (start < 0) { end -= start; start = 0; }
  if (end > sourceDuration) { start -= end - sourceDuration; end = sourceDuration; }
  start = Math.max(0, start);
  return { startMs: Math.round(start), endMs: Math.round(end) };
}

/**
 * Refines existing candidates only. Speech timestamps establish safe phrase
 * edges; verified silence may move a boundary slightly farther to avoid cuts.
 * All time values use the original source timeline.
 */
export function refineClipBoundaries({
  request, highlightResult, transcriptArtifact,
  audioAnalysisRequest = null, audioAnalysisResult = null,
  maxBoundaryShiftMs = 1800, silencePreference = true
} = {}) {
  if (!isRecord(request) || !isRecord(highlightResult)) {
    throw new TypeError("A highlight request and candidate result are required.");
  }
  const initialCheck = validateHighlightDetectionResult(highlightResult, request);
  if (!initialCheck.valid) throw new Error("Candidate result rejected: " + initialCheck.reasons.join(" "));
  if (!Number.isInteger(maxBoundaryShiftMs) || maxBoundaryShiftMs < 0 || maxBoundaryShiftMs > 10000) {
    throw new RangeError("maxBoundaryShiftMs must be between zero and 10000.");
  }
  const segments = validateTranscript(transcriptArtifact, request);
  let silenceRegions = [];
  let audioOffset = 0;
  if ((audioAnalysisRequest == null) !== (audioAnalysisResult == null)) {
    throw new TypeError("Audio analysis request and result must be supplied together.");
  }
  if (audioAnalysisResult) {
    const checked = validateAudioAnalysisResult(audioAnalysisResult, audioAnalysisRequest);
    if (!checked.valid) throw new Error("Audio analysis result rejected: " + checked.reasons.join(" "));
    if (audioAnalysisRequest.jobId !== request.jobId) throw new Error("Audio analysis job does not match the highlight request.");
    audioOffset = audioAnalysisRequest.audio.sourceStartTimeMs;
    silenceRegions = audioAnalysisResult.silenceRegions;
  }

  const refined = highlightResult.candidates.map(candidate => {
    const originalStart = candidate.startMs;
    const originalEnd = candidate.endMs;
    const center = (originalStart + originalEnd) / 2;
    const overlapping = segments.filter(segment =>
      segment.endMs > originalStart && segment.startMs < originalEnd
    );
    if (!overlapping.length) return Object.freeze({
      ...candidate,
      boundary: Object.freeze({ refined: false, reason: "No timestamped speech overlaps this candidate." })
    });

    let start = nearestSpeechStart(overlapping, originalStart, maxBoundaryShiftMs);
    let end = nearestSpeechEnd(overlapping, originalEnd, maxBoundaryShiftMs);
    let startReason = start !== originalStart ? "speech_start" : "original";
    let endReason = end !== originalEnd ? "speech_end" : "original";
    const silenceBefore = silencePreference
      ? nearbySilenceBoundary(silenceRegions, audioOffset, start, "start", maxBoundaryShiftMs)
      : null;
    const silenceAfter = silencePreference
      ? nearbySilenceBoundary(silenceRegions, audioOffset, end, "end", maxBoundaryShiftMs)
      : null;
    if (silenceBefore && silenceBefore.proposed > start && silenceBefore.proposed <= originalStart + maxBoundaryShiftMs) {
      start = silenceBefore.proposed;
      startReason = "silence_after";
    }
    if (silenceAfter && silenceAfter.proposed < end && silenceAfter.proposed >= originalEnd - maxBoundaryShiftMs) {
      end = silenceAfter.proposed;
      endReason = "silence_before";
    }

    const fitted = fitDuration(start, end, center, request.targetClipDurationMs, request.source.durationMs);
    const evidence = overlapping.filter(segment =>
      segment.endMs > fitted.startMs && segment.startMs < fitted.endMs
    ).map(segment => ({
      type: "transcript_segment",
      reference: request.transcriptArtifactReference,
      segmentIndex: segment.index,
      startMs: Math.max(fitted.startMs, segment.startMs),
      endMs: Math.min(fitted.endMs, segment.endMs)
    }));
    if (audioAnalysisResult) {
      for (const region of silenceRegions) {
        const regionStart = audioOffset + region.startMs;
        const regionEnd = regionStart + region.durationMs;
        const intersects = regionEnd > fitted.startMs && regionStart < fitted.endMs;
        if (intersects && (Math.abs(regionEnd - fitted.startMs) <= maxBoundaryShiftMs ||
            Math.abs(regionStart - fitted.endMs) <= maxBoundaryShiftMs)) {
          evidence.push({
            type: "audio_silence_boundary",
            reference: audioAnalysisRequest.audio.audioArtifactReference,
            startMs: Math.max(fitted.startMs, regionStart),
            endMs: Math.min(fitted.endMs, regionEnd)
          });
        }
      }
    }
    const retainedEvidence = (candidate.evidence || []).filter(item =>
      item.endMs > fitted.startMs && item.startMs < fitted.endMs
    );
    const combinedEvidence = [...retainedEvidence, ...evidence];
    if (!combinedEvidence.length) {
      // A timestamped transcript segment must overlap every valid candidate window.
      throw new Error("Boundary refinement could not retain evidence for candidate " + candidate.id);
    }
    return Object.freeze({
      ...candidate,
      startMs: fitted.startMs,
      endMs: fitted.endMs,
      evidence: Object.freeze(combinedEvidence),
      reason: candidate.reason + "; boundaries aligned to " +
        [startReason, endReason].join(" and "),
      boundary: Object.freeze({
        refined: fitted.startMs !== originalStart || fitted.endMs !== originalEnd,
        originalStartMs: originalStart,
        originalEndMs: originalEnd,
        startAdjustmentMs: fitted.startMs - originalStart,
        endAdjustmentMs: fitted.endMs - originalEnd,
        startReason,
        endReason,
        durationConstraintApplied: fitted.startMs !== Math.round(start) || fitted.endMs !== Math.round(end),
        audioSilenceUsed: Boolean(silenceBefore || silenceAfter)
      }),
      status: "needs_review",
      humanReviewRequired: true
    });
  });

  // Reapply gap and duration constraints after boundary changes.
  const selected = [];
  for (const candidate of refined.sort((a, b) => b.score - a.score || a.startMs - b.startMs)) {
    const duration = candidate.endMs - candidate.startMs;
    if (duration < request.targetClipDurationMs.min || duration > request.targetClipDurationMs.max) continue;
    if (selected.every(existing =>
      candidate.endMs + request.limits.minCandidateGapMs <= existing.startMs ||
      existing.endMs + request.limits.minCandidateGapMs <= candidate.startMs
    )) selected.push(candidate);
    if (selected.length >= request.limits.maxCandidates) break;
  }
  selected.sort((a, b) => a.startMs - b.startMs);
  const result = Object.freeze({
    ...highlightResult,
    candidates: Object.freeze(selected),
    warnings: Object.freeze([
      ...(highlightResult.warnings || []),
      "Clip boundaries were adjusted toward timestamped speech edges and nearby verified silence where available.",
      "Boundary alignment is heuristic; always preview the first and last seconds before export.",
      "If duration or separation constraints conflict with a natural speech boundary, duration and source constraints take priority."
    ])
  });
  const finalCheck = validateHighlightDetectionResult(result, request);
  if (!finalCheck.valid) throw new Error("Boundary-refined result rejected: " + finalCheck.reasons.join(" "));
  return result;
}
