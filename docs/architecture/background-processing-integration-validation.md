# Background processing integration validation

Phase 9, Step 90.

## Added

`desktop/renderer/tests/background_processing.rs` adds integration tests spanning the desktop scheduler, settings model, durable job store, resume coordinator and process-lifetime worker.

The test suite covers:
1. A queued job passing scheduling policy, starting, checkpointing, being recovered after simulated interruption, resuming from its saved work-unit index, and completing with validated output references.
2. Deferral while the system is asleep and safe-boundary pause under critical thermal conditions.
3. Worker execution on its dedicated thread and delivery of a terminal completion event.

Run the tests from the repository root with:

```sh
cargo test --manifest-path desktop/renderer/Cargo.toml
```

## Integration defect found and fixed

Reviewing the worker during integration uncovered an ownership error: the worker thread moved the event sender that the handle also needed for later pause notifications. The worker now receives its own cloned sender, leaving the handle's sender available. This corrects the sender ownership design; it has not yet been confirmed by a Rust compiler in this environment.

## Remaining validation

These tests are source additions, not proof that the Rust crate builds or that rendering works end to end. The desktop host still needs to:
- persist user settings and connect auto-start/minimized-window preferences;
- connect the scheduler to actual worker dispatch and resource monitors;
- connect the resume coordinator to FFmpeg process lifecycle and durable media artifacts;
- implement cross-process locking and validate file-replacement durability on Windows;
- test sleep/wake, app exit, OS shutdown, disk-full, crash recovery and long renders on Windows, macOS and Linux.

No FFmpeg render, Rust build, test execution, or device/platform validation is claimed by this step.
