(() => {
  "use strict";

  let lastImportedSourceId = null;

  function readCapabilities() {
    const native = window.ViralCutNative;
    if (!native || typeof native.capabilities !== "function") {
      return {
        platform: "web",
        nativeHost: false,
        nativeMediaEngine: false,
        screenOffProcessing: false,
        message: "Browser workspace active. Android background processing is not available in this browser."
      };
    }
    try {
      const raw = native.capabilities();
      const value = typeof raw === "string" ? JSON.parse(raw) : raw;
      return {
        ...value,
        platform: value?.platform || "android",
        nativeHost: true,
        nativeMediaEngine: value?.nativeMediaEngine === true,
        screenOffProcessing: value?.screenOffProcessing === true,
        message: value?.nativeMediaEngine === true
          ? "Android native preparation now produces H.264 MP4 clips with source-synchronized AAC audio. Caption burn-in is available in the native preview pipeline; use native clip listing, playback, and sharing when a job has finished."
          : "Android host detected. Native background processing is not available in this build."
      };
    } catch (error) {
      return {
        platform: "android",
        nativeHost: true,
        nativeMediaEngine: false,
        screenOffProcessing: false,
        message: "Android host detected, but its capabilities could not be read safely."
      };
    }
  }

  function pickVideo() {
    if (!window.ViralCutNative || typeof window.ViralCutNative.pickVideo !== "function") {
      return Promise.reject(new Error("Native Android video import is available only in the installed Android app."));
    }
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        window.removeEventListener("viralcut-native-source-selected", onSelected);
        reject(new Error("Android video import timed out."));
      }, 15 * 60 * 1000);
      function onSelected(event) {
        clearTimeout(timeout);
        window.removeEventListener("viralcut-native-source-selected", onSelected);
        const result = event.detail || {};
        if (result.ok) {
          lastImportedSourceId = typeof result.sourceId === "string" ? result.sourceId : null;
          resolve(result);
        }
        else reject(new Error(result.error || "Android could not import this video."));
      }
      window.addEventListener("viralcut-native-source-selected", onSelected, { once: true });
      try {
        const accepted = window.ViralCutNative.pickVideo();
        if (accepted !== true) throw new Error("Android did not open the video picker.");
      } catch (error) {
        clearTimeout(timeout);
        window.removeEventListener("viralcut-native-source-selected", onSelected);
        reject(error);
      }
    });
  }

  function enqueueJob(job) {
    const capabilities = readCapabilities();
    if (!capabilities.nativeHost) throw new Error("Native Android processing is available only in the installed Android app.");
    if (!capabilities.nativeMediaEngine) throw new Error("The Android native media-preparation stage is unavailable in this build. This job has not been queued for background processing.");
    if (!job || typeof job.id !== "string" || !job.id) throw new Error("A valid ViralCut processing job is required.");
    const sourceId = job.sourceId || lastImportedSourceId;
    if (!sourceId) throw new Error("Import a video in this Android session before queueing its native media preparation.");
    const result = window.ViralCutNative.enqueueJob(JSON.stringify({ ...job, sourceId }));
    return typeof result === "string" ? JSON.parse(result) : result;
  }

  function nativePcmAudioInfo(jobId) {
    if (!window.ViralCutNative || typeof window.ViralCutNative.nativePcmAudioInfo !== "function") {
      throw new Error("Native PCM audio access is available only in the installed Android app.");
    }
    const raw = window.ViralCutNative.nativePcmAudioInfo(String(jobId));
    const result = typeof raw === "string" ? JSON.parse(raw) : raw;
    if (!result?.ok) throw new Error(result?.error || "Could not read native PCM audio information.");
    return result;
  }

  function readNativePcmAudioChunk(jobId, byteOffset, byteLength) {
    if (!window.ViralCutNative || typeof window.ViralCutNative.readNativePcmAudioChunk !== "function") {
      throw new Error("Native PCM audio access is available only in the installed Android app.");
    }
    const raw = window.ViralCutNative.readNativePcmAudioChunk(String(jobId), Number(byteOffset), Number(byteLength));
    const result = typeof raw === "string" ? JSON.parse(raw) : raw;
    if (!result?.ok || typeof result.base64 !== "string") {
      throw new Error(result?.error || "Could not read a native PCM audio chunk.");
    }
    const binary = atob(result.base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    if (bytes.byteLength !== result.byteLength || result.byteOffset !== byteOffset) {
      throw new Error("The native PCM audio chunk did not match the requested byte range.");
    }
    return bytes;
  }

  async function* readNativePcmChunks(jobId, options = {}) {
    const info = nativePcmAudioInfo(jobId);
    if (info.bitsPerSample !== 16 || !Number.isSafeInteger(info.frames) || info.frames <= 0) {
      throw new Error("The native PCM audio format is not supported for transcription.");
    }
    const sampleRate = info.sampleRate;
    const channels = info.channels;
    const blockAlign = channels * 2;
    const chunkSeconds = Math.max(10, Math.min(60, Number(options.chunkSeconds) || 45));
    const overlapSeconds = Math.max(0, Math.min(10, Number(options.overlapSeconds) || 3));
    const chunkFrames = Math.max(1, Math.floor(sampleRate * chunkSeconds));
    const overlapFrames = Math.floor(sampleRate * overlapSeconds);
    const stepFrames = Math.max(1, chunkFrames - overlapFrames);
    const chunkCount = Math.max(1, Math.ceil(Math.max(0, info.frames - overlapFrames) / stepFrames));
    const maxReadBytes = Math.floor(256 * 1024 / blockAlign) * blockAlign;

    for (let index = 0; index < chunkCount; index++) {
      const startFrame = index * stepFrames;
      const endFrame = Math.min(info.frames, startFrame + chunkFrames);
      const frameCount = endFrame - startFrame;
      const totalBytes = frameCount * blockAlign;
      const pcmBytes = new Uint8Array(totalBytes);
      let copied = 0;
      while (copied < totalBytes) {
        const length = Math.min(maxReadBytes, totalBytes - copied);
        const part = readNativePcmAudioChunk(jobId, startFrame * blockAlign + copied, length);
        pcmBytes.set(part, copied);
        copied += part.byteLength;
      }
      const samples = new Float32Array(frameCount * channels);
      const view = new DataView(pcmBytes.buffer, pcmBytes.byteOffset, pcmBytes.byteLength);
      for (let sample = 0; sample < samples.length; sample++) {
        samples[sample] = view.getInt16(sample * 2, true) / 32768;
      }
      yield {
        index, count: chunkCount, startFrame, endFrame, frameCount,
        startMs: Math.round(startFrame * 1000 / sampleRate),
        durationMs: Math.round(frameCount * 1000 / sampleRate),
        sampleRate, channels, samples,
        pcmBlob: new Blob([samples.buffer], { type: "application/octet-stream" }),
        sourceStartMs: Math.round(startFrame * 1000 / sampleRate)
      };
    }
  }

  async function transcribeNativePcmChunks(jobId, transcribeChunk, options = {}) {
    if (typeof transcribeChunk !== "function") throw new TypeError("A local Whisper chunk-transcription callback is required.");
    const overlapMs = Math.max(0, Math.min(10, Number(options.overlapSeconds) || 3)) * 1000;
    const segments = [];
    let language = options.language === "auto" ? "auto" : (options.language || "en");
    let durationMs = 0;
    let chunkCount = 0;

    for await (const chunk of readNativePcmChunks(jobId, options)) {
      const result = await transcribeChunk({
        pcmBlob: chunk.pcmBlob,
        sampleRate: chunk.sampleRate,
        channels: chunk.channels,
        frames: chunk.frameCount,
        sourceStartMs: chunk.sourceStartMs,
        language,
        threadCount: options.threadCount
      });
      if (!result || !Array.isArray(result.segments)) {
        throw new Error("The local Whisper worker returned an invalid chunk transcript.");
      }
      if (result.language && language === "auto") language = result.language;
      durationMs = Math.max(durationMs, chunk.startMs + chunk.durationMs);
      chunkCount++;
      for (const segment of result.segments) {
        const midpoint = (Number(segment.startMs) + Number(segment.endMs)) / 2;
        if (!Number.isFinite(midpoint)) continue;
        if (chunk.index > 0 && midpoint < overlapMs / 2) continue;
        if (chunk.index < chunk.count - 1 && midpoint >= chunk.durationMs - overlapMs / 2) continue;
        segments.push({
          ...segment,
          index: segments.length,
          sourceStartMs: chunk.startMs + Number(segment.startMs),
          sourceEndMs: chunk.startMs + Number(segment.endMs)
        });
      }
    }
    segments.sort((left, right) => left.sourceStartMs - right.sourceStartMs);
    segments.forEach((segment, index) => { segment.index = index; });
    const text = segments.map(segment => segment.text).join(" ").replace(/\\s+/g, " ").trim();
    if (!text) throw new Error("Local Whisper completed but did not detect speech in this native audio.");
    return {
      schemaVersion: 1, timebase: "milliseconds", timelineOrigin: "source-video",
      engine: "whisper.cpp", modelId: "whisper-tiny", language,
      sampleRate: 16000, channels: 1, durationMs, durationSeconds: durationMs / 1000,
      chunkCount, segmentCount: segments.length, segments, text,
      source: "android-native-pcm"
    };
  }

  function getNativeClips(jobId) {
    if (!window.ViralCutNative || typeof window.ViralCutNative.nativeClips !== "function") {
      throw new Error("Native clip management is available only in the installed Android app.");
    }
    const raw = window.ViralCutNative.nativeClips(String(jobId));
    const result = typeof raw === "string" ? JSON.parse(raw) : raw;
    if (!result?.ok || !Array.isArray(result.clips)) {
      throw new Error(result?.error || "Could not load native clips.");
    }
    return result;
  }

  function openNativeClip(jobId, filename) {
    if (!window.ViralCutNative || typeof window.ViralCutNative.openNativeClip !== "function") {
      throw new Error("Native clip playback is available only in the installed Android app.");
    }
    const raw = window.ViralCutNative.openNativeClip(String(jobId), String(filename));
    const result = typeof raw === "string" ? JSON.parse(raw) : raw;
    if (!result?.accepted) throw new Error(result?.error || "Could not open native clip.");
    return result;
  }

  function shareNativeClip(jobId, filename) {
    if (!window.ViralCutNative || typeof window.ViralCutNative.shareNativeClip !== "function") {
      throw new Error("Native clip sharing is available only in the installed Android app.");
    }
    const raw = window.ViralCutNative.shareNativeClip(String(jobId), String(filename));
    const result = typeof raw === "string" ? JSON.parse(raw) : raw;
    if (!result?.accepted) throw new Error(result?.error || "Could not share native clip.");
    return result;
  }

  function getNativeJobs() {
    if (!window.ViralCutNative || typeof window.ViralCutNative.nativeJobs !== "function") {
      return { available: false, jobs: [], message: "Native job history is available in the installed Android app." };
    }
    const raw = window.ViralCutNative.nativeJobs();
    const result = typeof raw === "string" ? JSON.parse(raw) : raw;
    if (!result?.ok || !Array.isArray(result.jobs)) throw new Error(result?.error || "Could not load native job history.");
    return { available: true, jobs: result.jobs };
  }

  function saveNativeClip(jobId, filename) {
    if (!window.ViralCutNative || typeof window.ViralCutNative.saveNativeClip !== "function") {
      throw new Error("Saving native clips is available only in the installed Android app.");
    }
    const raw = window.ViralCutNative.saveNativeClip(String(jobId), String(filename));
    const result = typeof raw === "string" ? JSON.parse(raw) : raw;
    if (!result?.accepted) throw new Error(result?.error || "Could not save native clip.");
    return result;
  }

  function retryNativeJob(jobId) {
    if (!window.ViralCutNative || typeof window.ViralCutNative.retryNativeJob !== "function") {
      throw new Error("Native retry is available only in the installed Android app.");
    }
    const raw = window.ViralCutNative.retryNativeJob(String(jobId));
    const result = typeof raw === "string" ? JSON.parse(raw) : raw;
    if (!result?.accepted) throw new Error(result?.error || "The native job could not be retried.");
    return result;
  }

  function cancelJob(jobId) {
    if (!window.ViralCutNative || typeof window.ViralCutNative.cancelJob !== "function") {
      throw new Error("Android native job controls are unavailable in this browser.");
    }
    const result = window.ViralCutNative.cancelJob(String(jobId));
    return typeof result === "string" ? JSON.parse(result) : result;
  }

  // Android WebView ignores blob downloads; hand them to the native save dialog.
  if (window.ViralCutNative?.beginDownload) {
    document.addEventListener("click", async event => {
      const link = event.target.closest?.("a[download]");
      if (!link || !link.href.startsWith("blob:")) return;
      event.preventDefault();
      const filename = link.download;
      try {
        const blob = await (await fetch(link.href)).blob();
        window.ViralCutNative.beginDownload(filename);
        for (let offset = 0; offset < blob.size; offset += 524288) {
          const bytes = new Uint8Array(await blob.slice(offset, offset + 524288).arrayBuffer());
          let binary = "";
          for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
          if (!window.ViralCutNative.appendDownload(btoa(binary))) throw new Error("The file could not be written.");
        }
        window.ViralCutNative.finishDownload(blob.type);
      } catch (error) {
        alert("Could not save the file: " + error.message);
      }
    }, true);
  }

  window.ViralCutPlatform = Object.freeze({
    getCapabilities: readCapabilities,
    pickVideo,
    enqueueJob,
    nativePcmAudioInfo,
    readNativePcmAudioChunk,
    readNativePcmChunks,
    transcribeNativePcmChunks,
    getNativeJobs,
    getNativeClips,
    openNativeClip,
    shareNativeClip,
    saveNativeClip,
    retryNativeJob,
    cancelJob
  });
})();