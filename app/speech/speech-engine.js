(function (root) {
  "use strict";
  const ENGINE_ID = "whisper.cpp";
  const MODELS = Object.freeze({
    "whisper-tiny": Object.freeze({
      id: "whisper-tiny", engine: ENGINE_ID, upstreamModel: "tiny",
      fileName: "ggml-tiny.bin", format: "ggml", languageMode: "multilingual",
      sizeBytes: 77691713, estimatedRuntimeMemoryBytes: 286261248,
      sha256: "be07e048e1e599ad46341c8d2a135645097a538221678b7acdd1b1919c6e1b21",
      revision: "5359861c739e955e79d9a303bcbc70fb988958b1",
      sourceUrl: "https://huggingface.co/ggerganov/whisper.cpp/resolve/5359861c739e955e79d9a303bcbc70fb988958b1/ggml-tiny.bin",
      modelLicense: "MIT",
      recommendedFor: "Initial offline transcription baseline; requires a device with sufficient memory."
    })
  });
  const backends = new Map();
  function getModel(modelId = "whisper-tiny") {
    const model = MODELS[modelId];
    if (!model) throw new Error("Unsupported ViralCut speech model: " + modelId);
    return model;
  }
  function listModels() { return Object.values(MODELS); }
  function registerBackend(engineId, factory) {
    if (engineId !== ENGINE_ID) throw new Error("Only the selected " + ENGINE_ID + " backend can be registered in this release.");
    if (typeof factory !== "function") throw new TypeError("Speech backend factory must be a function.");
    if (backends.has(engineId)) throw new Error("A speech backend is already registered for " + engineId + ".");
    backends.set(engineId, factory);
    return true;
  }
  function getStatus() {
    return Object.freeze({ selectedEngine: ENGINE_ID, defaultModelId: "whisper-tiny",
      backendRegistered: backends.has(ENGINE_ID), inferenceReady: backends.has(ENGINE_ID),
      modelCount: Object.keys(MODELS).length });
  }
  async function createSession(options = {}) {
    const model = getModel(options.modelId || "whisper-tiny");
    const factory = backends.get(ENGINE_ID);
    if (!factory) {
      const error = new Error("The whisper.cpp runtime is selected but its WebAssembly/native backend has not been packaged yet. Model download and runtime loading are separate setup steps.");
      error.code = "SPEECH_BACKEND_NOT_READY";
      throw error;
    }
    if (!(options.modelData instanceof Blob) && !(options.modelData instanceof ArrayBuffer)) {
      const error = new Error("The local Whisper model file is not available. Download it before creating a transcription session.");
      error.code = "SPEECH_MODEL_NOT_LOADED";
      throw error;
    }
    return factory({ model, modelData: options.modelData, onProgress: options.onProgress });
  }
  root.ViralCutSpeechEngine = Object.freeze({ engineId: ENGINE_ID, getModel, listModels, registerBackend, getStatus, createSession });
})(globalThis);
