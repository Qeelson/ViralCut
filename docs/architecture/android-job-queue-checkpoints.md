# Android durable transcription queue and checkpoints

Phase 5, Step 43

## Storage implementation

`AndroidTranscriptionJobStore` uses a private SQLite database named `viralcut-transcription-jobs.db`. It persists job identity, state, timestamps, attempt count, host-owned JSON metadata, and one latest checkpoint per job.

Supported states are queued, running, paused, completed, failed, and cancelled. The store provides:

- idempotent enqueue by stable job ID;
- bounded queue listing and job lookup;
- atomic claim from queued/paused to running;
- monotonic attempt counting;
- atomic checkpoint upsert plus job-state update in one SQLite transaction;
- checkpoint retrieval;
- recovery of jobs left in running state after process death by marking them paused;
- explicit state updates.

The database enables foreign-key enforcement and write-ahead logging. Checkpoint replacement is transactional, so the job cannot be marked paused/completed with a partially written checkpoint row.

## Checkpoint contract

The host must checkpoint only at safe boundaries, normally after a complete audio chunk has been transcribed and its transcript artifact has been durably written. The checkpoint payload should contain opaque local artifact references, model ID/version and checksum, source timeline mapping, completed chunk IDs, next chunk sequence, and any deduplication state needed for overlapping audio chunks.

Do not store media bytes, raw filesystem paths, access tokens, or transcript content in notification text. Keep payload metadata minimal and version it at the host layer. A checkpoint's completedUnits/totalUnits values are validated; the host remains responsible for verifying referenced artifacts before resume.

## Worker integration

`AndroidTranscriptionService` now calls `AndroidTranscriptionJobHost.recoverInterruptedJobs()` on its worker thread before invoking the requested job. The host should implement this method by calling `AndroidTranscriptionJobStore.recoverInterruptedJobs()`.

For a new or resumed job, the host must call `claimJob(jobId)` and proceed only if it receives the claimed job. It should load `getCheckpoint(jobId)`, validate the referenced artifacts and pinned model, then resume at the next uncompleted chunk. On each safe boundary call `saveCheckpoint(..., nextStatus = running)`; when pausing/cancelling use paused; use completed only after final transcript validation and durable artifact commit.

The service module does not yet provide the concrete Application host, media artifact store, transcript artifact writer, or automatic queue scheduler. Those remain host integration work.

## Recovery guarantees and limits

SQLite persistence survives ordinary process death and app process recreation. It does not protect against app data clearing/uninstall, storage corruption, or a source file whose external document permission has been revoked. The host must validate source availability and request re-selection if access is lost.

The store recovers running jobs to paused, but it does not automatically restart them. The app must show recoverable jobs and let the user resume, then start the foreground service from a permitted user-visible action. Android force-stop and device shutdown still stop active execution.

## Validation required

Run Android unit/instrumentation tests for idempotent enqueue, claim contention, attempt increments, transactional checkpoint/state updates, process-death recovery, corrupt payload rejection, and checkpoint artifact validation. Compile and test with the actual host app and Android SDK/NDK. No Android build or device test is claimed by this source change.
