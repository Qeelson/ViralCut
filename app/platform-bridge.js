(() => {
  "use strict";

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
          ? "Android native processing engine is available."
          : "Android host detected. The native media engine is not installed yet, so background processing cannot start."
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

  function enqueueJob(job) {
    const capabilities = readCapabilities();
    if (!capabilities.nativeHost) throw new Error("Native Android processing is available only in the installed Android app.");
    if (!capabilities.nativeMediaEngine) throw new Error("The Android native media engine is not installed yet. This job remains saved locally and has not been queued for background processing.");
    if (!job || typeof job.id !== "string" || !job.id) throw new Error("A valid ViralCut processing job is required.");
    const result = window.ViralCutNative.enqueueJob(JSON.stringify(job));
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
    enqueueJob,
    cancelJob
  });
})();