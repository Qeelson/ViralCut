// ViralCut local speaker diarization contract, Phase 5 Step 42.
// Separates anonymous voice turns; it does not identify real-world people or bundle a diarization engine.
export const SPEAKER_DIARIZATION_VERSION = 1;
const isRecord = value => value !== null && typeof value === "object" && !Array.isArray(value);
const isText = value => typeof value === "string" && value.trim().length > 0;
const finite = value => Number.isFinite(value);

export function createDiarizationRequest({ jobId, requestId, audioArtifactReference, timestampManifestReference, modelId, modelVersion, minSpeakerDurationMs = 500, maxSpeakers = 16, overlapAllowed = true } = {}) {
  if (![jobId, requestId, audioArtifactReference, timestampManifestReference, modelId, modelVersion].every(isText)) throw new TypeError("Job/request IDs, local audio and timestamp references, and pinned model identity are required.");
  if (!Number.isSafeInteger(minSpeakerDurationMs) || minSpeakerDurationMs < 100 || minSpeakerDurationMs > 10000) throw new RangeError("Minimum speaker duration must be between 100 and 10000 ms.");
  if (!Number.isSafeInteger(maxSpeakers) || maxSpeakers < 1 || maxSpeakers > 64) throw new RangeError("Maximum speaker count must be between 1 and 64.");
  if (typeof overlapAllowed !== "boolean") throw new TypeError("overlapAllowed must be boolean.");
  return Object.freeze({
    contractVersion: SPEAKER_DIARIZATION_VERSION,
    jobId, requestId, audioArtifactReference, timestampManifestReference,
    model: Object.freeze({ id: modelId, version: modelVersion }),
    minSpeakerDurationMs, maxSpeakers, overlapAllowed,
    localOnly: true, networkRequired: false, realtimePlaybackRequired: false
  });
}

export function validateDiarizationResult(result, request) {
  const reasons = [];
  if (!isRecord(request) || request.contractVersion !== SPEAKER_DIARIZATION_VERSION) reasons.push("Matching versioned diarization request is required.");
  if (!isRecord(result) || result.contractVersion !== SPEAKER_DIARIZATION_VERSION) reasons.push("Versioned diarization result is required.");
  if (reasons.length) return Object.freeze({ valid: false, reasons });
  if (result.jobId !== request.jobId || result.requestId !== request.requestId) reasons.push("Job/request identity mismatch.");
  if (result.audioArtifactReference !== request.audioArtifactReference || result.timestampManifestReference !== request.timestampManifestReference) reasons.push("Input artifact or timestamp manifest mismatch.");
  if (result.model?.id !== request.model.id || result.model?.version !== request.model.version) reasons.push("Diarization model identity mismatch.");
  if (!["completed", "completed_with_warnings", "no_speech", "failed", "unsupported"].includes(result.status)) reasons.push("Unsupported diarization status.");
  if (!Array.isArray(result.speakers) || result.speakers.length > request.maxSpeakers) reasons.push("Speaker list is missing or exceeds the configured maximum.");
  if (!Array.isArray(result.segments)) reasons.push("Speaker segments must be an array.");
  const speakerIds = new Set();
  for (const speaker of result.speakers || []) {
    if (!isRecord(speaker) || !isText(speaker.id) || speakerIds.has(speaker.id)) reasons.push("Speaker IDs must be unique non-empty strings.");
    else speakerIds.add(speaker.id);
  }
  let previousStart = -1;
  for (const segment of result.segments || []) {
    if (!isRecord(segment) || !finite(segment.startMs) || !finite(segment.endMs) || segment.startMs < 0 || segment.endMs <= segment.startMs) {
      reasons.push("Every speaker segment requires valid non-negative source timestamps.");
      continue;
    }
    if (segment.startMs < previousStart) reasons.push("Speaker segments must be ordered by source start time.");
    previousStart = segment.startMs;
    if (segment.speakerId !== null && !speakerIds.has(segment.speakerId)) reasons.push("Segment references an unknown speaker ID.");
    if (segment.endMs - segment.startMs < request.minSpeakerDurationMs) reasons.push("Speaker segment is shorter than the configured minimum.");
  }
  if (request.overlapAllowed === false) {
    const ordered = [...(result.segments || [])].sort((a, b) => a.startMs - b.startMs);
    for (let i = 1; i < ordered.length; i++) if (ordered[i].startMs < ordered[i - 1].endMs) reasons.push("Overlapping segments are not allowed by this request.");
  }
  if (result.status === "no_speech" && (result.segments?.length || result.speakers?.length)) reasons.push("A no-speech result cannot contain speaker segments or speakers.");
  if (result.localOnly !== true || result.networkUsed === true) reasons.push("Diarization must be local and network-free.");
  if (result.realtimePlaybackRequired !== false) reasons.push("Diarization must not require real-time playback.");
  if (result.realPersonIdentification === true || result.biometricIdentityClaim === true) reasons.push("Diarization may assign anonymous voice labels only, not identify a real person.");
  return Object.freeze({ valid: reasons.length === 0, reasons });
}

export function labelDiarizedTranscript({ transcriptSegments, diarizationSegments } = {}) {
  if (!Array.isArray(transcriptSegments) || !Array.isArray(diarizationSegments)) throw new TypeError("Transcript and diarization segment arrays are required.");
  const valid = segment => isRecord(segment) && finite(segment.startMs) && finite(segment.endMs) && segment.startMs >= 0 && segment.endMs > segment.startMs;
  if (!transcriptSegments.every(valid) || !diarizationSegments.every(valid)) throw new TypeError("All transcript and speaker segments need valid source timestamps.");
  return Object.freeze(transcriptSegments.map(transcript => {
    const overlaps = diarizationSegments.map(speaker => {
      const overlapMs = Math.max(0, Math.min(transcript.endMs, speaker.endMs) - Math.max(transcript.startMs, speaker.startMs));
      return { speakerId: speaker.speakerId ?? null, overlapMs };
    }).filter(item => item.overlapMs > 0).sort((a, b) => b.overlapMs - a.overlapMs);
    const best = overlaps[0];
    const total = overlaps.reduce((sum, item) => sum + item.overlapMs, 0);
    return Object.freeze({
      ...transcript,
      speakerId: best && best.overlapMs / (transcript.endMs - transcript.startMs) >= 0.5 ? best.speakerId : null,
      speakerAssignmentConfidence: best && total > 0 ? best.overlapMs / total : 0
    });
  }));
}
