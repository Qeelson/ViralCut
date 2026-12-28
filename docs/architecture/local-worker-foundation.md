# ViralCut local worker foundation

## Scope

The browser workspace now has a worker client and dedicated worker runtime. Its first operation is deliberately a **source preflight**, not AI analysis or clip generation.

## Request flow

1. The workspace loads a version 1 job from IndexedDB.
2. It resolves `source.localMediaId` in the local media store.
3. The worker client validates the shared job contract.
4. The source Blob is structured-cloned to a dedicated Web Worker. The job stores only the opaque local media ID and metadata, never media bytes.
5. The worker checks that the received Blob size and MIME type match the job and reads a small sample.
6. Progress, completion, and errors return through request-ID-scoped messages. The client terminates the worker when the request finishes or times out.

## Message protocol

Request: `{ type: "source-preflight", requestId, job, blob }`

Worker events:
- `progress`: request ID, percentage, stage, worker ID.
- `completed`: request ID and a result describing verified local source access.
- `error`: request ID and a safe error message.

Unknown message types are ignored. A worker error, missing browser capability, or timeout leaves the saved job in its existing state.

## Boundaries

- This worker does not decode a full video, extract audio, run a model, detect highlights, render clips, or export files.
- The sample read is only a local-access check. It is not a codec or file-integrity certification.
- Browser workers are not durable background services. Closing the tab, suspending the browser, or locking the device may interrupt future long-running processing.
- The worker is created on demand and terminated after each preflight to avoid idle memory use.
- No network requests, cloud processing, paid APIs, or remote media URLs are used.

## Next integration

The next media-pipeline slice can extend this request-ID and progress-event convention with cancellable media inspection and direct audio extraction.
