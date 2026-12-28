(function (scope) {
  "use strict";
  const WORKER_ID = "viralcut-browser-worker-v1";
  function send(message) { scope.postMessage(Object.assign({ workerId: WORKER_ID }, message)); }
  scope.onmessage = async function (event) {
    const message = event.data || {};
    if (message.type !== "source-preflight") return;
    const { requestId, job, blob } = message;
    try {
      if (!requestId || !job || job.schemaVersion !== 1 || !job.id || !job.source) throw new Error("The processing job is invalid or unsupported.");
      if (!(blob instanceof Blob)) throw new Error("The local source video could not be transferred to the worker.");
      send({ type: "progress", requestId, percent: 10, stage: "Checking job and source" });
      if (blob.size !== job.source.sizeBytes) throw new Error("The saved video size does not match the project source record.");
      if (blob.type && job.source.mimeType && blob.type !== job.source.mimeType) throw new Error("The saved video type does not match the project source record.");
      send({ type: "progress", requestId, percent: 65, stage: "Verifying local media access" });
      const sample = await blob.slice(0, Math.min(blob.size, 32)).arrayBuffer();
      if (blob.size > 0 && sample.byteLength === 0) throw new Error("The worker could not read the source video.");
      send({ type: "completed", requestId, result: {
        ready: true, sourceBytes: blob.size, mimeType: blob.type || job.source.mimeType,
        sampleBytesRead: sample.byteLength, operation: "source-preflight",
        note: "The worker received and read the local source. AI analysis and clip rendering are not connected."
      }});
    } catch (error) {
      send({ type: "error", requestId, message: error && error.message ? error.message : "Local worker preflight failed." });
    }
  };
})(self);
