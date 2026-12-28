# Application workspace foundation

## First implementation slice

The initial browser workspace is available under `/app/`. The repository root `index.html` remains the existing Device Lab and is intentionally not replaced.

## Implemented behavior

- Responsive application shell with workspace, video library, and project list.
- Local video selection with browser metadata inspection.
- Video source blobs and project records stored in IndexedDB on the current device and browser profile.
- Project setup for clip count, target duration range, output aspect ratio, and caption preference.
- Local library and project summaries, browser storage estimates, and removal controls.
- Explicit storage quota errors and clear indication that the AI processing engine is not connected.

## Versioned project record

Each prepared project now uses the shared version 1 contract in [`processing-job-v1.schema.json`](processing-job-v1.schema.json), implemented in [`app/job-contract.js`](../../app/job-contract.js). It stores:

- `schemaVersion`: version `1`.
- `id`: stable job identifier.
- `source.localMediaId`: local IndexedDB media record identifier, never a remote URL.
- `source`: filename, byte size, MIME type, and available media metadata.
- `goals`: clip count, duration range in seconds, aspect ratio, and caption preference.
- `status`: `draft` until a worker accepts it.
- `progress`: percentage and current stage.
- `execution`: worker state, platform, worker identifier, and safe error field.
- `outputs`: initially empty, populated only by a future rendering worker.
- `createdAt` and `updatedAt`: ISO timestamps.

The shared schema defines platform-neutral fields and an explicit lifecycle. `app/job-contract.js` validates new records and restricts status transitions. Existing first-slice project records are migrated forward without deleting records whose source video is missing. The native platform adapters still need to implement this same contract.

## Storage and privacy

Source media is stored in browser IndexedDB. It is not uploaded by this workspace. Browser storage can be quota-limited or cleared by the user or browser. Users should keep separate backups of irreplaceable source files. This build does not promise permanent storage, cross-browser synchronization, or screen-off/background processing.

## Not implemented in this slice

- AI transcription or highlight detection.
- Direct audio extraction pipeline.
- Clip rendering, editing, captions, or export.
- Background processing.
- Native Android or desktop host applications.
- Import of a project into a different browser/device.

## Next implementation slice

Connect the project records to the documented shared job schema, then implement a real local media-processing path. Do not mark a prepared project as processing or completed until a worker actually performs the work and reports verified outputs.
