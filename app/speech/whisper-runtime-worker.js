/* Dedicated worker for local whisper.cpp model loading and transcription. */
"use strict";
let whisperInstance = 0;
let runtimeReady = false;
let readyResolve;
let readyReject;
const runtimeReadyPromise = new Promise((resolve, reject) => {
  readyResolve = resolve;
  readyReject = reject;
});
var Module = {
  locateFile: path => new URL("./runtime/" + path, self.location.href).href,
  mainScriptUrlOrBlob: new URL("./runtime/libmain.js", self.location.href).href,
  print: message => self.postMessage({ type: "log", message: String(message) }),
  printErr: message => self.postMessage({ type: "log", message: String(message), level: "warning" }),
  onRuntimeInitialized() {
    runtimeReady = true;
    readyResolve();
  },
  onAbort(reason) {
    readyReject(new Error("Whisper WebAssembly aborted: " + String(reason)));
  }
};
self.Module = Module;

async function initialize(message) {
  if (!self.crossOriginIsolated || typeof SharedArrayBuffer === "undefined") {
    throw new Error("Whisper WebAssembly requires cross-origin isolation and SharedArrayBuffer. Reload ViralCut after its isolation service worker activates.");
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
  for (const name of ["full_default", "wait_for_completion", "get_segment_count", "get_segment_text", "get_segment_t0", "get_segment_t1", "get_detected_language"]) {
    if (typeof Module[name] !== "function") throw new Error("The packaged Whisper runtime is missing the " + name + " transcription binding. Rebuild the runtime.");
  }
  self.postMessage({ type: "ready", engine: "whisper.cpp", modelId: message.modelId });
}

function resampleToWhisperInput(source, sampleRate, channels) {
  if (!(source instanceof Float32Array) || !source.length) throw new Error("The PCM audio is empty or has an unsupported sample format.");
  if (!Number.isInteger(sampleRate) || sampleRate < 8000 || sampleRate > 384000) throw new Error("The PCM sample rate is unsupported.");
  if (!Number.isInteger(channels) || channels < 1 || channels > 8 || source.length % channels !== 0) throw new Error("The PCM channel layout is invalid.");
  const inputFrames = source.length / channels;
  const durationSeconds = inputFrames / sampleRate;
  if (!Number.isFinite(durationSeconds) || durationSeconds <= 0 || durationSeconds > 120) {
    throw new Error("A single Whisper chunk cannot exceed 120 seconds. The caller must split longer recordings into smaller local chunks.");
  }
  const outputFrames = Math.max(1, Math.floor(inputFrames * 16000 / sampleRate));
  const mono = new Float32Array(inputFrames);
  for (let frame = 0; frame < inputFrames; frame++) {
    let sum = 0;
    for (let channel = 0; channel < channels; channel++) sum += source[frame * channels + channel];
    mono[frame] = sum / channels;
  }
  if (sampleRate === 16000) return mono;
  const output = new Float32Array(outputFrames);
  const ratio = sampleRate / 16000;
  for (let i = 0; i < outputFrames; i++) {
    const position = i * ratio;
    const left = Math.min(inputFrames - 1, Math.floor(position));
    const right = Math.min(inputFrames - 1, left + 1);
    const fraction = position - left;
    output[i] = mono[left] + (mono[right] - mono[left]) * fraction;
  }
  return output;
}

async function transcribe(message) {
  if (!whisperInstance) throw new Error("Load the Whisper model before starting transcription.");
  if (!(message.pcmBlob instanceof Blob)) throw new Error("A local Float32 PCM Blob is required.");
  const channels = Number(message.channels);
  const sampleRate = Number(message.sampleRate);
  const frames = Number(message.frames);
  const expectedBytes = frames * channels * 4;
  if (!Number.isSafeInteger(frames) || frames <= 0 || !Number.isInteger(channels) || channels < 1 || channels > 8 ||
      !Number.isInteger(sampleRate) || sampleRate < 8000 || sampleRate > 384000 ||
      !Number.isSafeInteger(expectedBytes) || expectedBytes !== message.pcmBlob.size) {
    throw new Error("The stored PCM size or audio metadata is invalid.");
  }
  const sourceStartMs = Number(message.sourceStartMs);
  if (!Number.isSafeInteger(sourceStartMs) || sourceStartMs < 0) throw new Error("The source-video audio offset is invalid.");

  const chunkDurationSeconds = 110;
  const overlapSeconds = 4;
  const chunkFrames = Math.max(1, Math.floor(sampleRate * chunkDurationSeconds));
  const overlapFrames = Math.floor(sampleRate * overlapSeconds);
  const stepFrames = chunkFrames - overlapFrames;
  const chunkCount = Math.max(1, Math.ceil(Math.max(0, frames - overlapFrames) / stepFrames));
  const durationSeconds = frames / sampleRate;
  const durationMs = Math.round(durationSeconds * 1000);
  const requestedLanguage = message.language === "auto" ? "auto" : (/^[a-z]{2,3}$/.test(message.language || "") ? message.language : "en");
  const languageMode = requestedLanguage === "auto" ? "auto" : "manual";
  let effectiveLanguage = requestedLanguage;
  let detectedLanguage = null;
  const threadCount = Math.max(1, Math.min(4, Number(message.threadCount) || 2));
  const segments = [];

  for (let chunkIndex = 0; chunkIndex < chunkCount; chunkIndex++) {
    const chunkStartFrame = chunkIndex * stepFrames;
    const chunkEndFrame = Math.min(frames, chunkStartFrame + chunkFrames);
    const chunkFrameCount = chunkEndFrame - chunkStartFrame;
    const byteStart = chunkStartFrame * channels * 4;
    const byteEnd = chunkEndFrame * channels * 4;
    const chunkBlob = message.pcmBlob.slice(byteStart, byteEnd);
    const chunkBytes = await chunkBlob.arrayBuffer();
    if (chunkBytes.byteLength !== chunkFrameCount * channels * 4) {
      throw new Error("A local audio chunk could not be read completely. No partial transcript was saved.");
    }
    const chunkInput = new Float32Array(chunkBytes);
    const pcm = resampleToWhisperInput(chunkInput, sampleRate, channels);
    const chunkStartMs = Math.round(chunkStartFrame * 1000 / sampleRate);
    const chunkDurationMs = Math.round(chunkFrameCount * 1000 / sampleRate);
    self.postMessage({
      type: "progress",
      requestId: message.requestId,
      message: "Transcribing audio part " + (chunkIndex + 1) + " of " + chunkCount + " locally…",
      chunkIndex: chunkIndex + 1,
      chunkCount,
      progress: Math.round(chunkIndex / chunkCount * 100)
    });

    const inferenceResult = Module.full_default(whisperInstance, pcm, effectiveLanguage, threadCount, false);
    if (inferenceResult !== 0) {
      throw new Error("Whisper rejected audio part " + (chunkIndex + 1) + " (code " + inferenceResult + ").");
    }
    Module.wait_for_completion(whisperInstance);
    const chunkLanguage = String(Module.get_detected_language(whisperInstance) || "").trim().toLowerCase();
    if (!/^[a-z]{2,3}$/.test(chunkLanguage)) {
      throw new Error("Whisper could not identify a valid language code for audio part " + (chunkIndex + 1) + ".");
    }
    if (detectedLanguage === null) {
      detectedLanguage = chunkLanguage;
      if (languageMode === "auto") effectiveLanguage = detectedLanguage;
    }
    const count = Module.get_segment_count(whisperInstance);
    if (!Number.isInteger(count) || count < 0) throw new Error("Whisper returned an invalid transcript segment count.");

    for (let i = 0; i < count; i++) {
      const text = String(Module.get_segment_text(whisperInstance, i) || "").trim();
      if (!text) continue;
      const startTicks = Number(Module.get_segment_t0(whisperInstance, i));
      const endTicks = Number(Module.get_segment_t1(whisperInstance, i));
      if (!Number.isSafeInteger(startTicks) || !Number.isSafeInteger(endTicks) || startTicks < 0 || endTicks < startTicks) {
        throw new Error("Whisper returned an invalid timestamp in audio part " + (chunkIndex + 1) + ".");
      }
      const localStartMs = startTicks * 10;
      const localEndMs = endTicks * 10;
      if (!Number.isSafeInteger(localStartMs) || !Number.isSafeInteger(localEndMs) ||
          localEndMs > chunkDurationMs + 500) {
        throw new Error("Whisper returned a timestamp outside audio part " + (chunkIndex + 1) + ".");
      }
      const midpointMs = (localStartMs + localEndMs) / 2;
      const halfOverlapMs = overlapSeconds * 500;
      if (chunkIndex > 0 && midpointMs < halfOverlapMs) continue;
      if (chunkEndFrame < frames && midpointMs >= chunkDurationMs - halfOverlapMs) continue;

      const startMs = chunkStartMs + localStartMs;
      const endMs = chunkStartMs + localEndMs;
      segments.push({
        index: segments.length,
        text,
        startMs,
        endMs,
        sourceStartMs: sourceStartMs + startMs,
        sourceEndMs: sourceStartMs + endMs,
        startSeconds: startMs / 1000,
        endSeconds: endMs / 1000
      });
    }
  }

  segments.sort((left, right) => left.startMs - right.startMs);
  for (let i = 0; i < segments.length; i++) segments[i].index = i;
  const transcript = segments.map(segment => segment.text).join(" ").replace(/\s+/g, " ").trim();
  if (!transcript) throw new Error("Whisper completed but did not detect speech in this audio.");
  self.postMessage({
    type: "transcript",
    requestId: message.requestId,
    result: {
      schemaVersion: 1,
      timebase: "milliseconds",
      timestampResolutionMs: 10,
      timelineOrigin: "source-video",
      sourceStartMs,
      engine: "whisper.cpp",
      modelId: "whisper-tiny",
      language: detectedLanguage || effectiveLanguage,
      languageMode,
      requestedLanguage,
      sampleRate: 16000,
      channels: 1,
      durationSeconds,
      durationMs,
      chunkCount,
      chunkDurationSeconds,
      overlapSeconds,
      segmentCount: segments.length,
      segments,
      text: transcript,
      completedAt: new Date().toISOString()
    }
  });
}
self.onmessage = async event => {
  const message = event.data || {};
  try {
    if (message.type === "initialize") await initialize(message);
    else if (message.type === "transcribe") await transcribe(message);
    else if (message.type === "dispose") {
      if (whisperInstance) Module.free(whisperInstance);
      whisperInstance = 0;
      self.postMessage({ type: "disposed" });
      self.close();
    }
  } catch (error) {
    self.postMessage({ type: "error", requestId: message.requestId, message: error.message || "Whisper operation failed." });
  }
};
