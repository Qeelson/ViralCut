# Resource-aware render scheduling

Phase 8, Step 75.

## API

- `createRenderResourcePolicy({ processingMode, telemetry, workload, platform })` creates a conservative render admission and throttle policy.
- `evaluateRenderResourceCheckpoint({ policy, telemetry, workload, timestampMs })` re-evaluates resource pressure during a job and returns continue, throttle, or pause-at-safe-boundary.
- `validateRenderResourcePolicy(policy)` rejects unsafe concurrency or execution settings.

## Signals

The policy can use native runtime measurements for currently available memory, free storage, thermal state, battery state, and background execution support. Workload estimates include peak memory, output storage, source dimensions, source bitrate, and expected duration.

Missing measurements are explicitly marked unknown. Browser `deviceMemory`, logical processor count, and origin storage quota are not live free-memory, CPU-speed, or device-wide free-storage measurements and must not be substituted.

## Scheduling rules

- Render concurrency and in-flight decoded frames remain one.
- Memory reserve and output-storage reserve are required.
- Serious thermal pressure triggers throttling; critical thermal or battery state triggers a safe-boundary pause.
- Very high-resolution or high-bitrate sources receive conservative limits.
- Screen-off work requires a confirmed native background worker.
- The policy never silently changes export resolution. A resolution change requires user approval.
- Resource telemetry must be rechecked before expensive stages and throughout long jobs.

## Limits

This module produces policy decisions only. It does not read platform sensors, reserve memory or storage, change encoder settings, pause a codec, or schedule work. Native Android and desktop hosts must supply trustworthy telemetry and enforce decisions. If telemetry is missing, the host must use conservative limits and perform a storage preflight; it must not infer safety from browser hints.

## File

`assets/js/render-resource-policy.js`
