# Durable transcript artifact and Phase 5 integration

Phase 5, Step 45

## Purpose

Package the outputs of local transcription into one durable, versioned artifact that later highlight detection, captioning, editing, and export stages can consume without rerunning speech recognition.

## Contents

The artifact binds the transcript to its job, source audio artifact, and timestamp manifest. It keeps raw recognition text separate from optional formatted text and carries source-time word timestamps, anonymous speaker segments, optional word-confidence scores, language-selection provenance, model/task metadata, and warnings. No-speech results can also be represented without inventing transcript text.

## Persistence protocol

The persistence helper requires an injected local artifact store. It writes a temporary artifact, commits it, reopens the committed reference, and compares the exact serialized content before reporting success. The returned reference is durable only to the extent guaranteed by the platform adapter. The helper does not upload data or modify source media.

A production adapter must make commit atomic, survive app/process restarts, enforce storage limits, and clean up abandoned temporary files. If cancellation occurs before commit, the adapter is responsible for retaining or cleaning its temporary data safely. The caller should checkpoint the returned reference in the job record.

## Phase 5 completion boundary

Steps 35–45 now define the request/result contracts, model-loading boundary, CPU and hardware inference orchestration, benchmarking and quality evaluation, language selection, anonymous speaker diarization, reversible formatting, confidence review, and durable transcript packaging. This completes the architecture and integration-contract phase only. ViralCut still needs actual local speech models/runtime adapters, platform artifact-store implementations, real audio fixtures, accuracy evaluation, and physical-device tests before transcription can be called operational.

## Privacy and integrity

All transcript artifacts are local. Source audio remains unchanged. Raw recognition output is preserved even when a formatted view exists. Confidence is advisory, speaker labels are anonymous, and no cloud fallback is permitted.
