# ViralCut performance profile benchmarking

Phase 12, Step 118

The local benchmark harness compares the existing Low-resource, Balanced, and High-performance profiles against an injected, representative workload adapter.

## Measurement contract

- Executes profiles sequentially with bounded warm-up and measurement counts.
- Uses a monotonic clock for elapsed-time measurements.
- Records p50/p95 duration and optional peak-memory and thermal observations.
- Stops on cancellation or critical thermal state.
- Marks partial runs as inconclusive rather than ranking incomplete measurements.
- Returns the fastest fully measured profile as an advisory result only.

## Host adapter requirements

The adapter must use a small, reproducible, local-only workload that represents the actual device pipeline. It must not overwrite user output, require network access, or leave benchmark allocations resident. Supply native peak-memory and thermal observations only when measured by platform APIs. Use the same source sample and settings when comparing profiles.

## Limitations

This harness does not run automatically, change the user's selected profile, persist device fingerprints, or claim a universal winner. Results are device-, media-, model-, and runtime-specific. Native adapters and representative-device runs are still required before publishing performance claims.
