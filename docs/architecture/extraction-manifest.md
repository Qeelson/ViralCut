# ViralCut extraction artifact manifest and verification

Phase 4, Step 34

## Purpose

Bring the outputs of source inspection, audio extraction, video indexing, frame sampling, scene detection, and motion analysis under one durable extraction manifest. Downstream phases should consume verified artifact references and source-relative timing, not guess which temporary files exist.

This is the final contract step in Phase 4. It does not implement a decoder, media worker, hashing implementation, or file storage backend.

## Manifest contents

The manifest identifies the job and original source through durable opaque references. It records:

- Source container, duration, and byte size from inspection.
- Selected original audio and video stream indexes.
- Each produced artifact's unique ID, type, durable local reference, byte size, integrity digest and digest algorithm.
- Readability verification result.
- Source stream identity and source-relative start/duration where applicable.
- Whether the original source was verified unchanged.
- Warnings and total artifact bytes.

Artifact types include audio master, speech-ready audio, video index, keyframe index, frame manifest, scene manifest, and motion manifest. A particular job requires only the artifacts needed by its selected workflow. For example, an audio-only source does not require video artifacts, and a transcription-only run does not need scene or motion manifests.

## Commit protocol

1. Complete source inspection and select the actual source streams.
2. Write each intermediate to managed local temporary storage.
3. Flush and close the artifact before verification.
4. Check that the artifact can be reopened and read.
5. Compute an integrity digest locally and record the algorithm used.
6. Verify byte size and source-relative timing metadata.
7. Confirm that the original source has not changed.
8. Atomically commit the manifest and job checkpoint only after required artifacts pass verification.
9. Retain valid completed artifacts if an optional later analysis stage fails; mark missing optional outputs as warnings rather than claiming they exist.

A partial extraction must never be represented as a completed manifest. On restart, revalidate temporary artifacts before reusing them. A digest detects accidental changes; it does not establish that the source is safe or that the decoded content is semantically correct.

## Storage and recovery

The storage adapter owns durable references and cleanup policy. It must prevent path traversal, avoid overwriting the source, enforce available-space limits, and remove only uncommitted temporary files that are no longer referenced by a recoverable job. Do not delete completed outputs merely because a later stage fails.

The manifest's total size is an accounting value for the artifacts listed in that manifest. It is not a claim about all free device storage or a guarantee that the next stage will fit.

## Local-only and privacy requirements

All artifact writes, readability checks, and integrity digests run on the user's device. No media, transcript, frame, digest, or manifest is uploaded. No paid cloud processing is allowed. UI surfaces may show artifact names and sizes, but should not expose internal filesystem paths or content URIs unnecessarily.

## Downstream handoff

- Phase 5 transcription consumes the verified speech-audio artifact and timestamp mapping information.
- Highlight analysis consumes transcript segments mapped to the source timeline.
- Visual analysis consumes the frame, scene, and motion manifests.
- Rendering consumes the original source plus selected source-time intervals, not lossy analysis frames.
- Recovery uses the manifest and job checkpoint to decide which stages can safely resume.

All consumers must verify job identity, source identity, artifact type, and contract version before use.

## Not implemented by this step

The shared module `assets/js/extraction-manifest.js` defines plan construction, manifest validation, and summary generation only. It does not create files, compute hashes, inspect media, execute extraction, or connect to native Android/desktop storage. Those require native adapters and real test fixtures.

## Acceptance criteria

1. A manifest plan requires a matching source inspection report and selected stream indexes.
2. Required artifact types are explicit and validated.
3. Every artifact has a unique ID, durable reference, positive byte size, digest metadata, and successful readability check.
4. Source identity and unchanged-source verification are mandatory.
5. Missing required artifacts, duplicate IDs, invalid sizes, and network use are rejected.
6. Optional artifacts can be absent when the workflow does not require them.
7. Downstream stages receive a verified manifest rather than inferred temporary file paths.
