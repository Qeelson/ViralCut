# Phase 12 performance integration contract

Phase 12, Step 121

This closes the performance-optimization phase by defining the shared admission and safe-boundary contract for local Android and desktop processing adapters.

## Unified render admission

`createRenderResourcePolicy()` combines the selected Low, Balanced, or High mode with measured memory, storage, battery, thermal, source-media, and background-execution observations. Unknown telemetry must never be interpreted as extra capacity. The resulting policy remains local-only and serializes render items.

## Mandatory work-unit boundary checks

Before starting a job and at safe work-unit boundaries, the host must:
1. Recheck free memory and ensure the estimated peak plus reserve fits.
2. Recheck free storage against remaining output, temporary workspace, model footprint, and reserve.
3. Recheck thermal and battery state; throttle or pause without changing an active encoder configuration.
4. Confirm background execution support when screen-off processing is requested.
5. Honor cancellation, checkpoint, and resource-release requests before resuming.

The storage checkpoint evaluator is now used by render-resource re-evaluation. A missing storage measurement requests another pre-write check; an insufficient working set pauses safely. A render policy is invalid if its storage-protection contract is missing or weakened.

## Adapter performance obligations

- AI models: one resident model and bounded inference concurrency on constrained devices.
- Audio: bounded PCM blocks, one decoder, incremental writes.
- Video decode: one decoder, at most two retained frames, release non-target frames.
- Rendering: bounded frame chunks, at most two frames in flight, one clip at a time, streaming mux output.
- Acceleration: use only runtime-tested supported backends; preserve CPU fallback and output equivalence.
- Background: suppress previews and speculative work, release temporary buffers, checkpoint and yield.
- Storage: never automatically delete source media or completed exports; user approval is required for cleanup candidates.

## Benchmark and release criteria

The benchmark harness is advisory and local-only. Compare identical representative workloads after warm-up, capture p50/p95 and available memory/thermal observations, and stop on critical thermal conditions. Do not automatically switch the user's mode based on one run. Do not publish performance claims until native-device measurements exist.

## Known limitations

These policies are contracts and scheduling guidance, not codec implementations or operating-system guarantees. Android and desktop adapters still need to consume all policies and provide trustworthy native telemetry. No Pixel 6 Pro or desktop benchmark is claimed by this phase. Browser storage estimates are origin-scoped, not device-wide disk measurements.
