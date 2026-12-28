# Desktop background render worker

Phase 9, Step 85.

## Added

`desktop/renderer/src/background_worker.rs` adds a dependency-free Rust worker that runs a local job closure on a dedicated OS thread, separate from the desktop UI event loop.

The worker provides:
- validated stable job IDs;
- starting, running, pause-requested, completed, failed and cancelled events;
- structured progress events with optional completed/total work-unit counts;
- an atomic cooperative-cancellation token;
- a join handle for orderly worker shutdown.

The module is exported from the existing desktop renderer crate. The worker is generic and can run the local FFmpeg renderer or other CPU/media tasks. The closure must poll its cancellation token between safe work units, flush/close active outputs, and persist a durable checkpoint before returning.

## Minimized-app behavior

Because work runs on an independent native thread, minimizing or hiding the desktop window does not by itself stop the worker. The worker continues while the application process remains alive and the operating system continues scheduling it.

This is not an OS service or daemon. It does not promise continuation after the user exits the application, process crash, OS shutdown, power loss, or system sleep. Later steps add durable job state, recovery and platform-specific lifecycle integration.

## Host integration still required

The desktop application host must:
1. retain the worker handle for each active job;
2. forward worker events to the shared job/UI state;
3. connect the cancellation token to the FFmpeg child process and renderer safe-boundary logic;
4. persist job/checkpoint state in the local job store;
5. verify outputs before publishing them;
6. prevent duplicate workers for the same job ID.

This module does not yet spawn FFmpeg itself, persist jobs, auto-resume work, or provide tray/service integration.

## Verification limits

Source-level tests cover invalid IDs, worker completion events and cooperative cancellation. They are committed but have not been executed in this environment. No Rust build, Windows/macOS/Linux runtime test, minimized-window test or long-render test is claimed.
