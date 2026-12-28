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

Each prepared project currently stores:

- `schemaVersion`: project record version.
- `product`: `ViralCut`.
- `mediaId`: local IndexedDB media record identifier.
- `source`: original filename, size, MIME type, and available duration.
- `goals`: clip count, duration range in seconds, aspect ratio, and caption preference.
- `status`: `prepared`.
- `progress`: zero until a real processing worker exists.
- `engine`: explicit `not-connected` status and explanation.
- `createdAt` and `updatedAt`: ISO timestamps.

This is the first UI persistence contract, not yet the final cross-platform processing-job contract. The shared job schema and platform adapters must be reconciled before native workers consume these records.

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
