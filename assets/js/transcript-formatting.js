// ViralCut transcript punctuation and formatting contract, Phase 5 Step 43.
// Keeps raw recognition output intact; formatting is a separate, reversible presentation layer.
export const TRANSCRIPT_FORMATTING_VERSION = 1;
const isRecord = value => value !== null && typeof value === "object" && !Array.isArray(value);
const isText = value => typeof value === "string";
const finite = value => Number.isFinite(value);

export function createTranscriptFormattingRequest({ jobId, requestId, transcriptReference, language, modelId, modelVersion, operations = ["punctuation", "capitalization"], preserveWordTimestamps = true } = {}) {
  if (![jobId, requestId, transcriptReference, language, modelId, modelVersion].every(isText) || [jobId, requestId, transcriptReference, language, modelId, modelVersion].some(value => !value.trim())) throw new TypeError("Job/request IDs, transcript reference, language, and pinned formatter identity are required.");
  const allowed = new Set(["punctuation", "capitalization", "paragraphs"]);
  if (!Array.isArray(operations) || operations.length === 0 || operations.some(operation => !allowed.has(operation))) throw new TypeError("Formatting operations must be punctuation, capitalization, or paragraphs.");
  if (typeof preserveWordTimestamps !== "boolean") throw new TypeError("preserveWordTimestamps must be boolean.");
  return Object.freeze({
    contractVersion: TRANSCRIPT_FORMATTING_VERSION,
    jobId, requestId, transcriptReference, language,
    model: Object.freeze({ id: modelId, version: modelVersion }),
    operations: Object.freeze([...new Set(operations)]),
    preserveWordTimestamps,
    rawTranscriptMustRemainUnchanged: true,
    localOnly: true, networkRequired: false, realtimePlaybackRequired: false
  });
}

export function validateFormattedTranscriptResult(result, request, rawTranscript) {
  const reasons = [];
  if (!isRecord(request) || request.contractVersion !== TRANSCRIPT_FORMATTING_VERSION) reasons.push("Matching versioned formatting request is required.");
  if (!isRecord(result) || result.contractVersion !== TRANSCRIPT_FORMATTING_VERSION) reasons.push("Versioned formatting result is required.");
  if (reasons.length) return Object.freeze({ valid: false, reasons });
  if (result.jobId !== request.jobId || result.requestId !== request.requestId) reasons.push("Job/request identity mismatch.");
  if (result.transcriptReference !== request.transcriptReference) reasons.push("Formatter used a different transcript input.");
  if (result.model?.id !== request.model.id || result.model?.version !== request.model.version) reasons.push("Formatter model identity mismatch.");
  if (!["completed", "completed_with_warnings", "failed"].includes(result.status)) reasons.push("Unsupported formatting status.");
  if (!isText(result.formattedText) || !result.formattedText.trim()) reasons.push("Formatted transcript text is missing.");
  if (!isText(rawTranscript) || !rawTranscript.trim()) reasons.push("Original raw transcript must be supplied for comparison.");
  if (result.rawTranscript === rawTranscript) reasons.push("Result must explicitly retain the raw transcript separately from formatted text.");
  if (result.rawTranscript !== rawTranscript) reasons.push("Raw transcript was changed or not preserved exactly.");
  if (request.preserveWordTimestamps && !Array.isArray(result.wordTimestamps)) reasons.push("Word timestamps must be retained when requested.");
  if (Array.isArray(result.wordTimestamps)) {
    let previousStart = -1;
    for (const word of result.wordTimestamps) {
      if (!isRecord(word) || !isText(word.text) || !finite(word.startMs) || !finite(word.endMs) || word.startMs < previousStart || word.endMs <= word.startMs) reasons.push("Word timestamps must be valid and ordered on the source timeline.");
      else previousStart = word.startMs;
    }
  }
  if (result.localOnly !== true || result.networkUsed === true) reasons.push("Transcript formatting must be local and network-free.");
  if (result.realtimePlaybackRequired !== false) reasons.push("Transcript formatting must not require real-time playback.");
  if (result.sourceAudioModified === true) reasons.push("Transcript formatting must not modify source audio.");
  return Object.freeze({ valid: reasons.length === 0, reasons });
}

export function createFormattedTranscriptView({ rawText, formattedText, wordTimestamps = [] } = {}) {
  if (!isText(rawText) || !isText(formattedText)) throw new TypeError("Raw and formatted transcript text are required.");
  if (!Array.isArray(wordTimestamps)) throw new TypeError("wordTimestamps must be an array.");
  return Object.freeze({
    rawText,
    formattedText,
    wordTimestamps: Object.freeze(wordTimestamps.map(word => Object.freeze({ ...word }))),
    canRevert: true,
    sourceTextPreserved: true
  });
}
