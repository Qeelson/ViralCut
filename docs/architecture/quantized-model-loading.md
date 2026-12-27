# Quantized local model loading

Phase 5, Step 36

## Goal

Load a selected quantized speech model from device-managed local storage into a compatible on-device inference runtime. The loader is shared across platforms; native/browser-specific runtimes implement the adapter interface.

## Model descriptor

Every model entry must declare:

- Stable model ID and version.
- Local artifact reference.
- Runtime model format and quantization identifier.
- Exact file size and SHA-256 checksum.
- Supported tasks.
- Estimated peak memory required during loading and inference.

The loader deliberately does not guess model file sizes or memory requirements. Those values must come from the model build/release manifest and be validated for the target runtime.

## Loading sequence

1. Receive a model descriptor and a current resource budget from the platform.
2. Ask the local runtime adapter for its supported formats, quantizations, tasks, and local-execution capabilities.
3. Reject unsupported combinations or a model whose estimated peak memory exceeds the supplied budget.
4. Read the exact artifact reference from the local artifact store.
5. Check byte length and verify the SHA-256 checksum.
6. Pass the verified bytes to the compatible local runtime adapter.
7. Return a model handle with an explicit unload operation.
8. Release the runtime handle when the job completes, pauses, or the application needs memory.

No network fallback is permitted. A missing model is a local installation state, not permission to call a hosted inference API.

## Quantization and device limits

Quantization reduces model storage and often lowers memory use, but actual peak memory depends on the runtime, model architecture, context, and execution provider. The descriptor's memory estimate must be measured for the packaged model/runtime combination.

The loader requires a current memory budget and an explicit device policy decision. It does not infer that a device is capable merely because it reports a large logical memory or CPU count. Device-profile data is advisory until runtime measurements validate it.

## Runtime adapter contract

The adapter exposes:

- `getCapabilities()`: local-processing flag, supported model formats, quantizations, and tasks.
- `loadModel({ model, bytes, signal })`: load verified bytes into the local inference runtime and return an opaque handle.
- `unloadModel(handle)`: release runtime resources.

The adapter must not upload model bytes, require network access, or retain unnecessary copies. It should honor cancellation and report clear errors for unsupported formats, allocation failures, and corrupt artifacts.

## Security and integrity

The loader requires an injected SHA-256 integrity verifier. A checksum detects accidental corruption or mismatch with the trusted manifest; it does not prove that a model is safe or that its publisher is trustworthy. Model manifests and checksums must come from a reviewed source before release.

## Not implemented by this step

- Model downloads, resumable downloads, and cache installation UI.
- A concrete whisper.cpp, ONNX, or other inference runtime.
- CPU inference or hardware acceleration.
- Automatic model selection or benchmark-based memory estimates.
- Actual speech recognition.

Those remain separate roadmap steps. This change provides the shared loading boundary and enforces local-only compatibility and integrity checks.

## Acceptance criteria

1. Only declared quantized models with stable IDs, versions, sizes, and checksums can be loaded.
2. Runtime format, quantization, task, and local-only capabilities are checked first.
3. Loading is rejected when the model exceeds the supplied memory budget.
4. Model bytes come from the local artifact store and must pass size and checksum verification.
5. Cancellation is checked before and between expensive loading stages.
6. The runtime returns an explicit handle that can be unloaded.
7. No cloud or network fallback exists.
