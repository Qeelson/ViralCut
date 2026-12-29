(function (root) {
  "use strict";
  function run(job, blob, operation, onProgress, timeoutMs = 60000, audioMetadata = null) {
    if (typeof Worker === "undefined") return Promise.reject(new Error("This browser does not support Web Workers. Your project remains saved and unchanged."));
    if (!job || !root.ViralCutJobs || root.ViralCutJobs.validate(job).length) return Promise.reject(new Error("This project does not match processing job contract v1."));
    if (!(blob instanceof Blob)) return Promise.reject(new Error("The original video is missing from this device's local storage."));
    let cancelWorker = null;
    const task = new Promise((resolve, reject) => {
      let worker;
      try { worker = new Worker(new URL("./processing/worker-runtime.js", root.location.href)); }
      catch (error) { reject(new Error("The local worker could not start: " + (error.message || "unsupported browser capability"))); return; }
      const requestId = root.crypto?.randomUUID?.() || "media-" + Date.now() + "-" + Math.random().toString(36).slice(2);
      let settled = false;
      const finish = (error, result) => {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        worker.terminate();
        if (error) reject(error); else resolve(result);
      };
      cancelWorker = () => finish(new Error("CANCELLED: Audio extraction was cancelled. The original video and any previously saved audio remain unchanged."));
      const timeout = setTimeout(() => finish(new Error("The local worker did not respond. The project has not been changed.")), timeoutMs);
      worker.onmessage = event => {
        const message = event.data || {};
        if (message.requestId !== requestId) return;
        if (message.type === "progress") {
          if (typeof onProgress === "function") onProgress(message);
        } else if (message.type === "completed") {
          finish(null, Object.assign({ workerId: message.workerId }, message.result));
        } else if (message.type === "error") {
          finish(new Error(message.message || "Local media worker failed."));
        }
      };
      worker.onerror = () => finish(new Error("The local worker failed. Check browser support and reload the workspace."));
      try { worker.postMessage({ type: operation, requestId, job, blob, audioMetadata }); }
      catch (error) { finish(new Error("The source video could not be passed to the local worker: " + (error.message || "transfer failed"))); }
    });
    task.cancel = () => { if (typeof cancelWorker === "function") cancelWorker(); };
    return task;
  }
  root.ViralCutWorkerClient = Object.freeze({
    runSourcePreflight: (job, blob, onProgress) => run(job, blob, "source-preflight", onProgress),
    inspectMedia: (job, blob, onProgress) => run(job, blob, "media-inspect", onProgress),
    extractAudioSamples: (job, blob, onProgress) => run(job, blob, "audio-sample-extract", onProgress, 600000),
    extractVideoSamples: (job, blob, onProgress) => run(job, blob, "video-sample-extract", onProgress, 600000),
    validateAudioSamples: (job, blob, metadata, onProgress) => run(job, blob, "audio-sample-validate", onProgress, 600000, metadata),
    decodeAacAudio: (job, blob, metadata, onProgress) => run(job, blob, "audio-aac-decode", onProgress, 600000, metadata),
    packagePcmAsWav: (job, blob, metadata, onProgress) => run(job, blob, "audio-pcm-wav", onProgress, 600000, metadata)
  });
})(globalThis);
