# Shared processing job contract, version 1

## Purpose

The browser workspace and future Android, Windows, macOS, and Linux workers must exchange the same platform-neutral job record. A job describes what to process and its state. It does not contain video bytes, temporary file paths, platform handles, or credentials.

The normative machine-readable shape is `processing-job-v1.schema.json`. The browser implementation in `app/job-contract.js` provides runtime creation, validation, and allowed state transitions.

## Local media references

`source.localMediaId` is an opaque identifier resolved by the current platform's local media adapter. It is not a URL and must not be sent to a server. Each platform stores source bytes in its own local media store. A future project import/export feature must explicitly package media or remap these identifiers.

## State lifecycle

- `draft`: user has saved project goals; no worker has been scheduled.
- `queued`: a local worker has accepted the job.
- `analyzing`: source inspection, audio extraction, transcription, or highlight analysis is running.
- `review`: candidate clips are ready for user review.
- `rendering`: one or more approved outputs are being rendered.
- `completed`: all required outputs have been rendered and verified.
- `failed`: processing stopped with a recorded error.
- `cancelled`: user cancelled the job.

Allowed transitions are enforced by the runtime contract module. Terminal completion is not valid until output records are verified. A prepared draft must never be displayed as processing or complete.

## Execution and progress

`execution.state` describes the worker lifecycle separately from the user-facing job status. `platform` and `workerId` are nullable adapter metadata. `lastError` is nullable and should contain a user-safe diagnostic, not secrets or stack traces. Progress is a percentage and short stage label; workers may update it monotonically within a stage, but retries can reset stage progress.

## Output records

Each output has a stable id, a local URI or path resolved only by its platform, a status, optional media metadata, and an optional SHA-256 digest. Mark output `verified` only after the adapter confirms the file exists, can be read, and matches the recorded metadata/checksum policy.

## Compatibility rules

- Increment `schemaVersion` for breaking structural changes.
- Older clients must reject unknown major schema versions safely and preserve the original record for recovery.
- Keep platform-specific fields in adapter-owned metadata, not in shared job fields.
- Persist updates atomically where supported.
- Never persist source video blobs inside the job record.
- Do not synchronize source media or job data to a hosted processing service.

## Current implementation boundary

The browser workspace now creates and validates version 1 job records in IndexedDB. There is not yet a worker that queues or executes these jobs. The future native adapters must implement the same contract and lifecycle semantics before processing is enabled.
