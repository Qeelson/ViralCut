// ViralCut quantized local model loader, Phase 5 Step 36.
// Runtime-agnostic loader: model bytes are read from a local artifact store and
// passed to an explicitly compatible on-device inference adapter.
export const QUANTIZED_MODEL_LOADER_VERSION = 2;\nimport { planModelMemory } from "./model-memory-policy.js";
const isRecord = value => value !== null && typeof value === "object" && !Array.isArray(value);
const isText = value => typeof value === "string" && value.trim().length > 0;
const positiveInt = value => Number.isSafeInteger(value) && value > 0;
const SHA256_PATTERN = /^[a-f0-9]{64}$/i;

function validateDescriptor(model) {
  const reasons = [];
  if (!isRecord(model)) return ["Model descriptor is required."];
  if (!isText(model.id) || !isText(model.version)) reasons.push("Model ID and version are required.");
  if (!isText(model.artifactReference)) reasons.push("A durable local model artifact reference is required.");
  if (!isText(model.format)) reasons.push("Model format must be declared.");
  if (!isText(model.quantization)) reasons.push("Quantization format must be declared.");
  if (!positiveInt(model.sizeBytes)) reasons.push("Model file size must be a positive safe integer.");
  if (!positiveInt(model.estimatedPeakMemoryBytes)) reasons.push("Estimated peak memory must be a positive safe integer.");
  if (!isText(model.sha256) || !SHA256_PATTERN.test(model.sha256)) reasons.push("A SHA-256 checksum is required.");
  if (!Array.isArray(model.tasks) || model.tasks.length === 0 || model.tasks.some(task => !isText(task))) reasons.push("At least one supported model task must be declared.");
  return reasons;
}

export function validateQuantizedModelCompatibility(model, runtimeCapabilities, resourceBudget = {}) {
  const reasons = validateDescriptor(model);
  if (!isRecord(runtimeCapabilities)) reasons.push("Runtime capability report is required.");
  else {
    if (runtimeCapabilities.localProcessing !== true) reasons.push("Runtime must confirm on-device inference.");
    if (runtimeCapabilities.networkRequired === true) reasons.push("A model runtime requiring network access is not allowed.");
    if (!Array.isArray(runtimeCapabilities.formats) || !runtimeCapabilities.formats.includes(model?.format)) reasons.push("Runtime does not support this model format.");
    if (!Array.isArray(runtimeCapabilities.quantizations) || !runtimeCapabilities.quantizations.includes(model?.quantization)) reasons.push("Runtime does not support this quantization.");
    if (!Array.isArray(runtimeCapabilities.tasks) || !model?.tasks?.some(task => runtimeCapabilities.tasks.includes(task))) reasons.push("Runtime does not support any task declared by this model.");
  }
  if (!positiveInt(resourceBudget.availableMemoryBytes)) reasons.push("A current available-memory budget is required before loading.");
  else if (positiveInt(model?.estimatedPeakMemoryBytes) && model.estimatedPeakMemoryBytes > resourceBudget.availableMemoryBytes) {
    reasons.push("Estimated model peak memory exceeds the available loading budget.");
  }
  if (resourceBudget.allowModelLoading === false) reasons.push("Current device policy has disabled model loading.");
  return Object.freeze({ compatible: reasons.length === 0, reasons: [...new Set(reasons)], memoryPlan });
}

export async function loadQuantizedModel({
  model, artifactStore, runtimeAdapter, resourceBudget,
  integrityVerifier, signal
} = {}) {
  if (!isRecord(artifactStore) || typeof artifactStore.read !== "function") {
    throw new TypeError("A local artifactStore with read(reference) is required.");
  }
  if (!isRecord(runtimeAdapter) || typeof runtimeAdapter.loadModel !== "function" || typeof runtimeAdapter.getCapabilities !== "function") {
    throw new TypeError("A compatible local runtimeAdapter is required.");
  }
  if (typeof integrityVerifier !== "function") {
    throw new TypeError("An integrityVerifier is required to verify the local model checksum.");
  }
  if (signal?.aborted) throw new DOMException("Model loading was cancelled.", "AbortError");

  const capabilities = await runtimeAdapter.getCapabilities();
  const compatibility = validateQuantizedModelCompatibility(model, capabilities, resourceBudget);
  if (!compatibility.compatible) {
    const error = new Error("Quantized model is not compatible with this device/runtime.");
    error.code = "MODEL_INCOMPATIBLE";
    error.reasons = compatibility.reasons;
    throw error;
  }

  const artifact = await artifactStore.read(model.artifactReference);
  if (signal?.aborted) throw new DOMException("Model loading was cancelled.", "AbortError");
  const bytes = artifact instanceof Uint8Array ? artifact : artifact?.bytes;
  if (!(bytes instanceof Uint8Array) || bytes.byteLength !== model.sizeBytes) {
    throw Object.assign(new Error("Local model artifact is missing, unreadable, or has an unexpected size."), { code: "MODEL_ARTIFACT_INVALID" });
  }

  const verified = await integrityVerifier(bytes, model.sha256);
  if (verified !== true) {
    throw Object.assign(new Error("Local model checksum verification failed."), { code: "MODEL_CHECKSUM_MISMATCH" });
  }
  if (signal?.aborted) throw new DOMException("Model loading was cancelled.", "AbortError");

  let runtimeHandle;
  try {
    runtimeHandle = await runtimeAdapter.loadModel({
      model: Object.freeze({ id: model.id, version: model.version, format: model.format, quantization: model.quantization, tasks: [...model.tasks] }),
      bytes,
      signal
    });
    if (!runtimeHandle) throw new Error("Runtime returned no model handle.");
    return Object.freeze({
      loaderVersion: QUANTIZED_MODEL_LOADER_VERSION,
      modelId: model.id,
      modelVersion: model.version,
      quantization: model.quantization,
      estimatedPeakMemoryBytes: model.estimatedPeakMemoryBytes,\n      memoryPlan: compatibility.memoryPlan,
      loaded: true,
      localOnly: true,
      runtimeHandle,
      unload: async () => {
        if (typeof runtimeAdapter.unloadModel === "function") await runtimeAdapter.unloadModel(runtimeHandle);
      }
    });
  } catch (error) {
    if (runtimeHandle && typeof runtimeAdapter.unloadModel === "function") {
      try { await runtimeAdapter.unloadModel(runtimeHandle); } catch { /* preserve original load error */ }
    }
    throw error;
  }
}
