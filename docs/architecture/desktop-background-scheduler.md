# Cross-platform background scheduler

Phase 9, Step 88.

## Added

`desktop/renderer/src/background_scheduler.rs` adds a platform-independent desktop scheduling policy, exported by the renderer crate.

The scheduler:
- calculates a conservative concurrent-job limit from configured capacity, logical CPU count and available memory;
- recommends worker-thread allocation per job;
- throttles work on battery saver or constrained power/thermal conditions;
- requests a safe-boundary pause during critical thermal conditions;
- defers new work while the system is asleep;
- returns queued and paused jobs in stable FIFO order.

The policy consumes resource observations from the desktop host. It does not call platform APIs itself, start workers, change FFmpeg settings, or override operating-system power management.

## Cross-platform contract

Windows, macOS and Linux hosts should map their native power, thermal, memory, CPU and sleep observations into `DesktopResourceSnapshot`. They then apply the returned concurrency and worker-thread limits to the process-lifetime worker pool.

Android remains governed by its foreground media-processing service and Android-specific battery/thermal policy. The same job identities and checkpoint concepts remain shared, but the operating-system adapters are intentionally platform-specific.

## Safety and limitations

A critical thermal decision is a request to pause at a safe render boundary, not an instruction to terminate FFmpeg mid-write. The host must wait for the worker to flush/checkpoint before changing the durable job state.

The scheduler is a policy foundation, not a completed worker-pool integration. No OS resource adapters, live queue dispatch, FFmpeg thread tuning, Rust build, unit-test execution, or Windows/macOS/Linux runtime tests are claimed. CPU and memory estimates are conservative heuristics and must be tuned using real-device measurements.
