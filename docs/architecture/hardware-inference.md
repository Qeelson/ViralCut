# Hardware-accelerated local transcription

Phase 5, Step 38

## Purpose

Add an optional hardware execution path for local speech inference while retaining CPU as the compatibility baseline. The shared orchestration layer does not assume that a device has a usable GPU or NPU merely because a browser exposes WebGPU or a platform reports an accelerator.

## Provider model

Supported provider identifiers are `webgpu`, `native-gpu`, `native-npu`, and `cpu`. A platform adapter supplies a live capability report containing:

- `localProcessing: true` and no network requirement.
- Providers actually implemented and validated by that adapter.
- Model-specific provider compatibility.
- Explicit validation status for each provider and for CPU.
- Any required model format, quantization, precision, and memory constraints.

Provider selection requires both a provider capability and a model-specific compatibility declaration. A generic GPU presence check is not enough. The model descriptor must include a measured `estimatedPeakMemoryBytes`; the current available-memory budget must cover it. Missing or stale resource information must not be interpreted as unlimited memory.

## Selection and fallback

`resolveInferenceProvider` supports an explicit provider request or `auto`. Auto prefers a validated NPU, then native GPU, then WebGPU, and finally a validated CPU path. CPU remains the baseline. If an accelerated provider fails during session initialization, CPU fallback is allowed only when configured and when the capability report confirms CPU support for the same model.

Once any chunk has started, a provider failure stops the stage. The system must checkpoint completed chunks and resume deliberately; it must not silently switch providers mid-transcript, which could duplicate or alter already-produced segments.

## Runtime adapter boundary

Each provider adapter implements `initialize`, `transcribeChunk`, and optional `release`. The adapter receives the already-loaded local model handle and local audio artifact references. It must not upload audio or model data, require network access, or silently use a hosted service. The adapter is responsible for native API integration, tensor conversion, precision handling, thread/queue limits, cancellation behavior, and provider-specific errors.

## Resource and quality safeguards

- Run one chunk at a time in this first implementation to bound memory and heat.
- Check current memory budget before initializing the provider.
- Keep CPU available for devices without validated acceleration.
- Do not infer speed or quality from GPU/NPU presence; benchmark actual model/device combinations in later performance work.
- Release provider sessions after the stage, including on failure.
- Keep timestamps on the source timeline and enforce transcript output limits.

## Current implementation boundary

`assets/js/hardware-inference.js` implements provider negotiation and bounded orchestration against injected adapters. It does not bundle WebGPU kernels, ONNX Runtime, whisper.cpp GPU builds, Core ML, NNAPI, DirectML, Vulkan, or any other native/GPU engine. No GPU/NPU inference is operational until a concrete adapter is integrated, tested on physical devices, and marked validated in its capability report.

## Acceptance criteria

1. Provider selection requires live capabilities, model-specific support, explicit validation, and a sufficient memory budget.
2. CPU remains available as a validated fallback.
3. Hardware initialization failure may fall back before processing begins, if enabled.
4. A chunk-stage failure never triggers an unannounced mid-run provider switch.
5. Chunks remain sequential, bounded, cancellable, and timestamp-normalized.
6. Provider sessions are released and no cloud/network path is permitted.