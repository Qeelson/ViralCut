// ViralCut local ASR model registry contract, Phase 5 Step 35.
// Registry entries are metadata only. This module does not download or install model files.
export const MODEL_MANIFEST_VERSION = 1;
export const LOCAL_ASR_BACKENDS = Object.freeze(["whisper_cpp", "sherpa_onnx"]);
export const MODEL_TASKS = Object.freeze(["transcribe", "translate_to_english"]);
const isRecord = value => value !== null && typeof value === "object" && !Array.isArray(value);
const isText = value => typeof value === "string" && value.trim().length > 0;
const positiveInt = value => Number.isSafeInteger(value) && value > 0;
const sha256 = value => typeof value === "string" && /^[a-f0-9]{64}$/i.test(value);

export function validateModelManifest(manifest) {
  if (!isRecord(manifest)) return { valid: false, reasons: ["Model manifest is missing or invalid."] };
  const reasons = [];
  if (manifest.manifestVersion !== MODEL_MANIFEST_VERSION) reasons.push("Unsupported model manifest version.");
  if (!isText(manifest.modelId) || !/^[a-z0-9][a-z0-9._-]{1,95}$/i.test(manifest.modelId)) reasons.push("Model ID is missing or invalid.");
  if (!isText(manifest.version)) reasons.push("Exact model version is required.");
  if (!LOCAL_ASR_BACKENDS.includes(manifest.backend)) reasons.push("Unsupported local ASR backend.");
  if (!isText(manifest.format) || !isText(manifest.quantization)) reasons.push("Model format and quantization must be declared.");
  if (!positiveInt(manifest.sizeBytes)) reasons.push("Exact model size is required for storage planning.");
  if (!sha256(manifest.sha256)) reasons.push("A valid SHA-256 checksum is required.");
  if (!isText(manifest.weightsLicense)) reasons.push("Model-weight license must be declared separately.");
  if (!isText(manifest.runtimeLicense)) reasons.push("Runtime license must be declared separately.");
  if (!Array.isArray(manifest.languages) || !manifest.languages.length || manifest.languages.some(language => !isText(language))) reasons.push("Explicit supported language codes are required.");
  if (!Array.isArray(manifest.tasks) || !manifest.tasks.length || manifest.tasks.some(task => !MODEL_TASKS.includes(task))) reasons.push("Supported model tasks must be declared.");
  if (!positiveInt(manifest.sampleRateHz)) reasons.push("Model input sample rate is required.");
  if (manifest.downloadUrl != null) {
    try { if (new URL(manifest.downloadUrl).protocol !== "https:") reasons.push("Model downloads must use HTTPS."); }
    catch { reasons.push("Model download URL is invalid."); }
  }
  if (manifest.verified !== true) reasons.push("Model entry has not passed registry and licensing review.");
  return Object.freeze({ valid: reasons.length === 0, reasons: [...new Set(reasons)] });
}

export function filterCompatibleModels(manifests, { language = "auto", task = "transcribe", processingMode = "balanced" } = {}) {
  if (!Array.isArray(manifests)) throw new TypeError("A model manifest list is required.");
  if (!MODEL_TASKS.includes(task)) throw new RangeError("Unsupported model task.");
  if (!["auto", "low", "balanced", "high"].includes(processingMode)) throw new RangeError("Unsupported processing mode.");
  const compatible = [], rejected = [];
  for (const manifest of manifests) {
    const validation = validateModelManifest(manifest);
    if (!validation.valid) { rejected.push({ modelId: manifest?.modelId ?? null, reasons: validation.reasons }); continue; }
    if (!manifest.tasks.includes(task)) { rejected.push({ modelId: manifest.modelId, reasons: ["Model does not support the requested task."] }); continue; }
    if (language !== "auto" && !manifest.languages.includes(language)) { rejected.push({ modelId: manifest.modelId, reasons: ["Model does not declare support for the requested language."] }); continue; }
    compatible.push(manifest);
  }
  const preference = processingMode === "low" ? ["int4", "q4", "q5", "int8", "fp16", "fp32"] :
    processingMode === "high" ? ["fp16", "q8", "int8", "q5", "q4", "int4", "fp32"] :
    ["q5", "q4", "int8", "q8", "fp16", "int4", "fp32"];
  compatible.sort((a, b) => {
    const rank = value => { const index = preference.findIndex(item => String(value).toLowerCase().includes(item)); return index < 0 ? preference.length : index; };
    return rank(a.quantization) - rank(b.quantization) || a.sizeBytes - b.sizeBytes;
  });
  return Object.freeze({ compatible: Object.freeze(compatible), rejected: Object.freeze(rejected), selectionIsAdvisory: true, requiresNativeRuntimeCheck: true });
}

export function createModelInstallManifest(manifest) {
  const validation = validateModelManifest(manifest);
  if (!validation.valid) throw new TypeError("Cannot prepare installation for an unverified model: " + validation.reasons.join(" "));
  if (!isText(manifest.downloadUrl)) throw new TypeError("A reviewed HTTPS download URL is required before installation.");
  return Object.freeze({
    manifestVersion: MODEL_MANIFEST_VERSION,
    modelId: manifest.modelId,
    version: manifest.version,
    backend: manifest.backend,
    downloadUrl: manifest.downloadUrl,
    expectedSizeBytes: manifest.sizeBytes,
    expectedSha256: manifest.sha256,
    weightsLicense: manifest.weightsLicense,
    runtimeLicense: manifest.runtimeLicense,
    execution: Object.freeze({ downloadRequiresUserApproval: true, verifyChecksumBeforeInstall: true, inferenceRequiresNetwork: false, installIntoManagedModelStore: true })
  });
}

export function validateInstalledModel(installed, manifest) {
  const reasons = [];
  const validation = validateModelManifest(manifest);
  if (!validation.valid) reasons.push(...validation.reasons);
  if (!isRecord(installed)) reasons.push("Installed model report is missing.");
  else {
    if (installed.modelId !== manifest?.modelId || installed.version !== manifest?.version) reasons.push("Installed model identity does not match the manifest.");
    if (String(installed.sha256 || "").toLowerCase() !== String(manifest?.sha256 || "").toLowerCase()) reasons.push("Installed model checksum does not match the manifest.");
    if (installed.availableLocally !== true || installed.checksumVerified !== true) reasons.push("Model is not confirmed locally installed and checksum-verified.");
    if (installed.fileSizeBytes !== manifest?.sizeBytes) reasons.push("Installed model file size does not match the manifest.");
  }
  return Object.freeze({ valid: reasons.length === 0, reasons: [...new Set(reasons)] });
}
