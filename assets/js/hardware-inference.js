// ViralCut hardware-accelerated transcription path, Phase 5 Step 38.
// Selects a verified local execution provider; CPU remains the baseline fallback.
export const HARDWARE_INFERENCE_VERSION = 1;
const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const isText = value => typeof value === 'string' && value.trim().length > 0;
const finite = value => Number.isFinite(value);
const nonNegative = value => finite(value) && value >= 0;
const positive = value => finite(value) && value > 0;
const PROVIDERS = new Set(['webgpu', 'native-gpu', 'native-npu', 'cpu']);

export function resolveInferenceProvider({ requested = 'auto', capabilities, model, resourceBudget = {}, allowCpuFallback = true } = {}) {
  const reasons = [];
  if (!isRecord(capabilities)) return Object.freeze({ available: false, provider: null, reasons: ['A live runtime capability report is required.'] });
  if (!isRecord(model) || !isText(model.id) || !isText(model.version)) reasons.push('A pinned model ID and version are required.');
  if (!['auto', ...PROVIDERS].includes(requested)) reasons.push('Requested execution provider is not recognized.');
  if (capabilities.localProcessing !== true || capabilities.networkRequired === true) reasons.push('Runtime must guarantee local processing without network access.');
  const supported = Array.isArray(capabilities.providers) ? capabilities.providers : [];
  const modelProviders = isRecord(capabilities.modelProviders) && Array.isArray(capabilities.modelProviders[model?.id]) ? capabilities.modelProviders[model.id] : [];
  const memoryOk = positive(resourceBudget.availableMemoryBytes) && positive(model?.estimatedPeakMemoryBytes) && model.estimatedPeakMemoryBytes <= resourceBudget.availableMemoryBytes;
  const canUse = provider => supported.includes(provider) && modelProviders.includes(provider) && memoryOk && capabilities.providerValidated?.[provider] === true;
  if (reasons.length) return Object.freeze({ available: false, provider: null, reasons });
  const hardwareOrder = requested === 'auto' ? ['native-npu', 'native-gpu', 'webgpu'] : [requested];
  for (const provider of hardwareOrder) {
    if (provider === 'cpu') break;
    if (canUse(provider)) return Object.freeze({ available: true, provider, fallbackProvider: allowCpuFallback && supported.includes('cpu') && modelProviders.includes('cpu') && capabilities.cpuValidated === true ? 'cpu' : null, reasons: [] });
  }
  if ((requested === 'auto' || requested === 'cpu' || allowCpuFallback) && supported.includes('cpu') && modelProviders.includes('cpu') && capabilities.cpuValidated === true) {
    return Object.freeze({ available: true, provider: 'cpu', fallbackProvider: null, reasons: ['No validated compatible hardware provider met the model and memory requirements; using CPU.'] });
  }
  return Object.freeze({ available: false, provider: null, reasons: ['No validated local provider supports this model within the current memory budget.'] });
}

function mapSegments(segments, chunk) {
  if (!Array.isArray(segments)) throw new TypeError('Inference runtime must return a segment array.');
  return segments.map((segment, index) => {
    if (!isRecord(segment) || !isText(segment.text) || !nonNegative(segment.startMs) || !finite(segment.endMs) || segment.endMs <= segment.startMs || segment.endMs > chunk.durationMs + 100) throw new Error(`Invalid segment timing at chunk ${chunk.index}, segment ${index}.`);
    const mapped = { text: segment.text, startMs: chunk.sourceStartMs + segment.startMs, endMs: chunk.sourceStartMs + segment.endMs };
    if (Array.isArray(segment.words)) mapped.words = segment.words.map(word => {
      if (!isRecord(word) || !isText(word.text) || !nonNegative(word.startMs) || !finite(word.endMs) || word.endMs <= word.startMs || word.startMs < segment.startMs - 50 || word.endMs > segment.endMs + 50) throw new Error('Invalid word-level timing from inference runtime.');
      return { text: word.text, startMs: chunk.sourceStartMs + word.startMs, endMs: chunk.sourceStartMs + word.endMs };
    });
    return mapped;
  });
}

export async function runHardwareTranscription({ request, chunks, loadedModel, runtimeAdapters, resourceBudget, requestedProvider = 'auto', allowCpuFallback = true, signal, onProgress = () => {} } = {}) {
  if (!isRecord(request) || request.contractVersion !== 1 || !isText(request.jobId) || !isText(request.requestId)) throw new TypeError('A valid versioned transcription request is required.');
  if (!Array.isArray(chunks) || !chunks.length || chunks.length > 20000) throw new RangeError('A non-empty bounded chunk list is required.');
  if (!isRecord(loadedModel) || loadedModel.loaded !== true || loadedModel.modelId !== request.model?.id || loadedModel.modelVersion !== request.model?.version) throw new Error('Loaded model identity does not match the transcription request.');
  if (!isRecord(runtimeAdapters)) throw new TypeError('Runtime adapters keyed by execution provider are required.');
  if (typeof onProgress !== 'function') throw new TypeError('onProgress must be a function.');
  if (signal?.aborted) throw new DOMException('Inference cancelled.', 'AbortError');
  const probe = runtimeAdapters.probe;
  if (!isRecord(probe) || typeof probe.getCapabilities !== 'function') throw new TypeError('A live provider capability probe is required.');
  const capabilities = await probe.getCapabilities({ modelId: request.model.id, modelVersion: request.model.version });
  const selection = resolveInferenceProvider({ requested: requestedProvider, capabilities, model: { id: request.model.id, version: request.model.version, estimatedPeakMemoryBytes: loadedModel.estimatedPeakMemoryBytes }, resourceBudget, allowCpuFallback });
  if (!selection.available) throw Object.assign(new Error(selection.reasons.join(' ')), { code: 'INFERENCE_PROVIDER_UNAVAILABLE', reasons: selection.reasons });
  let provider = selection.provider;
  let adapter = runtimeAdapters[provider];
  if (!isRecord(adapter) || typeof adapter.initialize !== 'function' || typeof adapter.transcribeChunk !== 'function') throw Object.assign(new Error(`No ${provider} inference adapter is installed.`), { code: 'INFERENCE_ADAPTER_MISSING' });
  let session;
  try {
    session = await adapter.initialize({ modelHandle: loadedModel.runtimeHandle, modelId: loadedModel.modelId, modelVersion: loadedModel.modelVersion, memoryBudgetBytes: resourceBudget.availableMemoryBytes, signal });
    if (!session) throw new Error('Provider initialization returned no session.');
  } catch (error) {
    if (provider !== 'cpu' && selection.fallbackProvider && runtimeAdapters.cpu && typeof runtimeAdapters.cpu.initialize === 'function' && typeof runtimeAdapters.cpu.transcribeChunk === 'function') {
      provider = 'cpu'; adapter = runtimeAdapters.cpu;
      session = await adapter.initialize({ modelHandle: loadedModel.runtimeHandle, modelId: loadedModel.modelId, modelVersion: loadedModel.modelVersion, memoryBudgetBytes: resourceBudget.availableMemoryBytes, signal });
      if (!session) throw new Error('CPU fallback initialization returned no session.');
    } else throw Object.assign(new Error(`Selected ${provider} provider could not initialize: ${error.message}`), { code: 'INFERENCE_PROVIDER_INIT_FAILED', cause: error });
  }
  const segments = [], warnings = [...selection.reasons];
  let completedChunks = 0;
  try {
    let previousStart = -Infinity;
    for (let i = 0; i < chunks.length; i++) {
      if (signal?.aborted) throw new DOMException('Inference cancelled.', 'AbortError');
      const chunk = chunks[i];
      if (!isRecord(chunk) || !isText(chunk.artifactReference) || !nonNegative(chunk.sourceStartMs) || !positive(chunk.durationMs) || chunk.sourceStartMs < previousStart) throw new Error(`Invalid or unordered audio chunk ${i}.`);
      previousStart = chunk.sourceStartMs;
      const output = await adapter.transcribeChunk({ session, audioArtifactReference: chunk.artifactReference, task: request.task, language: request.language, wordTimestamps: request.output.wordTimestamps, executionProvider: provider, signal });
      if (signal?.aborted) throw new DOMException('Inference cancelled.', 'AbortError');
      if (!isRecord(output) || !['completed', 'no_speech'].includes(output.status)) throw Object.assign(new Error(`Inference failed on chunk ${i + 1}; the job must resume from a checkpoint rather than silently switching providers.`), { code: 'INFERENCE_CHUNK_FAILED', chunkIndex: i, provider });
      if (output.status === 'completed') segments.push(...mapSegments(output.segments, { ...chunk, index: i }));
      if (Array.isArray(output.warnings)) warnings.push(...output.warnings.filter(isText));
      completedChunks++;
      onProgress(Object.freeze({ provider, completedChunks, totalChunks: chunks.length, progress: Math.round(completedChunks / chunks.length * 100), currentChunk: i + 1 }));
      if (segments.length > request.limits.maxSegments || segments.reduce((n, s) => n + s.text.length, 0) > request.limits.maxCharacters) throw Object.assign(new Error('Transcript exceeded configured output limits.'), { code: 'TRANSCRIPT_LIMIT_EXCEEDED' });
    }
  } finally { if (typeof adapter.release === 'function' && session) await adapter.release(session); }
  segments.sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs);
  return Object.freeze({ inferenceVersion: HARDWARE_INFERENCE_VERSION, jobId: request.jobId, requestId: request.requestId, model: Object.freeze({ id: loadedModel.modelId, version: loadedModel.modelVersion }), executionProvider: provider, localOnly: true, networkUsed: false, completedChunks, totalChunks: chunks.length, status: segments.length ? 'completed' : 'no_speech', segments: Object.freeze(segments), warnings: Object.freeze([...new Set(warnings)]) });
}
