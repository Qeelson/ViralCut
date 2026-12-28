# Render workflow orchestration

Phase 8, Step 78.

## Purpose

`assets/js/render-workflow.js` composes the validated artifacts from the rendering steps into one per-job execution plan. It checks the render job, each clip request, timeline, video encoding configuration, optional audio configuration, render layers, optional caption plan, optional media-derivative plan, renderer capabilities, and resource policy.

## Inputs

- A validated `renderJobPlan` from Step 67.
- One `clipPlans` entry for every render-job item, keyed by its request ID.
- Platform-supplied local renderer capability reports.
- A valid resource policy from Step 75.
- Each clip entry contains `renderRequest`, `timeline`, `videoEncoding`, and `renderLayers`; audio, captions, and derivative plans are optional when not requested.

## Output and execution order

The plan preserves the render-job order and failure policy. It creates the Step 74 execution-state envelope and declares serial execution, one decode frame in flight, checkpoints before moving to the next clip, verification before publication, and preservation of successful outputs.

A resource policy that requires pausing produces `awaiting_resources`; otherwise the plan is `ready_for_execution`. The caller must recheck live resources before dispatch and must send the plan to the appropriate local platform adapter.

## Safety and limits

This module only validates and composes plans. It does not decode media, render frames, invoke Android MediaCodec or desktop FFmpeg, write files, publish outputs, persist checkpoints, or start a worker. It does not lower resolution or alter codec settings. Any export-profile change still requires explicit approval. Processing remains local, serial, and independent of real-time playback.

Platform adapters remain responsible for capability checks, live resource rechecks, actual rendering, cancellation, checkpoint persistence, output verification, and atomic publication. Native implementation and device testing are still required.
