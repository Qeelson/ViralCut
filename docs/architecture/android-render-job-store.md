# Android render job store and checkpoints

Phase 9, Step 81.

## Storage design

`AndroidRenderJobStore` uses a dedicated app-private SQLite database named `viralcut-render-jobs.db`. It is separate from `AndroidTranscriptionJobStore`: transcription chunk progress and render work-unit progress are not interchangeable.

The store provides:

- Idempotent enqueue keyed by job ID, requiring stable `sourceFingerprint` and `renderPlanFingerprint` values.
- Atomic claim of queued or paused jobs, with an attempt counter to prevent two workers claiming the same job.
- A durable checkpoint table containing stage, completed/total work units, timestamp and host-owned JSON metadata.
- Transactional checkpoint and status updates, monotonic progress checks, and immutable source/plan identity checks.
- Resume validation against the expected source fingerprint, render-plan fingerprint, total work-unit count and every committed output artifact reference.
- Atomic completion with a non-empty, unique list of verified app-managed output references.
- Recovery of interrupted running jobs to paused. No automatic restart is performed.

## Host responsibilities

The Android Application implementing `AndroidRenderJobHost` must use this store to enqueue, claim, checkpoint, recover and complete jobs. It must create durable artifacts before checkpointing references, validate those artifacts before resume, and call `completeWithOutputs` only after checking that the final MP4 outputs are present and valid. Keep filesystem paths and media bytes out of JSON; store opaque app-managed artifact references only.

The render pipeline must checkpoint only at safe boundaries. An encoder's in-progress partial MP4 is not a completed output and must not be listed as a committed output artifact.

## Limits and validation status

The store is implementation groundwork, not yet wired into `AndroidRenderProcessingService`. Database migrations beyond version 1, artifact-store adapters, job-host integration, crash-injection tests, Android builds and Pixel 6 Pro tests remain outstanding. Interrupted jobs are recoverable only when their source, render plan and committed artifacts still validate.
