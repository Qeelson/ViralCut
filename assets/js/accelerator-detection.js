// ViralCut graphics/AI accelerator detection, Phase 3 Step 20.
// Browser support is a capability hint, not proof of a dedicated GPU or NPU.
export async function detectAccelerators(env = globalThis) {
  const nav = env.navigator || {};
  const gpuApiPresent = Boolean(nav.gpu && typeof nav.gpu.requestAdapter === "function");
  let webgpu = { available: false, status: gpuApiPresent ? "adapter-unavailable" : "unsupported" };
  if (gpuApiPresent) {
    try {
      const adapter = await nav.gpu.requestAdapter();
      webgpu = adapter
        ? { available: true, status: "adapter-available", features: Array.from(adapter.features || []) }
        : { available: false, status: "adapter-unavailable" };
    } catch (error) {
      webgpu = { available: false, status: "check-failed", reason: String(error?.message || error) };
    }
  }

  let webgl2 = false;
  let webgl = false;
  try {
    const canvas = typeof env.document?.createElement === "function" ? env.document.createElement("canvas") : null;
    if (canvas) {
      webgl2 = Boolean(canvas.getContext("webgl2"));
      if (!webgl2) webgl = Boolean(canvas.getContext("webgl"));
    }
  } catch (_) {
    // A restricted or headless browser may not allow graphics context creation.
  }

  // Browsers do not provide a standard, reliable API for detecting an NPU.
  // A future native adapter may provide a verified capability report here.
  const nativeReport = env.__VIRALCUT_NATIVE_CAPABILITIES__ || null;
  const nativeGpu = nativeReport?.accelerators?.gpu;
  const nativeNpu = nativeReport?.accelerators?.npu;

  return Object.freeze({
    schemaVersion: 1,
    graphics: {
      webgpu,
      webgl2Available: webgl2,
      webglAvailable: webgl,
      note: "WebGPU/WebGL availability does not identify the physical GPU or guarantee hardware acceleration."
    },
    gpu: nativeGpu || { available: webgpu.available || webgl2 || webgl, identification: "not exposed reliably by browser", confidence: "capability-hint" },
    npu: nativeNpu || { available: null, status: "not-detectable-in-standard-browsers", confidence: "unknown" },
    fallback: { cpuRequiredAsSupportedBaseline: true, note: "ViralCut must retain a CPU path when GPU or NPU acceleration is missing or unusable." },
    limitations: [
      "A browser graphics API may use a hardware GPU, software renderer, or restricted adapter.",
      "Standard browser APIs do not reliably identify GPU model, dedicated memory, compute throughput, or NPU availability.",
      "A native capability report must be validated separately on each supported operating system and device.",
      "This check does not benchmark performance or start AI processing."
    ]
  });
}

export function acceleratorSummary(info) {
  const gpu = info.graphics.webgpu.available ? "WebGPU adapter available" :
    info.graphics.webgl2Available ? "WebGL 2 available" :
    info.graphics.webglAvailable ? "WebGL available" : "Browser GPU APIs unavailable";
  const npu = info.npu.available === true ? "NPU reported by native adapter" :
    info.npu.available === false ? "No NPU reported by native adapter" : "NPU status unknown";
  return gpu + " · " + npu + " · CPU fallback supported";
}
