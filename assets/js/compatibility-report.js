// ViralCut compatibility report, Phase 3 Step 25.
// Environment assessment only. It never benchmarks or approves processing.
const statusFor = (available, limited = false) => available ? (limited ? "limited" : "available") : "unknown";

export function buildCompatibilityReport({ platform, resources, accelerators, codecs, storage, profile } = {}) {
  const runtime = platform?.runtime || "unknown";
  const isNative = runtime === "tauri-native";
  const mobile = ["phone", "tablet"].includes(platform?.deviceClass);
  const memory = resources?.memory?.approximateDeviceMemoryGB;
  const cores = resources?.cpu?.logicalProcessorCount;
  const webgpu = accelerators?.graphics?.webgpu?.available === true;
  const webgl = accelerators?.graphics?.webgl2Available === true || accelerators?.graphics?.webglAvailable === true;
  const codecHints = Array.isArray(codecs?.codecs) ? codecs.codecs.filter(item => item.canPlay === "probably" || item.canPlay === "maybe") : [];
  const quota = typeof storage?.quotaBytes === "number";
  const checks = [
    { id: "platform", label: "Operating system and device class", status: statusFor(Boolean(platform?.os && platform.os !== "unknown")), detail: platform?.os && platform?.deviceClass ? platform.os + " · " + platform.deviceClass : "Platform details are incomplete." },
    { id: "runtime", label: "Installed native runtime", status: isNative ? "available" : "limited", detail: isNative ? "Native runtime marker detected; native processing adapters still require validation." : "Running in a browser. Native processing and reliable background execution are not available through this check." },
    { id: "memory", label: "Memory information", status: statusFor(memory !== null && memory !== undefined, true), detail: memory ? "Approximately " + memory + " GB reported by the browser; free RAM is unknown." : "No usable browser memory estimate." },
    { id: "cpu", label: "Processor information", status: statusFor(cores !== null && cores !== undefined, true), detail: cores ? cores + " logical processors reported; CPU model and sustained speed are unknown." : "Processor count unavailable." },
    { id: "graphics", label: "Graphics capability", status: statusFor(webgpu || webgl, true), detail: webgpu ? "WebGPU adapter is available; hardware acceleration is not guaranteed." : webgl ? "WebGL is available; physical GPU and compute performance are unknown." : "No browser graphics API confirmed." },
    { id: "npu", label: "AI accelerator", status: accelerators?.npu?.available === true ? "available" : accelerators?.npu?.available === false ? "limited" : "unknown", detail: accelerators?.npu?.available === true ? "A native adapter reports an NPU; workload support is untested." : accelerators?.npu?.available === false ? "A native adapter reports no NPU." : "NPU availability cannot be established in this environment." },
    { id: "codecs", label: "Video and audio formats", status: statusFor(codecHints.length > 0, true), detail: codecHints.length ? codecHints.length + " browser playback hints found; actual input and export support are unverified." : "No browser codec hints confirmed; actual file compatibility is unknown." },
    { id: "storage", label: "Storage capacity", status: statusFor(quota, true), detail: quota ? "Website storage quota is reported; device-wide free space and future write capacity are unknown." : "Website storage quota unavailable." },
    { id: "background", label: "Screen-off and background processing", status: isNative ? "unknown" : mobile ? "limited" : "unknown", detail: isNative ? "Requires platform-specific service validation and interruption testing." : mobile ? "A mobile browser cannot guarantee screen-off processing or job survival when suspended." : "Background processing has not been validated for this browser runtime." },
    { id: "media-engine", label: "Local media processing engine", status: "unknown", detail: "The processing engine, native decoders, encoders, and export path are not yet connected and tested." }
  ];
  const counts = { available: 0, limited: 0, unknown: 0 };
  for (const check of checks) counts[check.status] += 1;
  return Object.freeze({ schemaVersion: 1, generatedAt: new Date().toISOString(), profileId: profile?.profileId || "unknown-environment", checks, counts, overallStatus: "not-ready", processingReady: false, workloadApproval: false, conclusion: "Environment information is available, but end-to-end local processing compatibility has not been validated.", requiredBeforeProcessing: [
    "Inspect the selected video file and its actual streams, codecs, dimensions, duration, and bitrate.",
    "Connect and validate a local media engine and platform-specific decoders/encoders.",
    "Check live memory, storage, thermal, and runtime limits before admitting a job.",
    "Run a bounded test encode and verify the exported file before declaring a device compatible.",
    "Validate background execution, pause/resume, and recovery separately on each native platform."
  ] });
}

export function compatibilitySummary(report) {
  return "Not ready for processing · " + report.counts.available + " detected · " + report.counts.limited + " limited · " + report.counts.unknown + " unknown";
}
