// ViralCut GPU compositing admission policy, Phase 12 Step 115.
// Only selects a GPU path after an explicit runtime self-test. CPU remains the baseline.
export const GPU_RENDER_POLICY_VERSION = 1;
const record = v => v !== null && typeof v === "object" && !Array.isArray(v);
const text = v => typeof v === "string" && v.trim().length > 0;
const positive = v => Number.isFinite(v) && v > 0;

export function createGpuRenderPolicy({ accelerators = {}, workload = {}, memoryBudgetBytes = 0 } = {}) {
  if (!record(accelerators) || !record(workload)) throw new TypeError("Accelerator and workload reports must be objects.");
  const candidates = [];
  const native = accelerators.nativeGpu;
  if (record(native) && native.available === true && native.verified === true &&
      native.selfTestPassed === true && Array.isArray(native.operations) &&
      native.operations.includes("compositing") && positive(native.memoryBudgetBytes)) {
    candidates.push({ backend: "native_gpu", memoryBudgetBytes: native.memoryBudgetBytes, source: "native_verified" });
  }
  const webgpu = accelerators.webgpu;
  if (record(webgpu) && webgpu.available === true && webgpu.selfTestPassed === true &&
      Array.isArray(webgpu.operations) && webgpu.operations.includes("compositing") &&
      positive(webgpu.memoryBudgetBytes)) {
    candidates.push({ backend: "webgpu", memoryBudgetBytes: webgpu.memoryBudgetBytes, source: "webgpu_runtime_self_test" });
  }
  const webgl = accelerators.webgl;
  if (record(webgl) && webgl.available === true && webgl.selfTestPassed === true &&
      Array.isArray(webgl.operations) && webgl.operations.includes("compositing") &&
      positive(webgl.memoryBudgetBytes)) {
    candidates.push({ backend: "webgl", memoryBudgetBytes: webgl.memoryBudgetBytes, source: "webgl_runtime_self_test" });
  }
  const required = positive(workload.estimatedGpuMemoryBytes) ? workload.estimatedGpuMemoryBytes : null;
  const availableBudget = positive(memoryBudgetBytes) ? memoryBudgetBytes : null;
  const selected = candidates.find(candidate =>
    required !== null && candidate.memoryBudgetBytes >= required &&
    (availableBudget === null || availableBudget >= required));
  const backend = selected ? selected.backend : "cpu";
  return Object.freeze({
    policyVersion: GPU_RENDER_POLICY_VERSION,
    backend,
    accelerationEnabled: backend !== "cpu",
    selectionSource: selected?.source ?? "safe_cpu_fallback",
    estimatedGpuMemoryBytes: required,
    reportedGpuMemoryBudgetBytes: selected?.memoryBudgetBytes ?? null,
    maxConcurrentGpuJobs: 1,
    preserveCpuFallback: true,
    allowSilentBackendSwitch: false,
    requireOutputEquivalenceCheck: backend !== "cpu",
    requireThermalRecheck: true,
    requireContextLossRecovery: backend === "webgpu" || backend === "webgl",
    workloadMustFitReportedMemory: true,
    reason: selected ? "A GPU backend passed an explicit compositing self-test and has sufficient reported memory." :
      "No GPU backend passed all safety and memory checks; use the CPU renderer."
  });
}

export function validateGpuRenderPolicy(policy) {
  const reasons = [];
  if (!record(policy) || policy.policyVersion !== GPU_RENDER_POLICY_VERSION) reasons.push("Unsupported GPU render policy.");
  if (!["native_gpu", "webgpu", "webgl", "cpu"].includes(policy?.backend)) reasons.push("Unknown render backend.");
  if (policy?.maxConcurrentGpuJobs !== 1 || policy?.preserveCpuFallback !== true ||
      policy?.allowSilentBackendSwitch !== false || policy?.requireThermalRecheck !== true) {
    reasons.push("GPU policy must preserve serial execution, CPU fallback, and thermal checks.");
  }
  if (policy?.backend === "cpu" && policy?.accelerationEnabled !== false) reasons.push("CPU fallback cannot claim GPU acceleration.");
  if (policy?.backend !== "cpu" && (policy?.accelerationEnabled !== true ||
      policy?.requireOutputEquivalenceCheck !== true ||
      !positive(policy?.estimatedGpuMemoryBytes) ||
      !positive(policy?.reportedGpuMemoryBudgetBytes) ||
      policy.estimatedGpuMemoryBytes > policy.reportedGpuMemoryBudgetBytes)) {
    reasons.push("GPU backend lacks verified capability, output-equivalence, or memory safeguards.");
  }
  return Object.freeze({ valid: reasons.length === 0, reasons });
}
