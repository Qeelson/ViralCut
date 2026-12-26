# ViralCut shared processing-job format

Version: 1.0 (design specification)

This document defines the platform-neutral job record used by Android, Windows, macOS, and Linux. It is a contract for implementation, not a claim that the processing engine already exists.

## Goals

- The same job has the same meaning on every supported platform.
- Jobs can be paused, resumed, recovered, and inspected after an interruption.
- Completed clips remain available if a later clip fails.
- Progress is measurable and stage-aware.
- Local file references and private user data stay on the device.
- The schema is versioned so future app releases can migrate old jobs safely.

## Job lifecycle

Supported top-level states:

| State | Meaning |
|---|---|
| `draft` | Settings are being configured; processing has not started. |
| `queued` | Valid job waiting for a worker. |
| `preparing` | Source inspection and resource checks. |
| `running` | A processing stage is actively executing. |
| `pause_requested` | A safe pause has been requested and is waiting for a checkpoint. |
| `paused` | Processing is stopped at a recoverable checkpoint. |
| `completed` | All selected outputs finished and passed integrity checks. |
| `completed_with_warnings` | Usable outputs exist, but one or more non-fatal tasks were skipped or failed. |
| `failed` | The job cannot continue without user intervention or a new attempt. |
| `cancel_requested` | Cancellation requested; worker is stopping safely. |
| `cancelled` | Job stopped by user. Completed outputs are retained. |

A job must not jump from `paused` directly to `completed`; it must resume through `queued` or `preparing`. Terminal states are `completed`, `completed_with_warnings`, `failed`, and `cancelled`. A retry creates a new attempt within the same job record or a linked new job; it must not silently erase prior attempt history.

## Processing stages

The shared stage identifiers are:

1. `source_inspection`
2. `audio_extraction`
3. `transcription`
4. `highlight_analysis`
5. `candidate_selection`
6. `video_analysis`
7. `clip_rendering`
8. `output_verification`
9. `finalizing`

A platform may report a more detailed internal substage, but it must map to one of these stable stage identifiers. Progress percentage is a best-effort estimate, not a promise of remaining time. Unknown duration or work must be reported as indeterminate rather than displaying a misleading percentage.

## Canonical job record example

```json
{
  "schemaVersion": 1,
  "jobId": "0190f3a0-7a00-7000-8000-000000000001",
  "createdAt": "2026-12-26T14:00:00Z",
  "updatedAt": "2026-12-26T14:00:00Z",
  "status": "queued",
  "attempt": 1,
  "source": {
    "sourceId": "local-source-001",
    "displayName": "interview.mp4",
    "mediaType": "video/mp4",
    "sizeBytes": 734003200,
    "durationMs": 3600000,
    "width": 1920,
    "height": 1080,
    "modifiedAt": "2026-12-20T10:00:00Z",
    "localReference": "platform-managed-reference"
  },
  "settings": {
    "requestedClipCount": 5,
    "minimumDurationMs": 20000,
    "maximumDurationMs": 60000,
    "aspectRatio": "9:16",
    "captionsEnabled": true,
    "captionLanguage": "auto",
    "languageMode": "auto",
    "qualityPreset": "balanced",
    "highlightSensitivity": "balanced",
    "allowFewerClips": true
  },
  "execution": {
    "platform": "android",
    "processingProfile": "balanced",
    "workerId": null,
    "startedAt": null,
    "finishedAt": null,
    "canPause": true,
    "canResume": true
  },
  "progress": {
    "stage": "source_inspection",
    "substage": "waiting_for_worker",
    "stageProgress": null,
    "overallProgress": 0,
    "message": "Waiting to start",
    "updatedAt": "2026-12-26T14:00:00Z"
  },
  "checkpoint": {
    "checkpointId": null,
    "lastCompletedStage": null,
    "stage": null,
    "completedUnits": 0,
    "totalUnits": null,
    "createdAt": null,
    "recoveryDataReference": null
  },
  "transcript": {
    "status": "not_started",
    "language": null,
    "segmentCount": 0,
    "artifactReference": null
  },
  "candidates": [],
  "clips": [],
  "errors": [],
  "warnings": [],
  "history": []
}
```

The example values are illustrative. A real local file reference is opaque and managed by the platform adapter. Do not persist an expiring browser object URL as the only source reference.

## Settings contract

- `requestedClipCount`: desired maximum number of clips, not a guarantee.
- `minimumDurationMs` and `maximumDurationMs`: requested clip duration bounds.
- `aspectRatio`: `9:16`, `16:9`, `1:1`, or `source`.
- `captionsEnabled`: whether captions should be rendered.
- `captionLanguage`: `auto` or an explicit language tag.
- `languageMode`: `auto` or an explicit language tag for transcription.
- `qualityPreset`: `draft`, `balanced`, or `high`.
- `highlightSensitivity`: `conservative`, `balanced`, or `exploratory`.
- `allowFewerClips`: if true, return fewer clips when fewer valid candidates exist. ViralCut must never invent highlights to meet the requested count.

Settings are validated against source duration, device capabilities, available storage, and supported output formats before processing begins.

## Progress contract

`overallProgress` is either null (indeterminate) or an integer from 0 to 100. It must be monotonic within one attempt, except when a new attempt starts. Stage progress is either null or a number from 0 to 100. The UI should display the stage and a plain-language message as well as any percentage.

Workers emit structured events such as:

- `job.status_changed`
- `job.stage_changed`
- `job.progress_updated`
- `job.checkpoint_saved`
- `job.clip_completed`
- `job.warning`
- `job.error`
- `job.completed`

Each event includes `jobId`, `attempt`, `eventId`, `occurredAt`, and its event-specific payload. Events may be delivered more than once after recovery, so consumers must de-duplicate by `eventId`.

## Checkpoint and recovery rules

- Save a checkpoint after each completed stage and at safe intervals during long-running stages.
- A checkpoint records the stage, completed work units, and a versioned reference to local recovery data.
- Write checkpoint data atomically: write a temporary record, validate it, then replace the previous checkpoint.
- Never mark work complete until its output or intermediate artifact has been flushed and verified.
- On restart, verify the source reference and checkpoint artifacts before resuming.
- If a checkpoint is corrupt, fall back to the latest valid earlier checkpoint or restart the affected stage.
- Do not re-render or delete already verified clips unless the user explicitly requests it.
- A pause request takes effect at a safe boundary; do not interrupt a file write in a way that corrupts the output.
- Cancellation retains completed clips and records which work was cancelled.

## Clip record

Each item in `clips` represents one output candidate or rendered clip and contains:

- `clipId`: stable unique identifier.
- `status`: `candidate`, `queued`, `rendering`, `completed`, `failed`, or `skipped`.
- `startMs` and `endMs`: source timeline boundaries.
- `title`: editable suggested title.
- `score`: optional normalized highlight score from 0 to 1.
- `outputReference`: opaque local reference, present only after output is saved.
- `durationMs`, `sizeBytes`, `width`, `height`, and `mediaType`: verified output metadata.
- `captionsReference`: optional local reference to editable caption data.
- `verification`: output integrity result and verification time.
- `errorIds`: references to errors associated with this clip.

A clip is not `completed` until the output exists, can be reopened, and passes basic media integrity checks.

## Error and warning format

Every error contains a stable `code`, human-readable `message`, `stage`, `recoverable` boolean, `occurredAt`, and optional `detailsReference`. Avoid putting private file contents, full local paths, or sensitive system details in user-visible messages. Warnings do not automatically fail the job.

Suggested error code families include `SOURCE_*`, `STORAGE_*`, `MEDIA_*`, `MODEL_*`, `TRANSCRIPTION_*`, `HIGHLIGHT_*`, `RENDER_*`, and `RECOVERY_*`.

## Persistence and privacy

- Store job metadata in the local database.
- Store transcripts, thumbnails, intermediate media, and clip files in managed local application storage.
- Store references and checksums in the job record, not large binary payloads.
- Never upload source videos, transcripts, models, or generated clips to ViralCut servers.
- Do not store access tokens or credentials in job records.
- Model files are cached separately and identified by model name, version, quantization, and checksum.

## Compatibility and migration

- Every persisted record includes `schemaVersion`.
- Unknown optional fields must be ignored by older readers where safe.
- Unknown enum values must not be silently treated as success; the reader should report an unsupported state and preserve the original record.
- Schema migrations must be transactional and retain a recoverable backup until the migrated record is validated.
- Platform-specific fields belong under a namespaced extension object and must never change shared field meanings.

## Acceptance tests for the job contract

1. Create, validate, persist, reload, and display a queued job.
2. Reject invalid clip durations, unsupported aspect ratios, and malformed source metadata.
3. Move a job through each legal lifecycle transition and reject illegal transitions.
4. Pause at a safe checkpoint and resume without losing completed work.
5. Simulate application termination during each processing stage and recover consistently.
6. Simulate a corrupt latest checkpoint and recover from an earlier valid checkpoint.
7. Complete one clip, fail the next, and confirm the completed clip remains usable.
8. Deliver the same event twice and confirm it is applied only once.
9. Migrate a prior schema version without losing job or clip records.
10. Run the same contract tests on Android, Windows, macOS, and Linux.
