# Android render resume and recovery coordinator

Phase 9, Step 82.

## Added

`AndroidRenderResumeCoordinator` connects the Step 81 render store's claim, resume validation, safe-boundary checkpoint and completion operations into a host-side workflow.

1. Atomically claims a queued or paused render job.
2. Checks the queued source and render-plan fingerprints against the current inputs.
3. Validates the work-unit count and every previously committed artifact before returning a resume point.
4. Commits sequential work units only after the host confirms each new artifact is durable and valid.
5. Records opaque artifact references and the last safe stage in the same durable checkpoint as progress.
6. On cooperative cancellation, retains the last safe checkpoint and changes the job to paused after the renderer has stopped.
7. Allows completion only after all planned units are checkpointed and every final output passes host validation.

If resume validation fails after claim, the coordinator marks the job failed rather than leaving it indefinitely running. The host can present the reason and require the user to review or recreate the job.

## Renderer integration contract

The renderer must define meaningful resumable work units. A completed clip or completed derivative may be a safe unit if its output is fully flushed and registered. A frame inside an unfinished MP4 is not a safe unit. The host must discard or quarantine incomplete temporary outputs and re-render the affected unit from its beginning.

The service cancellation callback should call `requestCancellation()` immediately, then signal the active renderer. The render worker calls `markPausedAfterSafeBoundary()` only after codec/compositor work has unwound and the latest checkpoint is known.

## Limits

This coordinator is not yet wired into `AndroidRenderProcessingService` or a concrete MediaCodec renderer. The app host must supply fingerprints, total work-unit count, artifact validation and durable artifact registration. No automatic restart, Android build, crash-injection test or Pixel 6 Pro test is claimed.
