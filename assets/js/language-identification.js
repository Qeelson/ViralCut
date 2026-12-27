// ViralCut local speech-language identification contract, Phase 5 Step 41.
// Normalizes runtime language predictions; it does not bundle or claim a language detector.
export const LANGUAGE_IDENTIFICATION_VERSION = 1;
const isRecord = value => value !== null && typeof value === "object" && !Array.isArray(value);
const isText = value => typeof value === "string" && value.trim().length > 0;
const finite = value => Number.isFinite(value);

export function createLanguageIdentificationRequest({ jobId, requestId, audioArtifactReference, modelId, modelVersion, allowedLanguages = [], minimumConfidence = 0.7, minimumSpeechMs = 1500 } = {}) {
  if (!isText(jobId) || !isText(requestId) || !isText(audioArtifactReference) || !isText(modelId) || !isText(modelVersion)) throw new TypeError("Job, request, local audio artifact, and pinned language-model identity are required.");
  if (!Array.isArray(allowedLanguages) || allowedLanguages.some(code => !/^[a-z]{2,3}(?:-[A-Z]{2})?$/.test(code))) throw new TypeError("Allowed languages must use normalized BCP-47 language tags.");
  if (!finite(minimumConfidence) || minimumConfidence < 0 || minimumConfidence > 1) throw new RangeError("Minimum confidence must be between 0 and 1.");
  if (!Number.isSafeInteger(minimumSpeechMs) || minimumSpeechMs < 250 || minimumSpeechMs > 30000) throw new RangeError("Minimum speech duration must be between 250 and 30000 ms.");
  return Object.freeze({
    contractVersion: LANGUAGE_IDENTIFICATION_VERSION,
    jobId, requestId, audioArtifactReference,
    model: Object.freeze({ id: modelId, version: modelVersion }),
    allowedLanguages: Object.freeze([...new Set(allowedLanguages)]),
    minimumConfidence, minimumSpeechMs,
    localOnly: true, networkRequired: false, realtimePlaybackRequired: false
  });
}

export function normalizeLanguageTag(tag) {
  if (!isText(tag)) throw new TypeError("Language tag is required.");
  const normalized = tag.trim().replace(/_/g, "-");
  if (!/^[a-zA-Z]{2,3}(?:-[a-zA-Z]{2})?$/.test(normalized)) throw new TypeError("Language tag must be a supported two/three-letter language tag with optional region.");
  const [language, region] = normalized.split("-");
  return region ? `${language.toLowerCase()}-${region.toUpperCase()}` : language.toLowerCase();
}

export function validateLanguageIdentificationResult(result, request) {
  const reasons = [];
  if (!isRecord(request) || request.contractVersion !== LANGUAGE_IDENTIFICATION_VERSION) reasons.push("Matching language-identification request is required.");
  if (!isRecord(result) || result.contractVersion !== LANGUAGE_IDENTIFICATION_VERSION) reasons.push("Versioned language-identification result is required.");
  if (reasons.length) return Object.freeze({ valid: false, reasons });
  if (result.jobId !== request.jobId || result.requestId !== request.requestId) reasons.push("Job/request identity mismatch.");
  if (result.audioArtifactReference !== request.audioArtifactReference) reasons.push("Language result references a different audio artifact.");
  if (result.model?.id !== request.model.id || result.model?.version !== request.model.version) reasons.push("Language model identity mismatch.");
  if (!["identified", "uncertain", "no_speech", "unsupported_language", "failed"].includes(result.status)) reasons.push("Unsupported language-identification status.");
  if (result.status === "identified" || result.status === "uncertain") {
    try {
      const language = normalizeLanguageTag(result.language);
      if (request.allowedLanguages.length && !request.allowedLanguages.includes(language)) reasons.push("Detected language is outside the allowed-language list.");
      if (!finite(result.confidence) || result.confidence < 0 || result.confidence > 1) reasons.push("Language confidence must be normalized from 0 to 1.");
      if (result.speechDurationMs !== undefined && (!finite(result.speechDurationMs) || result.speechDurationMs < 0)) reasons.push("Speech duration is invalid.");
      if (result.status === "identified" && result.confidence < request.minimumConfidence) reasons.push("Confidence is below the request threshold; result must not be treated as confirmed.");
      if (result.status === "identified" && result.speechDurationMs !== undefined && result.speechDurationMs < request.minimumSpeechMs) reasons.push("Insufficient speech duration for a confirmed language decision.");
    } catch (error) { reasons.push(error.message); }
  }
  if (result.localOnly !== true || result.networkUsed === true) reasons.push("Language identification must be local and network-free.");
  if (result.realtimePlaybackRequired !== false) reasons.push("Language identification must not require real-time playback.");
  return Object.freeze({ valid: reasons.length === 0, reasons });
}

export function chooseTranscriptionLanguage({ requestedLanguage = "auto", identificationResult, manualOverride, minimumConfidence = 0.7 } = {}) {
  if (!finite(minimumConfidence) || minimumConfidence < 0 || minimumConfidence > 1) throw new RangeError("Minimum confidence must be between 0 and 1.");
  if (manualOverride !== undefined && manualOverride !== null) {
    const language = normalizeLanguageTag(manualOverride);
    return Object.freeze({ language, source: "manual_override", requiresConfirmation: false });
  }
  if (requestedLanguage !== "auto") {
    const language = normalizeLanguageTag(requestedLanguage);
    return Object.freeze({ language, source: "user_selection", requiresConfirmation: false });
  }
  if (!isRecord(identificationResult) || identificationResult.status !== "identified" ||
      !finite(identificationResult.confidence) || identificationResult.confidence < minimumConfidence) {
    return Object.freeze({ language: "auto", source: "uncertain_detection", requiresConfirmation: true });
  }
  return Object.freeze({ language: normalizeLanguageTag(identificationResult.language), source: "local_detection", requiresConfirmation: false });
}
