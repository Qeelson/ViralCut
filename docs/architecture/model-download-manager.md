# ViralCut model download and installation manager

Phase 5, Step 37

## Purpose

Define a safe installation coordinator for user-approved local speech models. Downloads are staged privately, checked against pinned metadata, and only then atomically promoted into the managed model store. Interrupted downloads can resume from a validated local checkpoint.

This step implements the shared request, validation, checkpoint, and adapter-coordination contract. It does not add a browser downloader or native filesystem/network adapter. No model is currently installable from the app.

## Approval and storage preflight

`createModelDownloadRequest()` refuses to create a request unless:
- The model manifest passes the existing strict validator, including exact byte size, SHA-256, pinned version, HTTPS URL, declared task/language, and separate weight/runtime licences.
- The caller explicitly confirms `userApproved: true`.
- A current local free-space estimate is supplied.
- Free space covers the full model plus a configurable safety reserve (64 MiB by default).
- A stable request ID is provided.

The current Whisper Base catalogue entry intentionally fails this gate: it is still a candidate, has approximate rather than exact size metadata, and is not marked verified. This prevents an unreviewed catalogue card from being downloaded accidentally.

## Native store adapter requirements

A platform adapter must report local-only storage, streaming writes, resumable downloads, SHA-256 verification, atomic promotion, partial-file cleanup, and current free bytes. The shared coordinator refuses adapters missing any required capability.

Required adapter methods:

- `downloadToStaging({ request, checkpoint, signal, onProgress })`: download only from the pinned HTTPS source, stream into a private partial file, enforce the expected maximum byte count, and report monotonic progress. It must support HTTP range/validator handling when resuming and restart safely if the remote validator changes.
- `verifyStagedFile({ request, download, signal })`: re-read the complete staged file, verify exact size and SHA-256 over the actual bytes, and return a local staging reference.
- `promoteStagedFile({ request, staged, signal })`: atomically move/rename the verified file into the model store and return the installed identity.
- `discardStagedFile({ request, staged })`: remove an invalid staged file without touching any previously installed model.

The adapter must validate the pinned host/URL and handle redirects without silently switching to an untrusted origin. TLS/HTTPS is mandatory. Downloaded model data is untrusted until checksum verification succeeds.

## Lifecycle and recovery

1. Await explicit approval.
2. Query free storage and reserve the model plus safety margin.
3. Create a private staging entry; never expose it to inference.
4. Stream download with progress and cancellation.
5. Persist a checkpoint with request/model identity, byte offset, local partial reference, and HTTP validator when available.
6. On resume, revalidate every checkpoint identity field. Use range requests only when the server validator and partial offset are consistent; otherwise discard/restart the partial transfer.
7. Verify exact byte count and SHA-256 from the staged bytes.
8. Atomically promote the verified file.
9. Confirm the installed model identity, version, size, and checksum before reporting success.

A failed or interrupted transfer must not overwrite a working installed model. Invalid checksum/size results are discarded. Cancellation must not leave a visible partial model. The coordinator retains interrupted partial data only when it can be safely resumed under the same pinned request.

## Progress and privacy

Progress is byte-based and bounded by the exact expected size. UI can display percentage, received bytes, and transfer state without loading the entire model into JavaScript memory. Download is the only network stage. Model inference and subsequent transcription remain local and do not require network access.

## Current implementation boundary

`assets/js/model-download-manager.js` provides:
- Explicit-approval request creation and storage preflight.
- Native store capability validation.
- Monotonic progress validation.
- Staged-file size and checksum validation.
- Checkpoint creation and resume validation.
- An adapter-driven install coordinator with verification before atomic promotion.

No native adapter is connected, no download is started, and no model is installed by this step. The catalogue's Whisper Base candidate remains disabled until exact file-size metadata, licensing review, and device/runtime validation are complete.
