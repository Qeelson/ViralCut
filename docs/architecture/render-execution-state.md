# Render progress, checkpoints, and cancellation

Phase 8, Step 74.

## API

- `createRenderExecutionState(renderJobPlan)` initializes per-clip execution state from the validated Step 67 render plan.
- `applyRenderProgressEvent(state, event)` applies ordered, idempotent progress and lifecycle events.
- `requestRenderCancellation(state)` records cancellation intent and cancels work that has not started.
- `createRenderCheckpoint(state)` produces a serializable checkpoint envelope.
- `validateRenderCheckpoint(checkpoint, renderJobPlan)` verifies the checkpoint against the original plan and source identity.
- `recoverRenderExecutionState(checkpoint, renderJobPlan)` converts interrupted running work to paused work so the adapter can resume at a safe boundary.

## Progress model

A render item reports stages: preparing, decoding, compositing, encoding, muxing, verifying, and publishing. The adapter supplies monotonically increasing event sequence numbers, timestamps, and stable work-unit totals. Progress is measured against adapter-defined units; it is not a wall-clock estimate.

Only one clip may be active at a time. Completed clips retain verified artifact references and checksums. A completion event is rejected unless all reported work units are complete and the adapter confirms artifact verification.

## Cancellation and recovery

Cancellation is cooperative. The request prevents new work from starting, marks pending clips cancelled, and waits for the active native adapter to reach a safe point before acknowledging cancellation. The adapter must stop safely between bounded decode/encode tasks and must never publish partial output.

A checkpoint should be persisted after accepted progress events and at safe boundaries by the platform host. On recovery, a previously running item becomes paused and must resume from a verified checkpoint, not from an assumed in-memory encoder state. Completed outputs are retained and must not be overwritten.

## Limits

This module contains pure state transitions and checkpoint validation only. It does not persist checkpoints, execute rendering, interrupt a codec, or guarantee recovery after force-stop, power loss, or OS termination. Android and desktop hosts must provide durable storage and platform-specific safe interruption. Runtime and device testing remain outstanding.

## File

`assets/js/render-execution-state.js`
