// ViralCut local transcription model catalogue, Phase 5 Step 36.
// Catalogue entries are advisory profiles, not install manifests. No model is downloaded here.
export const TRANSCRIPTION_MODEL_CATALOGUE_VERSION = 1;

const catalogue = [
  {
    id: "whisper-base-multilingual",
    displayName: "Whisper Base · multilingual",
    backend: "whisper_cpp",
    format: "ggml",
    quantization: "fp32",
    languages: Object.freeze(["*"]),
    tasks: Object.freeze(["transcribe", "translate_to_english"]),
    sampleRateHz: 16000,
    approximateDownloadSize: "148 MB",
    approximateSizeBytes: 148000000,
    weightsLicense: "MIT",
    runtimeLicense: "MIT",
    repository: "https://huggingface.co/ggerganov/whisper.cpp",
    modelCard: "https://huggingface.co/ggerganov/whisper.cpp",
    revision: "0b364b566045a405be7225ee1e415a073e04da77",
    fileName: "ggml-base.bin",
    downloadUrl: "https://huggingface.co/ggerganov/whisper.cpp/resolve/0b364b566045a405be7225ee1e415a073e04da77/ggml-base.bin",
    sha256: "60ed5bc3dd14eea856493d334349b405782ddcaf0028d4b5df4088345fba2efe",
    catalogueStatus: "candidate",
    installEnabled: false,
    runtimeTested: false,
    notes: "Multilingual Whisper candidate. Recognition quality and speed vary by language, audio, and device; no ViralCut benchmark has been run."
  }
];

export const TRANSCRIPTION_MODEL_CATALOGUE = Object.freeze(catalogue.map(item => Object.freeze(item)));

export function getTranscriptionModelCatalogue() {
  return TRANSCRIPTION_MODEL_CATALOGUE;
}

export function resolveTranscriptionModelPreference(preference = "auto", {
  language = "auto",
  task = "transcribe"
} = {}) {
  if (!["auto", ...TRANSCRIPTION_MODEL_CATALOGUE.map(model => model.id)].includes(preference)) {
    throw new RangeError("Unknown transcription model preference.");
  }
  if (!["transcribe", "translate_to_english"].includes(task)) {
    throw new RangeError("Unsupported transcription task.");
  }
  if (language !== "auto" && (typeof language !== "string" || !language.trim())) {
    throw new TypeError("Language must be auto or a non-empty language tag.");
  }

  const model = preference === "auto"
    ? TRANSCRIPTION_MODEL_CATALOGUE.find(item => item.tasks.includes(task) && (language === "auto" || item.languages.includes("*") || item.languages.includes(language))) || null
    : TRANSCRIPTION_MODEL_CATALOGUE.find(item => item.id === preference) || null;

  if (model && !model.tasks.includes(task)) {
    throw new RangeError("The selected catalogue model does not support this task.");
  }
  if (model && language !== "auto" && !model.languages.includes("*") && !model.languages.includes(language)) {
    throw new RangeError("The selected catalogue model does not declare support for this language.");
  }

  return Object.freeze({
    preference,
    modelId: model?.id ?? null,
    backend: model?.backend ?? null,
    selectedFromCatalogue: Boolean(model),
    selectionIsAdvisory: true,
    requiresNativeRuntimeCheck: true,
    installEnabled: Boolean(model?.installEnabled),
    runtimeTested: Boolean(model?.runtimeTested),
    model
  });
}
