# ViralCut interface-to-engine bridge

Version: 1.0

## Purpose

This bridge connects the browser interface to the shared job contract without pretending that media processing is already implemented. It is the boundary that the future native processing engine will consume.

## Current browser implementation

- `assets/js/job-bridge.js` validates project settings and creates a versioned job record.
- Job records are stored in a separate IndexedDB database named `viralcut-jobs`; the existing `viralcut-local` project database is not upgraded or altered.
- The job stores source metadata and an opaque reference to the local project record. It does not duplicate the video binary or store a temporary object URL as the source.
- The processing dashboard can create a local queued job and read the latest saved job.
- The queued record uses the shared lifecycle and stage identifiers in `processing-job-format.md`.
- The UI explicitly reports that no worker is connected. It does not advance progress or claim that processing has begun.

## Future native worker contract

A platform worker must implement the following operations behind the same shared interface:

1. `capabilities()`: report supported media formats, codecs, model execution, background execution, pause/resume and output formats.
2. `enqueue(jobId)`: accept a validated job and resolve its platform-managed source reference.
3. `getJob(jobId)`: return the canonical job record.
4. `subscribe(jobId, listener)`: deliver versioned job events and progress.
5. `pause(jobId)`, `resume(jobId)`, and `cancel(jobId)`: perform safe lifecycle transitions when supported.
6. `listOutputs(jobId)`: return only verified local output references.

The UI must communicate through a narrow application bridge. Browser code must not call FFmpeg, whisper.cpp, ONNX Runtime, Android services, or operating-system media APIs directly.

## Platform source references

The browser reference in this prototype points to the `source.file` value in the local IndexedDB project record. Native builds must replace this with a durable platform-managed reference, such as an Android content URI persisted with the required access grant or a desktop application-managed file handle/path. Temporary browser object URLs are not durable references.

## Required safeguards

- A queued job is not a running job.
- A worker must explicitly acknowledge a job before the UI changes its status to preparing or running.
- Progress must come from real worker events; never synthesize progress.
- A job cannot complete until every completed clip has been saved and verified.
- A missing model, unsupported codec, insufficient storage or lost source reference must produce a clear error or warning.
- Keep source video, transcripts, model files and outputs on-device.
- A worker must preserve completed clips after a later stage fails.
- Duplicate events must be de-duplicated by event ID.

## Not implemented by this bridge

This browser bridge does not decode or extract audio, transcribe speech, detect highlights, render clips, download models, run in the background, or provide screen-off processing. Those require the shared Rust core and platform-specific native workers described in the application architecture.
