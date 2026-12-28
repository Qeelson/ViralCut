// ViralCut AI model memory policy, Phase 12 Step 111.
// Conservative admission and lifecycle guidance for local inference runtimes.
// Values are estimates supplied by the platform/model manifest, not OS guarantees.
export const MODEL_MEMORY_POLICY_VERSION = 1;

const positive = value => Number.isSafeInteger(value) && value > 0;
const nonNegative = value => Number.isSafeInteger(value) && value >= 0;
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

export function planModelMemory({
  availableMemoryBytes,
  estimatedPeakMemoryBytes,
  reserveBytes,
  reserveFraction = 0.2,
  minimumReserveBytes = 128 * 1024 * 1024,
  maximumReserveFraction = 0.5
} = {}) {
  const reasons = [];
  if (!positive(availableMemoryBytes)) reasons.push("A positive current available-memory estimate is required.");
  if (!positive(estimatedPeakMemoryBytes)) reasons.push("A positive model peak-memory estimate is required.");
  if (!Number.isFinite(reserveFraction) || reserveFraction < 0 || reserveFraction > maximumReserveFraction) reasons.push("Memory reserve fraction is outside the permitted range.");
  if (!nonNegative(minimumReserveBytes)) reasons.push("Minimum memory reserve must be a non-negative safe integer.");
  if (reserveBytes !== undefined && !nonNegative(reserveBytes)) reasons.push("Explicit memory reserve must be a non-negative safe integer.");
  if (reasons.length) return Object.freeze({ admitted: false, reasons: Object.freeze(reasons) });

  const calculatedReserve = Math.max(minimumReserveBytes, Math.floor(availableMemoryBytes * reserveFraction));
  const reserve = reserveBytes === undefined ? calculatedReserve : Math.max(calculatedReserve, reserveBytes);
  const usableMemoryBytes = Math.max(0, availableMemoryBytes - reserve);
  const admitted = estimatedPeakMemoryBytes <= usableMemoryBytes;
  return Object.freeze({
    admitted,
    availableMemoryBytes,
    reserveMemoryBytes: reserve,
    usableMemoryBytes,
    estimatedPeakMemoryBytes,
    headroomAfterLoadBytes: admitted ? usableMemoryBytes - estimatedPeakMemoryBytes : 0,
    maximumResidentModels: 1,
    recommendedInferenceConcurrency: 1,
    releaseModelWhenJobIdle: true,
    reasons: Object.freeze(admitted ? [] : ["Model peak-memory estimate exceeds the conservative usable-memory budget."])
  });
}

export function createModelMemoryLifecycle() {
  let activeModelId = null;
  return Object.freeze({
    acquire(modelId) {
      if (typeof modelId !== "string" || !modelId.trim()) throw new TypeError("A model ID is required.");
      if (activeModelId && activeModelId !== modelId) {
        throw Object.assign(new Error("Unload the currently resident model before loading another model."), { code: "MODEL_MEMORY_BUSY", activeModelId });
      }
      activeModelId = modelId;
      return Object.freeze({ modelId, release() { if (activeModelId === modelId) activeModelId = null; } });
    },
    get activeModelId() { return activeModelId; }
  });
}
