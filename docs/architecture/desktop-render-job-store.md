# Desktop render job queue and durable checkpoints

Phase 9, Step 86.

## Added

`desktop/renderer/src/job_store.rs` implements a dependency-free local job store for the desktop renderer. It is exported as `viralcut_desktop_renderer::job_store`.

The store provides:
- idempotent enqueue by stable job ID, source fingerprint and render-plan fingerprint;
- ordered job listing and lookup;
- single-process atomic claim of queued or paused jobs;
- attempt counting;
- durable work-unit checkpoints with monotonic progress and immutable committed-artifact history;
- resume validation against source identity, render-plan identity, total work-unit count and a host-supplied artifact validator;
- completion only with a non-empty, unique list of host-verified output artifact references;
- recovery of interrupted running jobs to paused, without automatic restart.

Each record is stored in a separate versioned text file under an app-private directory supplied by the desktop host. Opaque string fields are hex-encoded, and writes use a temporary file, file sync and rename. Media bytes and absolute filesystem paths are not stored in job records.

## Host integration

The desktop application host must:
1. choose the correct private application-data directory;
2. call `recover_interrupted` on startup before offering resume;
3. retain one store instance and serialize access through it;
4. claim jobs before starting workers;
5. write a checkpoint only after the current render unit and referenced artifact are durable;
6. validate every committed artifact before resuming;
7. call `complete` only after probing and verifying the final outputs.

The worker and job store are separate modules. Step 86 does not yet wire the worker to this store or to the FFmpeg child process.

## Concurrency and platform limits

The in-process mutex prevents conflicting operations through one store instance. This is not a cross-process lock; the desktop host must ensure one application process owns a given job-store directory.

The current implementation uses Rust filesystem rename for record replacement. Replacement semantics and crash durability must be validated on each target filesystem, especially Windows, before release. The source includes tests for persistence/reopen, single-claim behavior and interrupted-job recovery, but those tests have not been run in this environment.

No Rust build, Windows/macOS/Linux runtime test, crash-injection test, disk-full test or end-to-end render/resume test is claimed.
