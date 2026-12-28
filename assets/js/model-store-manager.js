// ViralCut local model-store manager, Phase 5 Step 38.
// Shared inventory and lifecycle contract. Platform adapters own all filesystem operations.
export const MODEL_STORE_VERSION = 1;
export const MODEL_STORE_STATES = Object.freeze(["available", "in_use", "removal_pending", "missing", "corrupt", "unsupported"]);
const isRecord = value => value !== null && typeof value === "object" && !Array.isArray(value);
const isText = value => typeof value === "string" && value.trim().length > 0;
const safeBytes = value => Number.isSafeInteger(value) && value >= 0;
const sha256 = value => typeof value === "string" && /^[a-f0-9]{64}$/i.test(value);

export function validateStoredModelRecord(record) {
  const reasons = [];
  if (!isRecord(record)) return Object.freeze({ valid: false, reasons: ["Stored model record is invalid."] });
  if (!isText(record.modelId) || !/^[a-z0-9][a-z0-9._-]{1,95}$/i.test(record.modelId)) reasons.push("Model ID is missing or invalid.");
  if (!isText(record.version)) reasons.push("Installed model version is missing.");
  if (!isText(record.backend)) reasons.push("Model backend is missing.");
  if (!isText(record.format)) reasons.push("Model format is missing.");
  if (!safeBytes(record.fileSizeBytes) || record.fileSizeBytes === 0) reasons.push("Installed file size is invalid.");
  if (!sha256(record.sha256)) reasons.push("Installed checksum is invalid.");
  if (!isText(record.storageReference)) reasons.push("Managed local storage reference is missing.");
  if (!["available", "in_use", "removal_pending", "missing", "corrupt", "unsupported"].includes(record.state)) reasons.push("Stored model state is invalid.");
  if (["available", "in_use", "removal_pending", "unsupported"].includes(record.state) && record.availableLocally !== true) reasons.push("This model state requires a locally available file.");
  if (record.state === "missing" && record.availableLocally !== false) reasons.push("A missing model must not be marked locally available.");
  if (["available", "in_use", "removal_pending", "unsupported"].includes(record.state) && record.checksumVerified !== true) reasons.push("This model state requires a verified checksum.");
  if (record.state === "corrupt" && record.checksumVerified !== false) reasons.push("A corrupt model must not be marked checksum-verified.");
  if (!isText(record.weightsLicense) || !isText(record.runtimeLicense)) reasons.push("Model and runtime licences must both be recorded.");
  if (record.installedAt != null && !Number.isFinite(Date.parse(record.installedAt))) reasons.push("Installation timestamp is invalid.");
  if (record.lastUsedAt != null && !Number.isFinite(Date.parse(record.lastUsedAt))) reasons.push("Last-used timestamp is invalid.");
  return Object.freeze({ valid: reasons.length === 0, reasons: [...new Set(reasons)] });
}

export function validateModelStoreInventory(inventory) {
  const reasons = [];
  if (!isRecord(inventory) || inventory.version !== MODEL_STORE_VERSION || !Array.isArray(inventory.models)) {
    return Object.freeze({ valid: false, reasons: ["Model-store inventory has an unsupported version or missing model list."], models: [] });
  }
  if (!safeBytes(inventory.usedBytes) || !safeBytes(inventory.capacityBytes) || inventory.usedBytes > inventory.capacityBytes) {
    reasons.push("Model-store usage or capacity values are invalid.");
  }
  const ids = new Set();
  const versions = new Set();
  const models = [];
  for (const record of inventory.models) {
    const check = validateStoredModelRecord(record);
    if (!check.valid) reasons.push(...check.reasons.map(reason => (record?.modelId || "Unknown model") + ": " + reason));
    const key = record?.modelId + "@" + record?.version;
    if (ids.has(key)) reasons.push("Duplicate model version entry: " + key);
    ids.add(key);
    if (record?.state === "available" || record?.state === "in_use") {
      const active = record.modelId + "@active";
      if (versions.has(active)) reasons.push("More than one active version is recorded for " + record.modelId + ".");
      versions.add(active);
    }
    models.push(record);
  }
  return Object.freeze({ valid: reasons.length === 0, reasons: [...new Set(reasons)], models: Object.freeze(models) });
}

export function summarizeModelStore(inventory) {
  const checked = validateModelStoreInventory(inventory);
  if (!checked.valid) return Object.freeze({ valid: false, reasons: checked.reasons });
  const models = checked.models;
  const installedBytes = models.filter(item => item.availableLocally === true).reduce((sum, item) => sum + item.fileSizeBytes, 0);
  return Object.freeze({
    valid: true,
    modelCount: models.filter(item => item.availableLocally === true).length,
    activeCount: models.filter(item => item.state === "available" || item.state === "in_use").length,
    inUseCount: models.filter(item => item.state === "in_use").length,
    removalPendingCount: models.filter(item => item.state === "removal_pending").length,
    corruptCount: models.filter(item => item.state === "corrupt").length,
    installedBytes,
    reportedUsedBytes: inventory.usedBytes,
    capacityBytes: inventory.capacityBytes,
    remainingReportedBytes: Math.max(0, inventory.capacityBytes - inventory.usedBytes)
  });
}

export function createModelUseLease({ modelId, version, jobId, leaseId, acquiredAt = new Date().toISOString() } = {}) {
  if (![modelId, version, jobId, leaseId].every(isText) || !Number.isFinite(Date.parse(acquiredAt))) {
    throw new TypeError("Model ID, version, job ID, lease ID, and a valid acquisition time are required.");
  }
  return Object.freeze({ modelId, version, jobId, leaseId, acquiredAt });
}

export function validateModelUseLeases(leases, modelId, version) {
  if (!Array.isArray(leases)) return Object.freeze({ valid: false, count: 0, reasons: ["Active lease inventory is invalid."] });
  const matching = leases.filter(lease => lease?.modelId === modelId && lease?.version === version);
  const seen = new Set();
  const reasons = [];
  for (const lease of matching) {
    if (![lease.jobId, lease.leaseId].every(isText)) reasons.push("An active model lease is missing its job or lease ID.");
    if (seen.has(lease.leaseId)) reasons.push("Duplicate active model lease ID.");
    seen.add(lease.leaseId);
  }
  return Object.freeze({ valid: reasons.length === 0, count: matching.length, reasons });
}

export function planModelRemoval({ inventory, modelId, version, activeLeases = [] } = {}) {
  const checked = validateModelStoreInventory(inventory);
  if (!checked.valid) throw new Error("Cannot remove a model from an invalid inventory: " + checked.reasons.join(" "));
  if (!isText(modelId) || !isText(version)) throw new TypeError("Model ID and exact version are required for removal.");
  const record = checked.models.find(item => item.modelId === modelId && item.version === version);
  if (!record || record.availableLocally !== true) throw new Error("The requested model version is not installed.");
  if (record.state === "corrupt" || record.state === "missing") throw new Error("This model is marked " + record.state + "; use the repair or cleanup workflow instead.");
  const leases = validateModelUseLeases(activeLeases, modelId, version);
  if (!leases.valid) throw new Error(leases.reasons.join(" "));
  if (leases.count > 0 || record.state === "in_use") {
    return Object.freeze({ allowed: false, deferred: true, reason: "Model is currently in use by one or more processing jobs.", activeJobs: leases.count });
  }
  return Object.freeze({
    allowed: true,
    deferred: false,
    modelId,
    version,
    storageReference: record.storageReference,
    expectedSizeBytes: record.fileSizeBytes,
    expectedSha256: record.sha256,
    requiresUserConfirmation: true,
    deleteOnlyExactVersion: true
  });
}

export function validateModelRemovalResult(result, plan) {
  const reasons = [];
  if (!isRecord(plan) || plan.allowed !== true) reasons.push("A permitted removal plan is required.");
  if (!isRecord(result)) reasons.push("Model-store removal result is missing.");
  else {
    if (result.modelId !== plan?.modelId || result.version !== plan?.version) reasons.push("Removed model identity does not match the requested version.");
    if (result.removed !== true) reasons.push("The model store did not confirm removal.");
    if (result.storageReference !== plan?.storageReference) reasons.push("Removed storage reference does not match the plan.");
  }
  return Object.freeze({ valid: reasons.length === 0, reasons });
}

export function planModelUpgrade({ inventory, modelId, newRecord, activeLeases = [] } = {}) {
  const checked = validateModelStoreInventory(inventory);
  if (!checked.valid) throw new Error("Cannot upgrade from an invalid model inventory.");
  if (!isText(modelId) || newRecord?.modelId !== modelId) throw new TypeError("Upgrade must target the same model identity.");
  const candidate = validateStoredModelRecord(newRecord);
  if (!candidate.valid) throw new TypeError("New model version is not a verified stored record: " + candidate.reasons.join(" "));
  const current = checked.models.filter(item => item.modelId === modelId && (item.state === "available" || item.state === "in_use"));
  if (current.length > 1) throw new Error("Multiple active versions exist; resolve inventory before upgrading.");
  const inUse = current.some(item => validateModelUseLeases(activeLeases, modelId, item.version).count > 0 || item.state === "in_use");
  return Object.freeze({
    allowed: true,
    modelId,
    newVersion: newRecord.version,
    previousVersion: current[0]?.version ?? null,
    preservePreviousUntilNewVerified: true,
    canActivateWhilePreviousJobFinishes: !inUse,
    keepPreviousForRollback: true,
    removePreviousRequiresSeparateConfirmation: true
  });
}

export async function listManagedModels(adapter) {
  if (!isRecord(adapter) || typeof adapter.listInventory !== "function") throw new TypeError("A native model-store inventory adapter is required.");
  const inventory = await adapter.listInventory();
  const checked = validateModelStoreInventory(inventory);
  if (!checked.valid) throw new Error("Model-store inventory validation failed: " + checked.reasons.join(" "));
  return Object.freeze({ inventory, summary: summarizeModelStore(inventory) });
}

export async function removeManagedModel({ adapter, inventory, modelId, version, activeLeases = [], userConfirmed = false } = {}) {
  const plan = planModelRemoval({ inventory, modelId, version, activeLeases });
  if (!plan.allowed) return Object.freeze({ state: plan.deferred ? "in_use" : "blocked", plan });
  if (userConfirmed !== true) throw new Error("Explicit confirmation is required to remove an installed model.");
  if (!isRecord(adapter) || typeof adapter.removeExactVersion !== "function" || typeof adapter.listInventory !== "function") {
    throw new TypeError("A native model-store removal adapter is required.");
  }
  const result = await adapter.removeExactVersion({ plan });
  const check = validateModelRemovalResult(result, plan);
  if (!check.valid) throw new Error("Model removal could not be verified: " + check.reasons.join(" "));
  const refreshedInventory = await adapter.listInventory();
  const refreshedCheck = validateModelStoreInventory(refreshedInventory);
  if (!refreshedCheck.valid) throw new Error("Updated model-store inventory is invalid: " + refreshedCheck.reasons.join(" "));
  const refreshed = { inventory: refreshedInventory, summary: summarizeModelStore(refreshedInventory) };
  if (refreshed.inventory.models.some(item => item.modelId === modelId && item.version === version && item.availableLocally === true)) {
    throw new Error("The model store still reports the removed version as installed.");
  }
  return Object.freeze({ state: "removed", modelId, version, inventory: refreshed.inventory, summary: refreshed.summary });
}
