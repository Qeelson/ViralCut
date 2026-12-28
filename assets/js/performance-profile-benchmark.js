// ViralCut device-local performance profile benchmark, Phase 12 Step 118.
// Measures an injected representative workload; it never renders user output or uploads telemetry.
export const PERFORMANCE_PROFILE_BENCHMARK_VERSION = 1;
const record = v => v !== null && typeof v === "object" && !Array.isArray(v);
const positive = v => Number.isFinite(v) && v > 0;
const nonNegative = v => Number.isFinite(v) && v >= 0;
const profiles = Object.freeze(["low", "balanced", "high"]);

function percentile(values, fraction) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil(fraction * sorted.length) - 1)];
}

export async function benchmarkPerformanceProfiles({
  adapter, workload, profileIds = profiles, warmupRuns = 1, measuredRuns = 3,
  clock = () => performance.now(), signal, onProgress = () => {},
  maxSampleDurationMs = 10 * 60 * 1000
} = {}) {
  if (!record(adapter) || typeof adapter.runSample !== "function") throw new TypeError("A local benchmark adapter with runSample is required.");
  if (!record(workload) || workload.localOnly !== true || typeof workload.id !== "string" || !workload.id.trim()) throw new TypeError("A named local-only representative workload is required.");
  if (!Array.isArray(profileIds) || profileIds.length < 1 || profileIds.length > 3 ||
      profileIds.some(id => !profiles.includes(id)) || new Set(profileIds).size !== profileIds.length) throw new RangeError("Choose one to three unique supported profiles.");
  if (!Number.isInteger(warmupRuns) || warmupRuns < 0 || warmupRuns > 2 ||
      !Number.isInteger(measuredRuns) || measuredRuns < 2 || measuredRuns > 5) throw new RangeError("Benchmark run counts exceed safe limits.");
  if (typeof clock !== "function" || typeof onProgress !== "function" || !positive(maxSampleDurationMs)) throw new TypeError("Benchmark timing configuration is invalid.");
  if (signal?.aborted) throw new DOMException("Benchmark cancelled.", "AbortError");

  const results = [];
  let completed = 0;
  const total = profileIds.length * (warmupRuns + measuredRuns);
  for (const profileId of profileIds) {
    const durations = [], memorySamples = [], thermalStates = [], failures = [];
    for (let run = 0; run < warmupRuns + measuredRuns; run++) {
      if (signal?.aborted) throw new DOMException("Benchmark cancelled.", "AbortError");
      const started = clock();
      try {
        const sample = await adapter.runSample({
          profileId, workload, warmup: run < warmupRuns,
          localOnly: true, signal
        });
        const elapsed = clock() - started;
        if (!record(sample) || sample.status !== "completed" || !nonNegative(elapsed) || elapsed > maxSampleDurationMs) {
          throw new Error("Benchmark adapter returned an invalid or incomplete sample.");
        }
        if (sample.elapsedMs !== undefined && (!positive(sample.elapsedMs) || Math.abs(sample.elapsedMs - elapsed) > Math.max(100, elapsed * 0.25))) {
          throw new Error("Adapter-reported duration does not agree with the benchmark clock.");
        }
        if (sample.peakMemoryBytes !== undefined) {
          if (!positive(sample.peakMemoryBytes)) throw new Error("Peak memory measurement is invalid.");
          if (run >= warmupRuns) memorySamples.push(sample.peakMemoryBytes);
        }
        if (sample.thermalState !== undefined) {
          if (!["nominal", "fair", "serious", "critical", "unknown"].includes(sample.thermalState)) throw new Error("Thermal observation is invalid.");
          thermalStates.push(sample.thermalState);
          if (sample.thermalState === "critical") throw new Error("Critical thermal state observed; benchmark stopped.");
        }
        if (run >= warmupRuns) durations.push(elapsed);
      } catch (error) {
        if (signal?.aborted) throw error;
        failures.push(String(error?.message || error).slice(0, 240));
        if (/critical thermal/i.test(String(error?.message || error))) break;
      } finally {
        completed++;
        onProgress(Object.freeze({ completedSamples: completed, totalSamples: total, profileId, phase: run < warmupRuns ? "warmup" : "measurement" }));
      }
      // Do not continue stressing the device after a critical thermal observation.
      if (thermalStates.includes("critical")) break;
    }
    results.push(Object.freeze({
      profileId,
      measuredRuns: durations.length,
      p50ElapsedMs: durations.length ? percentile(durations, 0.5) : null,
      p95ElapsedMs: durations.length ? percentile(durations, 0.95) : null,
      maxPeakMemoryBytes: memorySamples.length ? Math.max(...memorySamples) : null,
      thermalStates: Object.freeze([...new Set(thermalStates)]),
      failures: Object.freeze(failures),
      status: failures.length || durations.length !== measuredRuns ? "inconclusive" : "measured"
    }));
    if (thermalStates.includes("critical")) break;
  }

  const eligible = results.filter(result => result.status === "measured" && result.p95ElapsedMs !== null);
  const fastest = eligible.length ? [...eligible].sort((a, b) => a.p95ElapsedMs - b.p95ElapsedMs)[0].profileId : null;
  return Object.freeze({
    benchmarkVersion: PERFORMANCE_PROFILE_BENCHMARK_VERSION,
    workloadId: workload.id,
    localOnly: true,
    networkUsed: false,
    results: Object.freeze(results),
    fastestMeasuredProfile: fastest,
    recommendationIsAdvisory: true,
    deviceProfilePersisted: false,
    userOutputModified: false
  });
}
