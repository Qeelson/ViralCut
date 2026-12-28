/* Dedicated worker for loading the locally built whisper.cpp WebAssembly runtime. */
"use strict";
let whisperInstance = 0;
let runtimeReady = false;
let runtimeError = null;
let readyResolve;
let readyReject;
const runtimeReadyPromise = new Promise((resolve, reject) => {
  readyResolve = resolve;
  readyReject = reject;
});
const Module = {
  print: message => self.postMessage({ type: "log", message: String(message) }),
  printErr: message => self.postMessage({ type: "log", message: String(message), level: "warning" }),
  onRuntimeInitialized() {
    runtimeReady = true;
    readyResolve();
  },
  onAbort(reason) {
    runtimeError = new Error("Whisper WebAssembly aborted: " + String(reason));
    readyReject(runtimeError);
  }
};
self.Module = Module;

async function initialize(message) {
  if (!self.crossOriginIsolated || typeof SharedArrayBuffer === "undefined") {
    throw new Error("Whisper WebAssembly requires cross-origin isolation for its threaded runtime. Reload ViralCut after its local isolation service worker activates, and use a browser that supports SharedArrayBuffer.");
  }
  self.postMessage({ type: "progress", message: "Loading local Whisper WebAssembly runtime…" });
  importScripts(new URL("./runtime/libmain.js", self.location.href).href);
  await runtimeReadyPromise;
  if (!(message.modelBlob instanceof Blob)) throw new Error("The locally cached Whisper model Blob was not provided.");
  if (message.modelBlob.size !== message.expectedSize) throw new Error("The model size does not match the pinned manifest.");
  self.postMessage({ type: "progress", message: "Copying verified model into the runtime filesystem…" });
  const modelBytes = new Uint8Array(await message.modelBlob.arrayBuffer());
  const fileName = "viralcut-whisper-tiny.bin";
  try { Module.FS_unlink("/" + fileName); } catch {}
  Module.FS_createDataFile("/", fileName, modelBytes, true, true);
  self.postMessage({ type: "progress", message: "Initializing Whisper Tiny model…" });
  whisperInstance = Module.init("/" + fileName);
  if (!whisperInstance) throw new Error("whisper.cpp could not initialize the cached model.");
  self.postMessage({ type: "ready", engine: "whisper.cpp", modelId: message.modelId, instance: whisperInstance });
}

self.onmessage = async event => {
  const message = event.data || {};
  try {
    if (message.type === "initialize") await initialize(message);
    else if (message.type === "dispose") {
      if (whisperInstance) Module.free(whisperInstance);
      whisperInstance = 0;
      self.postMessage({ type: "disposed" });
      self.close();
    }
  } catch (error) {
    self.postMessage({ type: "error", message: error.message || "Whisper runtime initialization failed." });
  }
};
