# Desktop render resume and recovery coordinator

Phase 9, Step 87.

## Added

`desktop/renderer/src/resume_coordinator.rs` provides `DesktopRenderResumeCoordinator`, exported by the desktop renderer crate.

The coordinator performs the recovery sequence:
1. Claim a queued or paused job so another worker cannot claim it through the same store.
2. Compare the saved source fingerprint, render-plan fingerprint and total work-unit count with the current request.
3. Validate every previously committed opaque artifact reference through a host-supplied validator.
4. Return a resume session containing the next work-unit index and immutable total work-unit count.
5. Commit each new safe boundary only after the host validates all artifact references.
6. Pause only after the host has stopped writing the current work unit and committed its checkpoint.
7. Complete only when every planned unit is checkpointed and final outputs pass host validation.

If resume validation fails after claim, the coordinator persists the job as failed rather than leaving it marked running. The host can inspect the reason returned by the failed operation and let the user requeue a fresh job with a new identity.

## Host contract

The renderer must:
- start at `session.resume_point.next_unit`, never at zero when a valid checkpoint exists;
- use `session.total_units` for every checkpoint in that session;
- flush and close each partial artifact before referencing it in a checkpoint;
- supply artifact IDs only after validating their durable contents;
- stop at a safe work-unit boundary before calling `pause_at_boundary`;
- call `complete` only after the final MP4 outputs have been probed and verified.

The coordinator does not itself run FFmpeg, inspect media streams, compute fingerprints, or manage artifact files. It is not yet wired to the desktop worker or UI queue.

## Recovery behavior and limits

Interrupted running jobs are first changed to paused by the store's startup recovery method. They are not restarted automatically. The user or host scheduler must explicitly prepare a job to resume.

The store currently serializes operations within one process only. The host must prevent a second process from opening the same job directory until cross-process locking is implemented. File replacement durability, crash injection, disk-full behavior, Rust tests, builds and Windows/macOS/Linux runtime verification remain outstanding.
