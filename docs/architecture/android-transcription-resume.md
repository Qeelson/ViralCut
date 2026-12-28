# Android transcription resume and cancellation

Phase 5, Step 44

## Chunk-level commit rule

A transcription chunk is considered complete only after all of these steps succeed:

1. Native inference returns a completed result and cancellation has not been requested.
2. The host validates segment timestamps against that source chunk.
3. The host writes the transcript artifact to its private local artifact store.
4. The artifact is flushed and registered, yielding an opaque stable reference.
5. The host calls `AndroidTranscriptionResumeCoordinator.commitCompletedChunk()`.

Only then is the chunk checkpoint advanced. A crash before step 5 may cause that one chunk to be repeated, but cannot cause a missing transcript to be treated as completed. A crash after step 5 resumes after that chunk.

## Resume validation

The checkpoint records:
- checkpoint schema version;
- last completed chunk index and next chunk index;
- the ordered inventory of all committed transcript artifact references;
- a source fingerprint;
- exact model ID, version and SHA-256.

Before resuming, `buildResumePoint()` requires the same source fingerprint, model identity and checksum, same total chunk count, sequential chunk inventory, and successful validation of every committed transcript artifact through the host callback. Any mismatch fails closed instead of silently reusing stale output.

The next chunk is `completedChunkIndex + 1`. A fully completed chunk plan returns `complete = true`. The host should then validate and assemble the already committed artifacts rather than run inference again.

## Cancellation

`AndroidWhisperRuntime.beginJob()` resets cancellation once at the start of a new logical job. Cancellation is no longer reset between chunks. `requestAbort()` signals the native whisper.cpp abort callback and leaves the cancellation flag set for the remainder of that job.

The host should:
- check cancellation before loading and before every chunk;
- call `requestAbort()` when the service signals cancellation;
- never commit a partial or aborted native result;
- wait for native inference to return to a safe boundary on the worker thread;
- preserve the last fully committed chunk;
- call `markPausedAfterSafeBoundary()` and release the model;
- resume later from the next uncommitted chunk.

The coordinator's cancellation flag is thread-safe and its request method performs no disk I/O. Checkpoint persistence happens on the worker thread after the native call returns.

## Duplicate and regression protection

The store rejects skipped chunk indexes, backwards movement, and replacement of a previously committed chunk by a different artifact. The checkpoint maintains the complete ordered artifact reference list and validates all entries before returning a resume point.

## Remaining host integration

The concrete `AndroidTranscriptionJobHost` still needs to orchestrate the source audio chunks, invoke `beginJob()`, connect service cancellation to `requestAbort()` and the coordinator flag, write transcript artifacts, call chunk commits, assemble final transcript output, and mark the job completed only after final validation. The helper classes establish the persistence and resume rules; they do not pretend this host is already connected.

## Validation still required

Compile with the Android SDK/NDK and test process death before/after artifact commit, missing/corrupt transcript artifacts, changed source fingerprint, changed model checksum, changed chunk count, duplicate commit, skipped chunk, cancellation during inference, cancellation between chunks, and resume after cancellation. No physical-device test is claimed.
