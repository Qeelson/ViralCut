# AI model memory optimization

Phase 12, Step 111

## Goal

Admit local AI models only when a conservative memory budget leaves room for the operating system, the application, and runtime overhead. Avoid concurrent resident models and make model release an explicit job-lifecycle responsibility.

## Implementation

- `planModelMemory()` compares the model manifest's measured/estimated peak memory with current available memory after a reserve.
- The default reserve is the larger of 20% of currently available memory or 128 MiB. A platform can request a larger explicit reserve.
- A model is rejected when its estimated peak exceeds the usable budget. The policy never guesses missing model memory values.
- The plan recommends one resident model and one inference operation at a time on constrained devices.
- `createModelMemoryLifecycle()` prevents switching to a different resident model until the current model lease is released.
- The existing quantized loader now uses this admission plan before reading model bytes and returns the memory plan with the loaded handle.

## Runtime integration requirements

Native/browser inference adapters must measure peak resident memory for each exact model, runtime, provider, and context configuration; report current available memory; avoid unnecessary copies of model bytes; release sessions and model handles when a job finishes, pauses, or is cancelled; and reduce context/batch sizes when the runtime exposes those controls.

The shared policy does not claim that JavaScript or Rust can force garbage collection or accurately observe total process memory on every platform. A successful admission is not a guarantee against later OS memory pressure.

## Not included

- Changing model weights or quantization.
- A concrete model runtime or memory telemetry adapter.
- Dynamic context/window tuning inside Whisper or another inference engine.
- Device benchmarks or measured memory claims.

## Acceptance criteria

1. Unknown or invalid memory estimates are rejected.
2. A configurable safety reserve is retained before model admission.
3. Models exceeding the usable budget are rejected before artifact reads.
4. The policy limits the recommended resident model count and inference concurrency to one.
5. A second different model cannot acquire a lifecycle lease until the first is released.
6. No cloud inference or network fallback is introduced.

Tests are included in source but were not run, as agreed.
