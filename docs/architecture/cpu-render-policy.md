# ViralCut CPU rendering fallback policy

Phase 12, Step 116

## Policy

Every clip render workflow now receives a bounded CPU fallback policy, whether GPU acceleration is available or not. The policy:
- Reserves memory and limits retained frame buffers.
- Uses one to four worker threads based on the host-reported logical core count and selected processing mode.
- Reserves a core on larger CPUs where possible.
- Divides frame work into bounded row slices and yields between slices.
- Checks cancellation at safe slice boundaries.
- Reuses frame and intermediate buffers, avoiding unnecessary color conversions.
- Allows vectorization only when the runtime supports it.
- Keeps clips serial and preserves frame order and presentation timestamps.

## Host responsibilities

The native renderer must supply a trustworthy logical-core count, enforce the memory/thread limits, implement row-slice scheduling and cooperative cancellation, and use platform SIMD only after capability checks. A failed or unavailable GPU path must dispatch to this CPU policy.

## Limits

This is scheduling guidance, not a CPU pixel-rendering implementation. It does not promise a specific speed, thermal profile, or battery life. Native adapters still need to consume the policy and benchmark representative workloads on entry-level, mid-range, and flagship devices.
