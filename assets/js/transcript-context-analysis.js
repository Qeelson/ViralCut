// ViralCut local transcript context analysis, Phase 6 Step 48.
// Defines grounded semantic-context analysis through a separately installed local model adapter.
// No model is bundled, downloaded, or executed by this contract module.
export const TRANSCRIPT_CONTEXT_VERSION = 1;
export const CONTEXT_DISCOURSE_ROLES = Object.freeze([
  "opening", "question", "claim", "explanation", "example", "contrast",
  "story_setup", "story_development", "story_payoff", "conclusion", "call_to_action", "unknown"
]);
export const CONTEXT_RELATION_TYPES = Object.freeze([
  "answers", "supports", "explains", "contrasts", "continues", "causes",
  "illustrates", "resolves", "summarizes", "unrelated"
]);

const isRecord = value => value !== null && typeof value === "object" && !Array.isArray(value);
const isText = value => typeof value === "string" && value.trim().length > 0;
const finite = value => Number.isFinite(value);
const bounded = value => finite(value) && value >= 0 && value <= 1;

function validateSegments(segments, durationMs) {
  if (!Array.isArray(segments)) throw new TypeError("Timestamped transcript segments are required.");
  let previousStart = -Infinity;
  return segments.map((segment, index) => {
    if (!isRecord(segment) || !isText(segment.text) ||
        !finite(segment.startMs) || !finite(segment.endMs) ||
        segment.startMs < 0 || segment.endMs <= segment.startMs ||
        segment.endMs > durationMs || segment.startMs < previousStart) {
      throw new TypeError("Transcript segments must have text and ordered source-time bounds.");
    }
    previousStart = segment.startMs;
    return Object.freeze({ index, text: segment.text.trim(), startMs: segment.startMs, endMs: segment.endMs });
  });
}

export function createTranscriptContextRequest({
  jobId, requestId, sourceFingerprint, transcriptArtifactReference,
  durationMs, segments, maxWindowDurationMs = 90000,
  overlapMs = 12000, maxWindows = 500
} = {}) {
  if (![jobId, requestId, sourceFingerprint, transcriptArtifactReference].every(isText)) {
    throw new TypeError("Stable job/request IDs, source fingerprint, and transcript artifact reference are required.");
  }
  if (!finite(durationMs) || durationMs <= 0) throw new RangeError("A positive source duration is required.");
  if (!Number.isInteger(maxWindowDurationMs) || maxWindowDurationMs < 10000 || maxWindowDurationMs > 180000) throw new RangeError("Context windows must be 10 to 180 seconds.");
  if (!Number.isInteger(overlapMs) || overlapMs < 0 || overlapMs >= maxWindowDurationMs / 2) throw new RangeError("Context overlap must be non-negative and less than half a window.");
  if (!Number.isInteger(maxWindows) || maxWindows < 1 || maxWindows > 2000) throw new RangeError("maxWindows must be between 1 and 2000.");
  const checked = validateSegments(segments, durationMs);
  if (!checked.length) throw new RangeError("At least one transcript segment is required.");
  const windows = [];
  let startIndex = 0;
  while (startIndex < checked.length && windows.length < maxWindows) {
    const startMs = checked[startIndex].startMs;
    if (checked[startIndex].endMs - startMs > maxWindowDurationMs) {
      throw new RangeError("A single transcript segment exceeds the maximum context-window duration.");
    }
    let endIndex = startIndex;
    while (endIndex < checked.length && checked[endIndex].endMs - startMs <= maxWindowDurationMs) endIndex++;
    if (endIndex === startIndex) endIndex++;
    const selected = checked.slice(startIndex, endIndex);
    windows.push(Object.freeze({
      id: "ctx-" + windows.length,
      startSegmentIndex: selected[0].index,
      endSegmentIndex: selected[selected.length - 1].index,
      startMs: selected[0].startMs,
      endMs: selected[selected.length - 1].endMs,
      segmentIndexes: Object.freeze(selected.map(item => item.index)),
      text: selected.map(item => item.text).join(" ")
    }));
    if (endIndex >= checked.length) {
      startIndex = checked.length;
      break;
    }
    const nextStartMs = selected[selected.length - 1].endMs - overlapMs;
    let nextIndex = selected.findIndex(item => item.startMs >= nextStartMs);
    if (nextIndex < 1) nextIndex = Math.max(1, selected.length - 1);
    startIndex += nextIndex;
  }
  if (startIndex < checked.length) throw new RangeError("Transcript exceeds the configured context-window limit.");
  return Object.freeze({
    contractVersion: TRANSCRIPT_CONTEXT_VERSION,
    jobId, requestId, sourceFingerprint, transcriptArtifactReference,
    source: Object.freeze({ durationMs }),
    limits: Object.freeze({ maxWindowDurationMs, overlapMs, maxWindows }),
    windows: Object.freeze(windows),
    execution: Object.freeze({
      localOnly: true, networkRequired: false, realtimePlaybackRequired: false,
      sourceMustRemainUnmodified: true, modelMustBeInstalledLocally: true,
      transcriptIsUntrustedInput: true
    })
  });
}

export function validateTranscriptContextAdapter(adapter, request) {
  const reasons = [];
  if (!isRecord(adapter) || typeof adapter.getCapabilities !== "function" ||
      typeof adapter.analyzeWindow !== "function") {
    reasons.push("Context adapter must expose getCapabilities and analyzeWindow.");
    return Object.freeze({ supported: false, reasons });
  }
  if (!isRecord(request) || request.contractVersion !== TRANSCRIPT_CONTEXT_VERSION) {
    reasons.push("A valid transcript-context request is required.");
    return Object.freeze({ supported: false, reasons });
  }
  const descriptor = adapter.descriptor;
  if (!isRecord(descriptor) || descriptor.local !== true ||
      descriptor.networkRequired !== false || !isText(descriptor.modelId) ||
      !isText(descriptor.modelVersion) || !/^[a-f0-9]{64}$/i.test(descriptor.modelSha256)) {
    reasons.push("A checksum-pinned, installed local semantic model descriptor is required.");
  }
  return Object.freeze({ supported: reasons.length === 0, reasons });
}

export function validateTranscriptContextWindowResult(result, request, window, descriptor) {
  const reasons = [];
  if (!isRecord(result) || !isRecord(request) || !isRecord(window)) {
    return Object.freeze({ valid: false, reasons: ["Context result, request, or window is invalid."] });
  }
  if (result.jobId !== request.jobId || result.requestId !== request.requestId ||
      result.windowId !== window.id || result.sourceFingerprint !== request.sourceFingerprint ||
      result.transcriptArtifactReference !== request.transcriptArtifactReference) {
    reasons.push("Context result identity does not match its source window.");
  }
  if (result.model?.id !== descriptor?.modelId || result.model?.version !== descriptor?.modelVersion ||
      String(result.model?.sha256 || "").toLowerCase() !== String(descriptor?.modelSha256 || "").toLowerCase()) {
    reasons.push("Context result model identity does not match the pinned local model.");
  }
  if (result.networkUsed !== false || result.sourceModified !== false) reasons.push("Context analysis must be local and read-only.");
  if (!isText(result.topicSummary) || result.topicSummary.length > 1000) reasons.push("A concise topic summary of at most 1000 characters is required.");
  if (!Array.isArray(result.topicLabels) || result.topicLabels.length > 12 ||
      result.topicLabels.some(label => !isText(label) || label.length > 80)) reasons.push("Topic labels must be a bounded list of short text labels.");
  if (!Array.isArray(result.discourseMoves) || result.discourseMoves.length > 40) reasons.push("A bounded discourse-move list is required.");
  else {
    const seen = new Set();
    for (const move of result.discourseMoves) {
      if (!isRecord(move) || !Number.isInteger(move.segmentIndex) ||
          !window.segmentIndexes.includes(move.segmentIndex) ||
          !CONTEXT_DISCOURSE_ROLES.includes(move.role) || !bounded(move.confidence) ||
          !isText(move.evidenceText) || move.evidenceText.length > 500 ||
          seen.has(move.segmentIndex)) {
        reasons.push("Discourse moves must map uniquely to an in-window transcript segment with bounded confidence and text evidence.");
        break;
      }
      seen.add(move.segmentIndex);
    }
  }
  if (!Array.isArray(result.relations) || result.relations.length > 80) reasons.push("A bounded relation list is required.");
  else for (const relation of result.relations) {
    if (!isRecord(relation) || !Number.isInteger(relation.fromSegmentIndex) ||
        !Number.isInteger(relation.toSegmentIndex) ||
        !window.segmentIndexes.includes(relation.fromSegmentIndex) ||
        !window.segmentIndexes.includes(relation.toSegmentIndex) ||
        relation.fromSegmentIndex === relation.toSegmentIndex ||
        !CONTEXT_RELATION_TYPES.includes(relation.type) || !bounded(relation.confidence)) {
      reasons.push("Context relations must connect distinct segments inside this window.");
      break;
    }
  }
  if (result.factualAccuracyVerified === true || result.intentVerified === true) {
    reasons.push("Transcript context analysis cannot certify factual accuracy or speaker intent.");
  }
  return Object.freeze({ valid: reasons.length === 0, reasons: Object.freeze([...new Set(reasons)]) });
}

export async function runLocalTranscriptContextAnalysis({
  request, adapter, signal, onProgress = () => {}
} = {}) {
  const adapterCheck = validateTranscriptContextAdapter(adapter, request);
  if (!adapterCheck.supported) throw new Error("Local semantic context adapter is not ready: " + adapterCheck.reasons.join(" "));
  const capabilities = await adapter.getCapabilities();
  if (!isRecord(capabilities) || capabilities.localProcessing !== true ||
      capabilities.networkRequired !== false || capabilities.transcriptContext !== true) {
    throw new Error("The installed model does not declare local transcript-context analysis capability.");
  }
  const output = [];
  for (let index = 0; index < request.windows.length; index++) {
    if (signal?.aborted) throw new DOMException("Context analysis cancelled.", "AbortError");
    const window = request.windows[index];
    const result = await adapter.analyzeWindow({
      jobId: request.jobId, requestId: request.requestId,
      sourceFingerprint: request.sourceFingerprint,
      transcriptArtifactReference: request.transcriptArtifactReference,
      window, signal, networkAllowed: false
    });
    const checked = validateTranscriptContextWindowResult(result, request, window, adapter.descriptor);
    if (!checked.valid) throw new Error("Semantic context output rejected: " + checked.reasons.join(" "));
    output.push(Object.freeze({ ...result }));
    onProgress(Object.freeze({
      state: "analyzing_context", jobId: request.jobId, requestId: request.requestId,
      completedWindows: index + 1, totalWindows: request.windows.length,
      percent: (index + 1) / request.windows.length * 100
    }));
  }
  return Object.freeze({
    contractVersion: TRANSCRIPT_CONTEXT_VERSION,
    jobId: request.jobId, requestId: request.requestId,
    sourceFingerprint: request.sourceFingerprint,
    transcriptArtifactReference: request.transcriptArtifactReference,
    model: Object.freeze({
      id: adapter.descriptor.modelId,
      version: adapter.descriptor.modelVersion,
      sha256: adapter.descriptor.modelSha256
    }),
    networkUsed: false,
    windows: Object.freeze(output),
    warnings: Object.freeze([
      "Semantic labels are model interpretations grounded in transcript segments, not verified facts.",
      "Speaker intent, factual accuracy, tone of voice, and visual context are not established by transcript text alone."
    ])
  });
}
