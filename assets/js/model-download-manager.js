// ViralCut model download/install coordinator, Phase 5 Step 37.
// Coordinates a trusted native store adapter. It does not implement network or filesystem access.
import { createModelInstallManifest, validateModelManifest } from "./transcription-models.js";

export const MODEL_INSTALL_VERSION = 1;
export const MODEL_INSTALL_STATES = Object.freeze([
  "awaiting_approval", "checking_storage", "downloading", "paused",
  "verifying", "installing", "installed", "failed", "cancelled"
]);
const isRecord = value => value !== null && typeof value === "object" && !Array.isArray(value);
const isText = value => typeof value === "string" && value.trim().length > 0;
const safeBytes = value => Number.isSafeInteger(value) && value >= 0;

function assertManifest(manifest) {
  const validation = validateModelManifest(manifest);
  if (!validation.valid) throw new TypeError("Model cannot be installed: " + validation.reasons.join(" "));
  return createModelInstallManifest(manifest);
}

export function createModelDownloadRequest({
  manifest, userApproved = false, availableBytes,
  safetyReserveBytes = 64 * 1024 * 1024, requestId
} = {}) {
  if (userApproved !== true) throw new Error("Explicit user approval is required before a model download.");
  const install = assertManifest(manifest);
  if (!safeBytes(availableBytes)) throw new TypeError("A current local model-store free-space estimate is required.");
  if (!safeBytes(safetyReserveBytes)) throw new TypeError("The storage safety reserve is invalid.");
  if (!isText(requestId)) throw new TypeError("A stable model-install request ID is required.");
  const requiredBytes = install.expectedSizeBytes + safetyReserveBytes;
  if (!Number.isSafeInteger(requiredBytes)) throw new RangeError("Required storage size exceeds the safe integer range.");
  if (availableBytes < requiredBytes) {
    throw new RangeError("Not enough free storage. Free space must cover the model plus the safety reserve.");
  }
  return Object.freeze({
    version: MODEL_INSTALL_VERSION,
    requestId,
    modelId: install.modelId,
    modelVersion: install.version,
    backend: install.backend,
    sourceUrl: install.downloadUrl,
    expectedSizeBytes: install.expectedSizeBytes,
    expectedSha256: install.expectedSha256.toLowerCase(),
    weightsLicense: install.weightsLicense,
    runtimeLicense: install.runtimeLicense,
    storage: Object.freeze({ availableBytes, safetyReserveBytes, requiredBytes }),
    approval: Object.freeze({ userApproved: true, approvedAt: new Date().toISOString() }),
    policy: Object.freeze({
      httpsOnly: true,
      localStoreOnly: true,
      streamToStaging: true,
      resumeInterruptedDownload: true,
      verifyExactSize: true,
      verifySha256BeforeInstall: true,
      atomicPromotionOnly: true,
      neverExposePartialModel: true,
      inferenceNetworkRequired: false
    })
  });
}

export function validateModelStoreCapabilities(capabilities, request) {
  const reasons = [];
  if (!isRecord(capabilities) || !isRecord(request)) {
    return Object.freeze({ supported: false, reasons: ["Store capability report or install request is invalid."] });
  }
  if (capabilities.localOnly !== true) reasons.push("Model storage must be local to this device.");
  if (capabilities.streamingWrites !== true) reasons.push("The store must write the download incrementally to avoid loading the entire model into memory.");
  if (capabilities.resumableDownloads !== true) reasons.push("The store must support resumable downloads.");
  if (capabilities.sha256Verification !== true) reasons.push("The store must verify SHA-256 against the downloaded bytes.");
  if (capabilities.atomicPromotion !== true) reasons.push("The store must atomically promote a verified staged file.");
  if (capabilities.partialCleanup !== true) reasons.push("The store must be able to remove invalid partial files.");
  if (!safeBytes(capabilities.freeBytes)) reasons.push("The native store must report a valid current free-space estimate.");
  else if (capabilities.freeBytes < request.storage.requiredBytes) reasons.push("Current free storage is below the required model size and safety reserve.");
  return Object.freeze({ supported: reasons.length === 0, reasons });
}

export function validateModelDownloadProgress(progress, request, previousBytes = 0) {
  const reasons = [];
  if (!isRecord(progress) || !isRecord(request)) {
    return Object.freeze({ valid: false, reasons: ["Progress report or request is invalid."] });
  }
  if (progress.requestId !== request.requestId) reasons.push("Progress belongs to a different install request.");
  if (!safeBytes(progress.bytesReceived) || progress.bytesReceived > request.expectedSizeBytes) reasons.push("Received byte count is invalid or exceeds the expected model size.");
  if (!safeBytes(previousBytes) || progress.bytesReceived < previousBytes) reasons.push("Download progress must not move backwards.");
  if (progress.totalBytes != null && progress.totalBytes !== request.expectedSizeBytes) reasons.push("Server-reported total size does not match the pinned model manifest.");
  if (progress.complete === true && progress.bytesReceived !== request.expectedSizeBytes) reasons.push("A completed download must have the exact expected byte count.");
  return Object.freeze({
    valid: reasons.length === 0,
    reasons,
    percent: reasons.length ? null : Math.min(100, progress.bytesReceived / request.expectedSizeBytes * 100)
  });
}

export function validateStagedModel(staged, request) {
  const reasons = [];
  if (!isRecord(staged) || !isRecord(request)) {
    return Object.freeze({ valid: false, reasons: ["Staged-file report or install request is invalid."] });
  }
  if (staged.requestId !== request.requestId || staged.modelId !== request.modelId) reasons.push("Staged file identity does not match the install request.");
  if (staged.localOnly !== true || !isText(staged.stagingReference)) reasons.push("A local staged-file reference is required.");
  if (staged.fileSizeBytes !== request.expectedSizeBytes) reasons.push("Downloaded model size does not match the exact expected size.");
  if (String(staged.sha256 || "").toLowerCase() !== request.expectedSha256) reasons.push("Downloaded model SHA-256 does not match the pinned checksum.");
  if (staged.checksumVerified !== true) reasons.push("The store has not confirmed checksum verification.");
  return Object.freeze({ valid: reasons.length === 0, reasons: [...new Set(reasons)] });
}

export function createModelDownloadCheckpoint({ request, bytesReceived, partialReference, validator = null } = {}) {
  if (!isRecord(request) || !safeBytes(bytesReceived) || bytesReceived > request.expectedSizeBytes || !isText(partialReference)) {
    throw new TypeError("A valid request, received-byte offset, and local partial-file reference are required.");
  }
  return Object.freeze({
    version: MODEL_INSTALL_VERSION,
    requestId: request.requestId,
    modelId: request.modelId,
    modelVersion: request.modelVersion,
    expectedSizeBytes: request.expectedSizeBytes,
    expectedSha256: request.expectedSha256,
    bytesReceived,
    partialReference,
    validator: isText(validator) ? validator : null,
    state: "paused",
    updatedAt: new Date().toISOString()
  });
}

export function validateModelDownloadCheckpoint(checkpoint, request) {
  const reasons = [];
  if (!isRecord(checkpoint) || !isRecord(request)) return { valid: false, reasons: ["Checkpoint or request is invalid."] };
  for (const key of ["requestId", "modelId", "modelVersion", "expectedSizeBytes", "expectedSha256"]) {
    if (checkpoint[key] !== request[key]) reasons.push("Checkpoint " + key + " does not match the current model request.");
  }
  if (!safeBytes(checkpoint.bytesReceived) || checkpoint.bytesReceived > request.expectedSizeBytes) reasons.push("Checkpoint byte offset is invalid.");
  if (!isText(checkpoint.partialReference)) reasons.push("Checkpoint partial-file reference is missing.");
  return Object.freeze({ valid: reasons.length === 0, reasons });
}

// Adapter contract:
// - downloadToStaging() streams bytes to a private local partial file and reports progress.
// - verifyStagedFile() re-reads the completed bytes and computes SHA-256.
// - promoteStagedFile() atomically publishes only the verified file into the managed store.
// - discardStagedFile() removes invalid or cancelled partial data.
// The adapter must never make a partial model visible to inference.
export async function installVerifiedModel({
  request, adapter, capabilities, checkpoint = null,
  onProgress = () => {}, signal
} = {}) {
  if (!isRecord(request) || request.version !== MODEL_INSTALL_VERSION || request.approval?.userApproved !== true ||
      !isText(request.requestId) || !isText(request.modelId) || !isText(request.modelVersion) ||
      !isText(request.backend) || !safeBytes(request.expectedSizeBytes) || request.expectedSizeBytes === 0 ||
      !/^[a-f0-9]{64}$/i.test(request.expectedSha256 || "") ||
      !isText(request.sourceUrl) || new URL(request.sourceUrl).protocol !== "https:" ||
      !isRecord(request.storage) || !safeBytes(request.storage.requiredBytes) ||
      request.storage.requiredBytes < request.expectedSizeBytes) {
    throw new Error("A valid, explicitly approved, integrity-pinned model-install request is required.");
  }
  if (!isRecord(adapter) || typeof adapter.downloadToStaging !== "function" ||
      typeof adapter.verifyStagedFile !== "function" ||
      typeof adapter.promoteStagedFile !== "function" ||
      typeof adapter.discardStagedFile !== "function") {
    throw new TypeError("A complete native model-store adapter is required.");
  }
  const capabilityCheck = validateModelStoreCapabilities(capabilities, request);
  if (!capabilityCheck.supported) throw new Error("Model store is not ready: " + capabilityCheck.reasons.join(" "));
  if (checkpoint) {
    const checkpointCheck = validateModelDownloadCheckpoint(checkpoint, request);
    if (!checkpointCheck.valid) throw new Error("Cannot resume this download: " + checkpointCheck.reasons.join(" "));
  }
  if (signal?.aborted) throw new DOMException("Model installation cancelled.", "AbortError");

  let staged = null;
  let previousBytes = checkpoint?.bytesReceived ?? 0;
  try {
    const download = await adapter.downloadToStaging({
      request,
      checkpoint,
      signal,
      onProgress: progress => {
        const checked = validateModelDownloadProgress(progress, request, previousBytes);
        if (!checked.valid) throw new Error(checked.reasons.join(" "));
        previousBytes = progress.bytesReceived;
        onProgress(Object.freeze({ state: "downloading", ...progress, percent: checked.percent }));
      }
    });
    if (signal?.aborted) throw new DOMException("Model installation cancelled.", "AbortError");
    if (!isRecord(download) || download.complete !== true || download.requestId !== request.requestId) {
      throw new Error("The local store did not complete the model download.");
    }
    staged = await adapter.verifyStagedFile({ request, download, signal });
    const stagedCheck = validateStagedModel(staged, request);
    if (!stagedCheck.valid) throw new Error("Model verification failed: " + stagedCheck.reasons.join(" "));
    if (signal?.aborted) throw new DOMException("Model installation cancelled.", "AbortError");
    const installed = await adapter.promoteStagedFile({ request, staged, signal });
    if (!isRecord(installed) || installed.modelId !== request.modelId ||
        installed.version !== request.modelVersion || installed.availableLocally !== true ||
        installed.checksumVerified !== true || installed.sha256?.toLowerCase() !== request.expectedSha256 ||
        installed.fileSizeBytes !== request.expectedSizeBytes) {
      throw new Error("The store did not confirm an exact, verified installation.");
    }
    return Object.freeze({ state: "installed", installed });
  } catch (error) {
    if (staged) {
      try { await adapter.discardStagedFile({ request, staged }); } catch { /* preserve original error */ }
    }
    throw error;
  }
}
