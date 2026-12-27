// ViralCut resource detection, Step 19.
// Browser values are estimates/hints, not a hardware benchmark or guarantee.
export function detectResources(env = globalThis) {
  const nav = env.navigator || {};
  const rawMemory = Number(nav.deviceMemory);
  const memoryGB = Number.isFinite(rawMemory) && rawMemory > 0 ? rawMemory : null;
  const rawCores = Number(nav.hardwareConcurrency);
  const logicalProcessors = Number.isInteger(rawCores) && rawCores > 0 ? rawCores : null;

  // Chromium-only/non-standard diagnostic. This is the JS heap ceiling, NOT device RAM.
  const heapLimit = Number(env.performance?.memory?.jsHeapSizeLimit);
  const jsHeapLimitBytes = Number.isFinite(heapLimit) && heapLimit > 0 ? heapLimit : null;

  return Object.freeze({
    schemaVersion: 1,
    memory: {
      approximateDeviceMemoryGB: memoryGB,
      source: memoryGB === null ? "unavailable" : "navigator.deviceMemory",
      precision: memoryGB === null ? "unknown" : "coarse browser estimate"
    },
    cpu: {
      logicalProcessorCount: logicalProcessors,
      source: logicalProcessors === null ? "unavailable" : "navigator.hardwareConcurrency",
      precision: logicalProcessors === null ? "unknown" : "browser-reported logical processor hint"
    },
    javascriptRuntime: {
      heapLimitBytes: jsHeapLimitBytes,
      source: jsHeapLimitBytes === null ? "unavailable" : "performance.memory.jsHeapSizeLimit",
      note: "JavaScript heap limit is not total physical RAM."
    },
    confidence: {
      physicalMemory: memoryGB === null ? "unavailable" : "low",
      processorCount: logicalProcessors === null ? "unavailable" : "limited"
    },
    limitations: [
      "Browsers may omit, reduce, or round deviceMemory and hardwareConcurrency values.",
      "deviceMemory is a coarse estimate and is not a live free-memory measurement.",
      "hardwareConcurrency reports logical processor hints, not CPU model, speed, or available performance cores.",
      "This browser API does not expose trustworthy total RAM, currently free RAM, CPU model, or sustained performance.",
      "Native platform adapters must provide verified device-specific measurements before resource-based workload tuning."
    ]
  });
}

export function resourceSummary(info) {
  const memory = info.memory.approximateDeviceMemoryGB === null
    ? "RAM estimate unavailable"
    : "About " + info.memory.approximateDeviceMemoryGB + " GB device memory (browser estimate)";
  const cpu = info.cpu.logicalProcessorCount === null
    ? "CPU count unavailable"
    : info.cpu.logicalProcessorCount + " logical processors (browser hint)";
  return memory + " · " + cpu;
}
