// ViralCut local inference benchmark and provider-validation evidence, Phase 5 Step 39.
// Measures injected on-device adapters; it never assumes accelerator presence means useful acceleration.
export const INFERENCE_BENCHMARK_VERSION = 1;
const isRecord = value => value !== null && typeof value === "object" && !Array.isArray(value);
const isText = value => typeof value === "string" && value.trim().length > 0;
const positive = value => Number.isFinite(value) && value > 0;
const nonNegative = value => Number.isFinite(value) && value >= 0;

function percentile(values, fraction) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil(fraction * sorted.length) - 1)];
}

export async function benchmarkInferenceProvider({
  provider, adapter, model, benchmarkChunks, policy,
  warmupRuns = 1, measuredRuns = 3, clock = () => performance.now(),
  signal, onProgress = () => {}
} = {}) {
  if (!['webgpu', 'native-gpu', 'native-npu', 'cpu'].includes(provider)) throw new TypeError('A supported local inference provider is required.');
  if (!isRecord(adapter) || typeof adapter.initialize !== 'function' || typeof adapter.transcribeChunk !== 'function') throw new TypeError('A concrete local inference adapter is required.');
  if (!isRecord(model) || !isText(model.id) || !isText(model.version) || !isText(model.runtimeHandleId)) throw new TypeError('Pinned model identity and a non-sensitive runtime handle ID are required.');
  if (!Array.isArray(benchmarkChunks) || benchmarkChunks.length < 1 || benchmarkChunks.length > 5) throw new RangeError('Provide one to five bounded local benchmark chunks.');
  if (!isRecord(policy) || !positive(policy.maxP95RealtimeFactor) || !positive(policy.maxFailureRate) || policy.maxFailureRate > 1) throw new TypeError('Explicit benchmark acceptance thresholds are required.');
  if (!Number.isInteger(warmupRuns) || warmupRuns < 0 || warmupRuns > 3 || !Number.isInteger(measuredRuns) || measuredRuns < 2 || measuredRuns > 10) throw new RangeError('Benchmark run counts are outside safe bounds.');
  if (typeof clock !== 'function' || typeof onProgress !== 'function') throw new TypeError('Clock and progress callback must be functions.');
  for (const [i, chunk] of benchmarkChunks.entries()) {
    if (!isRecord(chunk) || !isText(chunk.artifactReference) || !positive(chunk.durationMs)) throw new TypeError(`Invalid benchmark chunk ${i}.`);
  }
  if (signal?.aborted) throw new DOMException('Benchmark cancelled.', 'AbortError');

  const session = await adapter.initialize({ modelHandle: model.runtimeHandle, modelId: model.id, modelVersion: model.version, benchmark: true, signal });
  if (!session) throw new Error('Provider did not initialize a benchmark session.');
  const durations = [], failures = [];
  let totalAudioMs = 0;
  try {
    for (let run = 0; run < warmupRuns + measuredRuns; run++) {
      if (signal?.aborted) throw new DOMException('Benchmark cancelled.', 'AbortError');
      let runElapsed = 0;
      for (const [chunkIndex, chunk] of benchmarkChunks.entries()) {
        if (signal?.aborted) throw new DOMException('Benchmark cancelled.', 'AbortError');
        const start = clock();
        try {
          const result = await adapter.transcribeChunk({
            session, audioArtifactReference: chunk.artifactReference,
            task: 'transcribe', language: 'auto', wordTimestamps: false,
            executionProvider: provider, benchmark: true, signal
          });
          const elapsed = clock() - start;
          if (!isRecord(result) || !['completed', 'no_speech'].includes(result.status) || !nonNegative(elapsed)) throw new Error('Malformed benchmark inference result.');
          runElapsed += elapsed;
          if (run >= warmupRuns) totalAudioMs += chunk.durationMs;
        } catch (error) {
          if (signal?.aborted) throw error;
          failures.push({ run: run + 1, chunk: chunkIndex + 1, message: String(error?.message || error).slice(0, 240) });
        }
      }
      if (run >= warmupRuns) durations.push(runElapsed);
      onProgress(Object.freeze({ completedRuns: run + 1, totalRuns: warmupRuns + measuredRuns, phase: run < warmupRuns ? 'warmup' : 'measurement' }));
    }
  } finally {
    if (typeof adapter.release === 'function') await adapter.release(session);
  }

  const failureRate = failures.length / (measuredRuns * benchmarkChunks.length);
  const successfulRuns = durations.filter(value => positive(value));
  const p95Ms = successfulRuns.length ? percentile(successfulRuns, 0.95) : null;
  const audioPerRunMs = benchmarkChunks.reduce((sum, chunk) => sum + chunk.durationMs, 0);
  const realtimeFactor = p95Ms === null ? null : p95Ms / audioPerRunMs;
  const passed = failures.length === 0 && successfulRuns.length === measuredRuns &&
    realtimeFactor !== null && realtimeFactor <= policy.maxP95RealtimeFactor &&
    failureRate <= policy.maxFailureRate;
  return Object.freeze({
    benchmarkVersion: INFERENCE_BENCHMARK_VERSION,
    provider, modelId: model.id, modelVersion: model.version,
    measuredRuns, warmupRuns, chunkCount: benchmarkChunks.length,
    p50ElapsedMs: successfulRuns.length ? percentile(successfulRuns, 0.50) : null,
    p95ElapsedMs: p95Ms, audioPerRunMs, realtimeFactor,
    failureCount: failures.length, failureRate,
    acceptance: Object.freeze({ passed, maxP95RealtimeFactor: policy.maxP95RealtimeFactor, maxFailureRate: policy.maxFailureRate }),
    providerValidated: false,
    validationRequiresIndependentCorrectnessAndDeviceChecks: true,
    localOnly: true, networkUsed: false,
    failures: Object.freeze(failures)
  });
}
