// ViralCut extraction artifact manifest contract, Phase 4 Step 34.
// Joins verified local extraction artifacts into one durable manifest; it does not extract or hash media.
export const EXTRACTION_MANIFEST_VERSION = 1;
const isRecord = value => value !== null && typeof value === "object" && !Array.isArray(value);
const isText = value => typeof value === "string" && value.trim().length > 0;
const positive = value => Number.isFinite(value) && value > 0;
const nonNegative = value => Number.isFinite(value) && value >= 0;
const ARTIFACT_TYPES = Object.freeze(["audio_master", "speech_audio", "video_index", "keyframe_index", "frame_manifest", "scene_manifest", "motion_manifest"]);

export function createExtractionManifestPlan({ jobId, sourceReference, inspectionReport, selectedStreams, requiredArtifacts = ["audio_master", "speech_audio", "video_index", "keyframe_index"] } = {}) {
  if (!isText(jobId) || !isText(sourceReference)) throw new TypeError("jobId and durable sourceReference are required.");
  if (!isRecord(inspectionReport) || inspectionReport.jobId !== jobId || !Array.isArray(inspectionReport.streams)) {
    throw new TypeError("A matching source inspection report is required.");
  }
  if (!isRecord(selectedStreams)) throw new TypeError("Selected stream indexes are required.");
  if (!Array.isArray(requiredArtifacts) || requiredArtifacts.length === 0 || requiredArtifacts.some(type => !ARTIFACT_TYPES.includes(type))) {
    throw new RangeError("requiredArtifacts must contain supported artifact types.");
  }
  const selectedVideo = selectedStreams.videoStreamIndex;
  const selectedAudio = selectedStreams.audioStreamIndex;
  if (selectedVideo !== null && selectedVideo !== undefined && !inspectionReport.streams.some(s => s.type === "video" && s.index === selectedVideo)) {
    throw new RangeError("Selected video stream is not in the inspection report.");
  }
  if (selectedAudio !== null && selectedAudio !== undefined && !inspectionReport.streams.some(s => s.type === "audio" && s.index === selectedAudio)) {
    throw new RangeError("Selected audio stream is not in the inspection report.");
  }
  return Object.freeze({
    contractVersion: EXTRACTION_MANIFEST_VERSION,
    jobId,
    sourceReference,
    source: Object.freeze({
      durationMs: inspectionReport.durationMs ?? null,
      sizeBytes: inspectionReport.sizeBytes ?? null,
      containerFormat: inspectionReport.container?.formatName ?? null
    }),
    selectedStreams: Object.freeze({ videoStreamIndex: selectedVideo ?? null, audioStreamIndex: selectedAudio ?? null }),
    requiredArtifacts: Object.freeze([...new Set(requiredArtifacts)]),
    allowedArtifactTypes: ARTIFACT_TYPES,
    verification: Object.freeze({
      requireDurableReferences: true,
      requirePositiveByteSize: true,
      requireIntegrityDigest: true,
      requireReadableArtifact: true,
      requireSourceTimestampMetadata: true,
      sourceMustRemainUnmodified: true
    }),
    execution: Object.freeze({ localOnly: true, networkRequired: false })
  });
}

export function validateExtractionManifest(manifest, plan) {
  if (!isRecord(manifest) || !isRecord(plan)) return { valid: false, reasons: ["Manifest or plan is invalid."], warnings: [] };
  const reasons = [], warnings = [];
  if (manifest.contractVersion !== EXTRACTION_MANIFEST_VERSION || manifest.jobId !== plan.jobId) reasons.push("Manifest version or job identity does not match.");
  if (manifest.sourceReference !== plan.sourceReference) reasons.push("Manifest source identity does not match the plan.");
  if (manifest.status !== "completed" && manifest.status !== "completed_with_warnings") reasons.push("Extraction manifest is not complete.");
  if (!Array.isArray(manifest.artifacts)) reasons.push("Artifact list is missing.");
  else {
    const ids = new Set(), types = new Set();
    for (const artifact of manifest.artifacts) {
      if (!isRecord(artifact) || !isText(artifact.artifactId) || !isText(artifact.type) ||
          !ARTIFACT_TYPES.includes(artifact.type) || !isText(artifact.artifactReference)) {
        reasons.push("Every artifact requires a unique ID, supported type, and durable reference.");
        break;
      }
      if (ids.has(artifact.artifactId)) reasons.push("Artifact IDs must be unique.");
      ids.add(artifact.artifactId);
      types.add(artifact.type);
      if (!positive(artifact.byteSize)) reasons.push("Artifact byte size must be positive.");
      if (!isText(artifact.integrityDigest) || !isText(artifact.digestAlgorithm)) reasons.push("Artifact integrity digest and algorithm are required.");
      if (artifact.readable !== true) reasons.push("Every committed artifact must pass a readability check.");
      if (artifact.sourceModified === true) reasons.push("Extraction must not modify the original source.");
      if (artifact.sourceStartMs != null && !nonNegative(artifact.sourceStartMs)) reasons.push("Artifact source start timestamp is invalid.");
      if (artifact.sourceDurationMs != null && !positive(artifact.sourceDurationMs)) reasons.push("Artifact source duration is invalid.");
      if (artifact.sourceStreamIndex != null && (!Number.isInteger(artifact.sourceStreamIndex) || artifact.sourceStreamIndex < 0)) reasons.push("Artifact source stream index is invalid.");
    }
    for (const required of plan.requiredArtifacts) if (!types.has(required)) reasons.push("Required artifact is missing: " + required + ".");
  }
  if (manifest.sourceIntegrity?.unchanged !== true) reasons.push("The source must be verified unchanged.");
  if (manifest.sourceIntegrity?.verified !== true) reasons.push("Source integrity verification is missing.");
  if (manifest.networkUsed === true) reasons.push("Extraction manifest reports network use.");
  if (manifest.totalBytes != null && (!positive(manifest.totalBytes) || !Array.isArray(manifest.artifacts) ||
      manifest.totalBytes < manifest.artifacts.reduce((sum, item) => sum + (Number.isFinite(item?.byteSize) ? item.byteSize : 0), 0))) {
    reasons.push("Manifest totalBytes is invalid or smaller than its artifacts.");
  }
  if (Array.isArray(manifest.warnings)) warnings.push(...manifest.warnings.filter(isText));
  return Object.freeze({ valid: reasons.length === 0, reasons: [...new Set(reasons)], warnings: [...new Set(warnings)] });
}

export function summarizeExtractionManifest(manifest, plan) {
  const validation = validateExtractionManifest(manifest, plan);
  const artifacts = Array.isArray(manifest?.artifacts) ? manifest.artifacts : [];
  return Object.freeze({
    valid: validation.valid,
    status: validation.valid ? manifest.status : "invalid",
    artifactCount: artifacts.length,
    totalBytes: artifacts.reduce((sum, item) => sum + (Number.isFinite(item?.byteSize) && item.byteSize > 0 ? item.byteSize : 0), 0),
    artifactTypes: [...new Set(artifacts.map(item => item?.type).filter(type => ARTIFACT_TYPES.includes(type)))],
    reasons: validation.reasons,
    warnings: validation.warnings
  });
}
