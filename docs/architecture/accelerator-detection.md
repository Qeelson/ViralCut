# GPU and NPU capability detection

**Phase 3, Step 20**

ViralCut now performs a conservative browser capability check through `assets/js/accelerator-detection.js`.

## Signals collected

- WebGPU: checks whether `navigator.gpu.requestAdapter()` returns an adapter. Adapter features are recorded, but hardware identity is not inferred.
- WebGL 2 and WebGL: checks whether a graphics context can be created.
- Native capability hook: accepts a future validated `window.__VIRALCUT_NATIVE_CAPABILITIES__` report for GPU/NPU fields. No native provider is implemented by this step.
- CPU fallback: explicitly remains the baseline when acceleration is absent or unusable.

## What this does not claim

WebGPU/WebGL can be backed by hardware or software. Browser APIs do not reliably expose the physical GPU model, dedicated VRAM, compute throughput, or NPU. A missing WebGPU adapter does not prove that a device has no GPU. An unknown NPU result is intentional, not a failure.

This is capability detection only. It does not benchmark, load models, or run inference. Native adapters must later report and validate accelerator capabilities separately on Android, Windows, macOS, and Linux.

## Acceptance checks

1. Runs when WebGPU is missing.
2. Handles a null adapter and request errors.
3. Checks WebGL 2/WebGL without assuming they are hardware-backed.
4. Reports NPU as unknown unless a native capability provider supplies it.
5. Keeps CPU fallback available in every result.
6. Does not expose or infer a GPU model from privacy-restricted adapter information.
