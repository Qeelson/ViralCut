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
          ? "Android native media preparation is available. AI analysis and clip rendering are not yet integrated."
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
    if (!capabilities.nativeMediaEngine) throw new Error("The Android native media engine is not installed yet. This job remains saved locally and has not been queued for background processing.");
    if (!job || typeof job.id !== "string" || !job.id) throw new Error("A valid ViralCut processing job is required.");
    const sourceId = job.sourceId || lastImportedSourceId;
    if (!sourceId) throw new Error("Import a video in this Android session before queueing its native media preparation.");
    const result = window.ViralCutNative.enqueueJob(JSON.stringify({ ...job, sourceId }));
    return typeof result === "string" ? JSON.parse(result) : result;
  }

  function cancelJob(jobId) {
    if (!window.ViralCutNative || typeof window.ViralCutNative.cancelJob !== "function") {
      throw new Error("Android native job controls are unavailable in this browser.");
    }
    const result = window.ViralCutNative.cancelJob(String(jobId));
    return typeof result === "string" ? JSON.parse(result) : result;
  }

  window.ViralCutPlatform = Object.freeze({
    getCapabilities: readCapabilities,
    pickVideo,
    enqueueJob,
    cancelJob
  });
})();