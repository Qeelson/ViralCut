# ViralCut integrated media extraction workflow

Phase 4, Step 34

## Purpose

Connect the contracts from Phase 4 Steps 26–33 into one deterministic, platform-neutral workflow. This coordinator creates plans, checks capabilities, validates results, and defines the order of dependent stages. It does not perform demuxing, decoding, PCM slicing, analysis, or frame writing.

## Workflow

1. Create a workflow from a durable platform-managed source reference and selected extraction mode.
2. Inspect the source container and every stream. Reject failed or unsupported inspection reports.
3. Select the requested original audio/video stream indexes. Multiple tracks remain available for explicit selection; defaults follow the inspection report.
4. Build audio extraction/normalization and video keyframe-index plans. Audio and video work can run in parallel when both are requested.
5. Validate the native adapter's local-processing, format, timestamp, and non-realtime capabilities before starting.
6. Validate extraction artifacts and the audio/video index results.
7. When both streams exist, build a common-timeline synchronization plan.
8. Build bounded audio transcription chunks and read-only audio-quality analysis requests from the verified speech derivative.
9. Create on-demand frame requests only after a complete keyframe index exists and a downstream stage supplies timestamps.
10. Validate every result before marking the extraction stage complete or advancing the job checkpoint.

## Shared coordinator

`assets/js/media-extraction-workflow.js` composes the existing versioned contracts. Its public functions are:

- `createMediaExtractionWorkflow`: creates inspection and extraction requests plus requested stream selections.
- `buildMediaExtractionPlan`: validates the inspection report and creates stream-specific audio/video plans.
- `validateMediaExtractionCapabilities`: checks the adapter against every requested sub-contract.
- `validateMediaExtractionResults`: validates extraction, audio, and video-index outputs.
- `buildMediaPostExtractionPlan`: creates synchronization, audio chunking, audio-analysis, and optional frame-extraction requests from verified artifacts.
- `validateMediaPostExtractionResults`: validates all dependent outputs before downstream processing.

## Failure and recovery

A failed inspection or missing required stream stops the workflow before extraction. Capability mismatch fails closed. A failed or incomplete artifact prevents downstream plans from being created. Each stage keeps its own request ID and result so a worker can resume from the last verified checkpoint without repeating completed work. Partial artifacts must never be treated as completed.

Audio-only and video-only workflows omit the unrelated stages. Combined extraction requires both selected streams. Frame extraction is optional and deferred until the analysis stage supplies bounded timestamps.

## Privacy and resource controls

All contracts require local processing, no network dependency, no real-time playback, bounded work, and an unchanged source. Native adapters must manage temporary artifacts, storage checks, cancellation, memory limits, and durable checkpoints. The coordinator does not claim browser background execution or screen-off support.

## Acceptance criteria

1. The workflow rejects missing durable source references and unsupported modes.
2. Source inspection is validated before stream selection and extraction planning.
3. Selected original stream indexes are preserved through audio/video plans.
4. Adapter capabilities are checked before native work.
5. Audio and video can proceed independently or in parallel, with synchronization only when both are present.
6. Audio chunking and signal analysis require a verified speech artifact.
7. Frame extraction requires a completed video index and explicit timestamps.
8. Every output is validated before downstream stages can consume it.
9. The source remains unchanged and all processing is local.

## Not implemented yet

This is orchestration of contracts only. No native adapter, media decoder, extraction worker, transcription model, synchronization engine, persistent artifact store, or end-to-end media fixture test is connected. The browser job queue still records that no local worker is available. A platform worker must implement these interfaces and pass real-media tests before ViralCut can process a video.
