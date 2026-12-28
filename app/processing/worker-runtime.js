(function (scope) {
  "use strict";
  const WORKER_ID = "viralcut-media-worker-v1";
  const MAX_MOOV_BYTES = 32 * 1024 * 1024;
  function send(message) { scope.postMessage(Object.assign({ workerId: WORKER_ID }, message)); }
  function ascii(bytes, start, length) {
    let value = "";
    for (let i = start; i < Math.min(start + length, bytes.length); i++) value += String.fromCharCode(bytes[i]);
    return value;
  }
  function findMp4Tracks(bytes) {
    const tracks = { audio: false, video: false };
    for (let i = 4; i + 16 <= bytes.length; i++) {
      if (ascii(bytes, i, 4) !== "hdlr") continue;
      const kind = ascii(bytes, i + 12, 4);
      if (kind === "soun") tracks.audio = true;
      if (kind === "vide") tracks.video = true;
    }
    return tracks;
  }
  async function inspectSource(blob, requestId) {
    send({ type: "progress", requestId, percent: 8, stage: "Reading local file signature" });
    const head = new Uint8Array(await blob.slice(0, 64).arrayBuffer());
    const signature = ascii(head, 0, 4);
    let container = "unknown";
    if (ascii(head, 4, 4) === "ftyp") container = "mp4";
    else if (head[0] === 0x1a && head[1] === 0x45 && head[2] === 0xdf && head[3] === 0xa3) container = "webm-or-matroska";
    else if (signature === "RIFF" && ascii(head, 8, 4) === "AVI ") container = "avi";
    else if (head[0] === 0x47) container = "mpeg-transport-stream";
    send({ type: "progress", requestId, percent: 30, stage: "Checking container structure" });
    let tracks = { audio: null, video: null };
    let inspectionNote = "Container recognized only by its file signature; detailed track inspection is unavailable for this format.";
    if (container === "mp4") {
      let offset = 0, moov = null, boxesChecked = 0;
      while (offset + 8 <= blob.size && boxesChecked < 10000) {
        const header = new Uint8Array(await blob.slice(offset, offset + 16).arrayBuffer());
        if (header.length < 8) break;
        const view = new DataView(header.buffer, header.byteOffset, header.byteLength);
        let size = view.getUint32(0, false);
        const type = ascii(header, 4, 4);
        let headerSize = 8;
        if (size === 1 && header.length >= 16) { size = Number(view.getBigUint64(8, false)); headerSize = 16; }
        else if (size === 0) size = blob.size - offset;
        if (!Number.isSafeInteger(size) || size < headerSize || offset + size > blob.size) break;
        if (type === "moov") {
          if (size > MAX_MOOV_BYTES) { inspectionNote = "MP4 movie metadata exceeds the safe inspection limit."; break; }
          moov = new Uint8Array(await blob.slice(offset, offset + size).arrayBuffer());
          break;
        }
        offset += size;
        boxesChecked++;
      }
      if (moov) {
        tracks = findMp4Tracks(moov);
        inspectionNote = "MP4 track handlers inspected locally.";
      } else {
        inspectionNote = "MP4 signature recognized, but readable movie metadata was not found within inspection limits.";
      }
    }
    send({ type: "progress", requestId, percent: 80, stage: "Checking browser media capabilities" });
    const capabilities = {
      webCodecsVideoDecoder: typeof VideoDecoder !== "undefined",
      webCodecsAudioDecoder: typeof AudioDecoder !== "undefined",
      audioContext: typeof OffscreenAudioContext !== "undefined" || typeof AudioContext !== "undefined"
    };
    return {
      sizeBytes: blob.size, mimeType: blob.type || "application/octet-stream", container, signature, tracks, capabilities,
      audioExtraction: { available: false, reason: "A local container demuxer and codec pipeline are not bundled yet. Decoder availability alone cannot extract audio tracks from a video container." },
      inspectionNote
    };
  }
  scope.onmessage = async function (event) {
    const message = event.data || {};
    const { requestId, job, blob } = message;
    try {
      if (!requestId || !job || job.schemaVersion !== 1 || !job.id || !job.source) throw new Error("The processing job is invalid or unsupported.");
      if (!(blob instanceof Blob)) throw new Error("The local source video could not be transferred to the worker.");
      if (blob.size !== job.source.sizeBytes) throw new Error("The saved video size does not match the project source record.");
      if (blob.type && job.source.mimeType && blob.type !== job.source.mimeType) throw new Error("The saved video type does not match the project source record.");
      if (message.type === "source-preflight") {
        send({ type: "progress", requestId, percent: 10, stage: "Checking job and source" });
        const sample = await blob.slice(0, Math.min(blob.size, 32)).arrayBuffer();
        send({ type: "completed", requestId, result: { ready: true, sourceBytes: blob.size, sampleBytesRead: sample.byteLength, operation: "source-preflight" } });
      } else if (message.type === "media-inspect") {
        const result = await inspectSource(blob, requestId);
        send({ type: "completed", requestId, result: Object.assign({ operation: "media-inspect" }, result) });
      } else {
        throw new Error("Unsupported local media worker operation.");
      }
    } catch (error) {
      send({ type: "error", requestId, message: error && error.message ? error.message : "Local media worker failed." });
    }
  };
})(self);
