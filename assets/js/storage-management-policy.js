// ViralCut local storage budget and cleanup policy, Phase 12 Step 120.
// Planning only: this module never deletes files or reserves disk space.
export const STORAGE_MANAGEMENT_POLICY_VERSION = 1;
const record = v => v !== null && typeof v === "object" && !Array.isArray(v);
const nonNegative = v => Number.isFinite(v) && v >= 0 ? v : null;
const MiB = 1024 * 1024;
const GiB = 1024 * MiB;

export function createStorageManagementPolicy({
  availableBytes = null,
  estimatedOutputBytes = null,
  estimatedTemporaryBytes = null,
  estimatedModelBytes = null,
  processingMode = "balanced",
  platform = "unknown"
} = {}) {
  if (![null, availableBytes, estimatedOutputBytes, estimatedTemporaryBytes, estimatedModelBytes].every(v => v === null || nonNegative(v) !== null) ||
      !["low", "balanced", "high"].includes(processingMode) ||
      !["unknown", "browser", "android", "desktop"].includes(platform)) {
    throw new TypeError("Storage budget inputs are invalid.");
  }
  const known = availableBytes !== null;
  const output = estimatedOutputBytes ?? 0;
  const temporary = estimatedTemporaryBytes ?? Math.max(256 * MiB, output * 0.2);
  const model = estimatedModelBytes ?? 0;
  const reserve = Math.max(512 * MiB, output * 0.15, processingMode === "high" ? GiB : 512 * MiB);
  const required = output + temporary + model + reserve;
  const enough = known && availableBytes >= required;
  const status = !known ? "preflight_required" : enough ? "ready" : "insufficient";
  return Object.freeze({
    policyVersion: STORAGE_MANAGEMENT_POLICY_VERSION,
    platform,
    status,
    availableBytes,
    estimatedOutputBytes: estimatedOutputBytes,
    estimatedTemporaryBytes: temporary,
    estimatedModelBytes: estimatedModelBytes,
    safetyReserveBytes: reserve,
    estimatedRequiredBytes: required,
    allowNewRender: enough,
    requireIncrementalWrites: true,
    maxTemporaryArtifacts: 2,
    deleteTemporaryArtifactsOnlyAfterVerifiedCommit: true,
    preserveSourceMedia: true,
    preserveCompletedExports: true,
    preserveJobHistoryAndCheckpoints: true,
    preserveDownloadedModelsInUse: true,
    cleanupRequiresExplicitUserAction: true,
    reason: !known ? "Free space is unknown; obtain a platform-appropriate storage preflight before rendering." :
      enough ? "Estimated output, temporary workspace, model footprint, and safety reserve fit." :
      "Available storage is below the estimated working set and safety reserve; do not start or continue writes."
  });
}

export function evaluateStorageCheckpoint(policy, {
  availableBytes = null,
  remainingOutputBytes = null,
  remainingTemporaryBytes = null
} = {}) {
  if (!record(policy) || policy.policyVersion !== STORAGE_MANAGEMENT_POLICY_VERSION ||
      ![availableBytes, remainingOutputBytes, remainingTemporaryBytes].every(v => v === null || nonNegative(v) !== null)) {
    return Object.freeze({ valid: false, action: "invalid", reasons: ["A valid storage policy and checkpoint measurements are required."] });
  }
  if (availableBytes === null || remainingOutputBytes === null) {
    return Object.freeze({ valid: true, action: "recheck_before_write", reasons: ["Live free space or remaining output estimate is unavailable."] });
  }
  const workspace = remainingOutputBytes + (remainingTemporaryBytes ?? policy.estimatedTemporaryBytes) + policy.safetyReserveBytes;
  if (availableBytes < workspace) {
    return Object.freeze({ valid: true, action: "pause_at_safe_boundary", reasons: ["Storage headroom no longer covers remaining output, temporary workspace, and reserve."] });
  }
  return Object.freeze({ valid: true, action: "continue", reasons: [] });
}

export function classifyStorageCleanupCandidate(candidate = {}) {
  if (!record(candidate) || typeof candidate.kind !== "string" ||
      typeof candidate.verifiedUnused !== "boolean" || typeof candidate.userOwned !== "boolean") {
    throw new TypeError("Storage cleanup candidate is invalid.");
  }
  const removableKinds = ["orphaned_temp", "rebuildable_thumbnail", "rebuildable_analysis_cache"];
  const eligible = removableKinds.includes(candidate.kind) &&
    candidate.verifiedUnused && !candidate.userOwned;
  return Object.freeze({
    eligible,
    requiresExplicitUserAction: true,
    reason: eligible ? "Verified unused generated cache; offer it for user-approved cleanup." :
      "Protected or unverified data; do not automatically delete it."
  });
}

export function validateStorageManagementPolicy(policy) {
  const reasons = [];
  if (!record(policy) || policy.policyVersion !== STORAGE_MANAGEMENT_POLICY_VERSION) reasons.push("Unsupported storage management policy.");
  if (!["preflight_required", "ready", "insufficient"].includes(policy?.status)) reasons.push("Storage admission status is invalid.");
  if (typeof policy?.allowNewRender !== "boolean" ||
      policy?.allowNewRender !== (policy?.status === "ready")) reasons.push("Storage admission does not match the measured budget.");
  if (policy?.preserveSourceMedia !== true || policy?.preserveCompletedExports !== true ||
      policy?.preserveJobHistoryAndCheckpoints !== true || policy?.preserveDownloadedModelsInUse !== true ||
      policy?.cleanupRequiresExplicitUserAction !== true) reasons.push("Storage protection guarantees are missing.");
  if (policy?.requireIncrementalWrites !== true || policy?.deleteTemporaryArtifactsOnlyAfterVerifiedCommit !== true ||
      policy?.maxTemporaryArtifacts !== 2) reasons.push("Storage write and temporary-artifact limits are invalid.");
  if (![policy?.estimatedRequiredBytes, policy?.safetyReserveBytes].every(nonNegative)) reasons.push("Storage budget values are invalid.");
  return Object.freeze({ valid: reasons.length === 0, reasons: Object.freeze(reasons) });
}
