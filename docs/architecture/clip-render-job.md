# Multi-clip render job plan

Phase 8, Step 67.

## Purpose

Group multiple approved per-clip render requests into one deterministic, resumable local job. This keeps the user-selected clip order and output names stable across Android and desktop adapters.

## API

- `createClipRenderJobPlan(...)` validates parent job/source identity, per-clip request identity and boundaries, unique clip IDs, unique safe filenames, matching file extensions, and scheduling policy.
- `validateClipRenderJobPlan(plan)` rechecks the stored plan before a platform adapter accepts it.

## Scheduling and recovery

The initial policy is deliberately serial: one clip is rendered at a time to limit memory pressure, thermal load, storage spikes, and competing hardware encoder sessions on phones and lower-resource computers. The plan preserves input order and requires per-clip completion persistence. A resumed job should skip verified completed clips and continue only unfinished items. Retries retain the same request identity so the adapter can detect duplicate work.

The failure policy can either stop at the first failed clip or continue independent clips. A failed clip must not invalidate already verified outputs.

## Output safety

The caller supplies a platform-managed output directory reference and a safe filename for each clip. Filenames cannot contain path separators or traversal sequences, must be unique within the job, and must use the extension matching the requested container. Existing files are never overwritten. An adapter publishes each clip only after output verification.

## Limits

This step defines batch planning and validation only. It does not create files, schedule workers, render media, persist checkpoints, or guarantee crash recovery. Those behaviors require the platform-specific render adapters and later background-processing steps.

## File

`assets/js/clip-render-job.js`
