# ViralCut GPU acceleration policy

Phase 12, Step 115

## Selection rules

The shared render workflow now creates a per-clip GPU compositing policy. It considers native GPU, WebGPU, and WebGL candidates only when the host reports the backend available, an explicit compositing self-test passed, the required operation is supported, and the reported GPU memory budget can hold the estimated workload.

If any check is missing or fails, the selected backend is CPU. Browser API presence alone is not treated as proof of usable GPU compute. The policy permits one GPU job at a time, requires thermal rechecks, disallows silent backend changes, and requires output-equivalence checks for accelerated paths.

## Platform integration

Native Android and desktop hosts must supply trustworthy capability and memory reports, implement the selected compositor, handle device/context loss, and preserve a CPU implementation. Android MediaCodec hardware video encoding is a separate capability from GPU compositing and must not be misreported as GPU compute.

## Limits

This change adds admission and fallback policy only. It does not implement GPU shaders, a WebGPU/WebGL compositor, Android GPU compute, desktop GPU filters, or automatic runtime benchmarking. GPU acceleration is not enabled unless a future host passes the explicit self-test and consumes this policy. No speedup is claimed.
