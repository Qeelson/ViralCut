// ViralCut transcript-based highlight analysis, Phase 6 Step 47.
// Uses deterministic, explainable text heuristics. This is not a trained semantic model.
import {
  HIGHLIGHT_DETECTION_CONTRACT_VERSION,
  validateHighlightDetectionResult
} from "./highlight-detection-contract.js";

const isRecord = value => value !== null && typeof value === "object" && !Array.isArray(value);
const isText = value => typeof value === "string" && value.trim().length > 0;
const finite = value => Number.isFinite(value);
const clamp = value => Math.max(0, Math.min(1, value));
const normalize = value => value.toLocaleLowerCase().replace(/[^\p{L}\p{N}' ]/gu, " ").replace(/\s+/g, " ").trim();
const wordsOf = value => normalize(value).split(" ").filter(Boolean);

const HOOK_PATTERNS = [
  /^(what if|why|how|here is|here's|the truth is|most people|you need to|stop|never|imagine)\b/i,
  /\b(the biggest mistake|the problem is|the secret|the reason why|nobody tells you)\b/i
];
const SURPRISE_PATTERNS = [
  /\b(but|however|surprisingly|unexpectedly|instead|turns out|in fact|actually|the opposite)\b/i
];
const EMOTION_PATTERNS = [
  /\b(amazing|terrible|afraid|fear|love|hate|angry|excited|shocking|incredible|devastating|beautiful|painful|happy|sad)\b/i
];
const USEFUL_PATTERNS = [
  /\b(how to|step by step|first|second|third|tip|lesson|learn|because|therefore|you can|you should|remember|for example)\b/i
];
const HUMOR_PATTERNS = [/\b(lol|laugh|joke|funny|hilarious|comedy)\b/i];
const CONTROVERSY_PATTERNS = [/\b(disagree|controversial|wrong|right|debate|argument|unpopular opinion)\b/i];

function countMatches(text, patterns) {
  return patterns.reduce((count, pattern) => count + (pattern.test(text) ? 1 : 0), 0);
}
function scoreSignal(text, patterns, base = 0) {
  const count = countMatches(text, patterns);
  return clamp(base + Math.min(count, 2) * 0.35);
}
function stableId(startMs, endMs, text) {
  let hash = 2166136261;
  const input = startMs + "|" + endMs + "|" + text.slice(0, 160);
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return "tx-" + (hash >>> 0).toString(16).padStart(8, "0");
}
function validateTranscriptArtifact(artifact, request) {
  if (!isRecord(artifact) || !Array.isArray(artifact.segments)) throw new TypeError("A normalized transcript artifact with segments is required.");
  if (artifact.sourceFingerprint !== request.sourceFingerprint ||
      artifact.artifactReference !== request.transcriptArtifactReference) {
    throw new Error("Transcript artifact source fingerprint or reference does not match the highlight request.");
  }
  let previousStart = -Infinity;
  const segments = artifact.segments.map((segment, index) => {
    if (!isRecord(segment) || !isText(segment.text) || !finite(segment.startMs) ||
        !finite(segment.endMs) || segment.startMs < 0 || segment.endMs <= segment.startMs ||
        segment.endMs > request.source.durationMs || segment.startMs < previousStart) {
      throw new TypeError("Transcript segments must contain ordered, valid source-time intervals.");
    }
    previousStart = segment.startMs;
    return Object.freeze({
      index, text: segment.text.trim(),
      startMs: segment.startMs, endMs: segment.endMs
    });
  });
  return segments;
}
function buildWindow(segments, startIndex, targetMs, durationMs) {
  const first = segments[startIndex];
  const startMs = Math.max(0, Math.min(first.startMs, durationMs - targetMs));
  const endMs = Math.min(durationMs, startMs + targetMs);
  const included = segments.filter(segment =>
    segment.endMs > startMs && segment.startMs < endMs
  );
  if (!included.length) return null;
  const text = included.map(segment => segment.text).join(" ").trim();
  if (!text) return null;
  return { startMs, endMs, segments: included, text };
}
function createCandidate(window, request, artifact, candidateNumber) {
  const text = window.text;
  const words = wordsOf(text);
  const hook = scoreSignal(text, HOOK_PATTERNS, 0.05);
  const surprise = scoreSignal(text, SURPRISE_PATTERNS, 0.05);
  const emotional = scoreSignal(text, EMOTION_PATTERNS, 0.05);
  const useful = scoreSignal(text, USEFUL_PATTERNS, 0.05);
  const humor = scoreSignal(text, HUMOR_PATTERNS, 0);
  const controversy = scoreSignal(text, CONTROVERSY_PATTERNS, 0);
  const hasEnding = /[.!?]["')\]]*$/.test(text);
  const sentenceCount = (text.match(/[.!?]+/g) || []).length;
  const story = clamp((hasEnding ? 0.35 : 0.1) + Math.min(sentenceCount, 3) * 0.15 + (words.length >= 35 ? 0.2 : 0));
  const lexicalDensity = words.length ? new Set(words).size / words.length : 0;
  const signals = {};
  if (request.includeSignals.includes("hook")) signals.hook = hook;
  if (request.includeSignals.includes("surprise")) signals.surprise = surprise;
  if (request.includeSignals.includes("emotional_intensity")) signals.emotional_intensity = emotional;
  if (request.includeSignals.includes("useful_information")) signals.useful_information = useful;
  if (request.includeSignals.includes("story_completeness")) signals.story_completeness = story;
  if (request.includeSignals.includes("humor")) signals.humor = humor;
  if (request.includeSignals.includes("controversy")) signals.controversy = controversy;
  const available = Object.values(signals);
  const score = clamp(available.length ? available.reduce((sum, value) => sum + value, 0) / available.length * 0.75 + lexicalDensity * 0.25 : lexicalDensity);
  const evidence = window.segments.map(segment => ({
    type: "transcript_segment",
    reference: request.transcriptArtifactReference,
    segmentIndex: segment.index,
    startMs: Math.max(window.startMs, segment.startMs),
    endMs: Math.min(window.endMs, segment.endMs)
  })).filter(item => item.endMs > item.startMs);
  const titleText = text.replace(/\s+/g, " ").trim();
  const title = titleText.length > 68 ? titleText.slice(0, 65).trimEnd() + "…" : titleText;
  return Object.freeze({
    id: stableId(window.startMs, window.endMs, text),
    startMs: window.startMs, endMs: window.endMs,
    title: title || "Transcript moment " + candidateNumber,
    reason: "Transcript heuristic: " + [
      hook > 0.35 ? "hook-like phrasing" : null,
      surprise > 0.35 ? "contrast or surprise wording" : null,
      emotional > 0.35 ? "emotion-related wording" : null,
      useful > 0.35 ? "instructional or explanatory wording" : null,
      story > 0.55 ? "a sentence sequence with an apparent ending" : null
    ].filter(Boolean).join(", ") || "distinctive wording and transcript structure",
    score,
    status: "needs_review",
    signals: Object.freeze(signals),
    evidence: Object.freeze(evidence),
    humanReviewRequired: true,
    diagnostic: Object.freeze({ method: "deterministic-transcript-heuristics", lexicalDiversity: lexicalDensity })
  });
}

/**
 * Analyze transcript text only. Audio energy, visual change, facial expressions,
 * speaker emotion, and true semantic/story understanding are deliberately not inferred.
 *
 * artifact shape:
 * { artifactReference, sourceFingerprint, segments: [{startMs,endMs,text}] }
 */
export function analyzeTranscriptHighlights({ request, transcriptArtifact } = {}) {
  if (!isRecord(request) || request.contractVersion !== HIGHLIGHT_DETECTION_CONTRACT_VERSION) {
    throw new TypeError("A valid highlight-detection request is required.");
  }
  const segments = validateTranscriptArtifact(transcriptArtifact, request);
  if (!segments.length) {
    return Object.freeze({
      contractVersion: HIGHLIGHT_DETECTION_CONTRACT_VERSION,
      jobId: request.jobId, requestId: request.requestId,
      sourceFingerprint: request.sourceFingerprint,
      transcriptArtifactReference: request.transcriptArtifactReference,
      networkUsed: false, realtimePlaybackUsed: false, sourceModified: false,
      viralityGuaranteed: false, candidates: Object.freeze([]),
      warnings: Object.freeze(["Transcript contains no speech segments; no candidates were generated."])
    });
  }

  const targetMs = Math.min(
    request.targetClipDurationMs.max,
    Math.max(request.targetClipDurationMs.min, Math.min(30000, request.source.durationMs))
  );
  const stepMs = Math.max(5000, Math.floor(targetMs / 2));
  const raw = [];
  for (let index = 0; index < segments.length; index++) {
    const window = buildWindow(segments, index, targetMs, request.source.durationMs);
    if (!window || window.endMs - window.startMs < request.targetClipDurationMs.min) continue;
    if (window.text.length < 24) continue;
    const candidate = createCandidate(window, request, transcriptArtifact, raw.length + 1);
    if (raw.some(existing => existing.startMs === candidate.startMs && existing.endMs === candidate.endMs)) continue;
    raw.push(candidate);
    if (raw.length >= request.limits.maxCandidates * 8) break;
  }

  const ranked = [...raw].sort((a, b) => b.score - a.score || a.startMs - b.startMs);
  const selected = [];
  for (const candidate of ranked) {
    const separated = selected.every(existing =>
      candidate.endMs + request.limits.minCandidateGapMs <= existing.startMs ||
      existing.endMs + request.limits.minCandidateGapMs <= candidate.startMs
    );
    if (separated) selected.push(candidate);
    if (selected.length >= request.limits.maxCandidates) break;
  }
  selected.sort((a, b) => a.startMs - b.startMs);
  const warnings = [
    "Transcript-only heuristic analysis; not a trained semantic highlight model.",
    "Audio energy and visual-change evidence were not analyzed.",
    "Signal values are heuristic ranking features, not calibrated probabilities."
  ];
  if (selected.length < request.limits.maxCandidates) warnings.push("Fewer candidates were found than the configured maximum; no weak clips were fabricated.");
  const result = Object.freeze({
    contractVersion: HIGHLIGHT_DETECTION_CONTRACT_VERSION,
    jobId: request.jobId, requestId: request.requestId,
    sourceFingerprint: request.sourceFingerprint,
    transcriptArtifactReference: request.transcriptArtifactReference,
    networkUsed: false, realtimePlaybackUsed: false, sourceModified: false,
    viralityGuaranteed: false, candidates: Object.freeze(selected),
    warnings: Object.freeze(warnings)
  });
  const validation = validateHighlightDetectionResult(result, request);
  if (!validation.valid) throw new Error("Transcript highlight output failed contract validation: " + validation.reasons.join(" "));
  return result;
}
