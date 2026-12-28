# Job cancellation

Phase 11, Step 108.

ViralCut now has explicit cancellation paths for local queued jobs and cooperative cancellation of active desktop workers.

## Browser queue

The processing dashboard exposes **Cancel queued job** when the latest saved job is still `queued`. The browser bridge changes its status to `cancelled`, records a timestamp and history event, and explains that no media processing had started. The control is hidden for any other status. GitHub Pages currently stores job requests only; it does not run a media worker.

## Desktop job store

`DesktopRenderJobStore::cancel_queued_or_paused` cancels queued or paused jobs directly. It refuses to change a running job, and it refuses completed, failed, or already-cancelled jobs. Existing checkpoints and committed output references are retained.

## Active desktop worker

`DesktopWorkerHandle::request_cancel` sets the cooperative cancellation token and emits a `CancelRequested` event. The renderer must poll the token at safe work boundaries. It must stop writing the current uncommitted unit, flush or discard that unit safely, persist the latest checkpoint, and then exit. It must not force-kill a worker thread or delete already committed outputs.

`DesktopRenderResumeCoordinator::cancel_at_boundary` validates the session work-unit range and all committed artifact references before persisting the checkpoint with terminal `Cancelled` status. The job store's checkpoint writer already accepts this terminal status.

## Platform integration boundary

A native host must connect the cancel button/action to the active worker handle and coordinator. Android's foreground service must receive the same cancellation intent, stop at a safe boundary, persist its durable checkpoint, and update its notification. The browser-only queue button cannot cancel a native worker. Cancellation is cooperative, not instantaneous; force-stop, device shutdown, or OS process termination may interrupt it before the cancellation checkpoint is committed. Recovery must then use the last durable checkpoint.

## Tests

Added Rust unit tests cover direct queued/paused cancellation, rejection of direct cancellation while running, explicit worker cancellation events, and preservation of committed outputs after a checkpointed cancellation. Tests have been added but not executed.
