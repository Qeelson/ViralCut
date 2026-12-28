# Android foreground render service

Phase 9, Step 80.

## Added integration

- `AndroidRenderProcessingService.kt` provides a dedicated, single-worker Android foreground service for user-started local video rendering.
- `AndroidManifest.xml` declares the service as non-exported with the `mediaProcessing` foreground-service type. The existing manifest already declares the foreground-service and media-processing permissions.
- The service displays an ongoing notification with a cancellation action, calls the host recovery hook before starting a job, and requests cooperative cancellation at a safe render boundary.
- The service uses `START_NOT_STICKY`; it does not silently restart a render after process death.

## Host contract

The Android Application must implement `AndroidRenderJobHost` and connect it to a durable render-job store, source revalidation, resource policy, render execution state, MediaCodec/compositor pipeline, checkpoint persistence and output verification. `runRenderJob` must execute blocking codec work on the service worker thread. `requestRenderCancellation` must signal the active renderer promptly and return without waiting for the full render to unwind.

## Platform limits

This service is started only after an explicit user action while Android permits foreground-service startup. It uses the Android `mediaProcessing` foreground-service type and handles the service timeout by requesting cancellation and a safe checkpoint. Android applies time limits and background-start restrictions. The service cannot guarantee continuation after force-stop, device shutdown, power loss, OS termination, or expiration of the platform's foreground-service allowance.

## Not yet implemented or verified

This is service lifecycle groundwork, not an integrated render engine. The repository still needs a concrete Android render-job store/host and full decoder, compositor, audio encoder, muxer-drain and output-verification pipeline. No Android SDK build or Pixel 6 Pro device test has been performed.


## Step 84: foreground progress and cancellation UX

The foreground notification now accepts structured `AndroidRenderProgress` updates with a message and optional completed/total work-unit counts. When counts are available it shows a determinate percentage; otherwise it shows indeterminate progress. Notification updates are throttled to avoid per-frame notification-manager traffic.

The notification uses a clearer local-render title, expanded status text, a Cancel action, and a distinct safe-cancellation state. The Cancel action is removed once cancellation has been requested so the user cannot repeatedly issue it. The host callback receives structured progress and remains responsible for reporting meaningful durable work units, not guessed time remaining.

The service does not invent an ETA. A completion message is best-effort and the foreground notification is removed when the service exits. The job store remains the source of truth for completed, paused or failed state.

This changes the `AndroidRenderJobHost.runRenderJob` progress callback from a plain string to `AndroidRenderProgress`. No current repository implementation of that host interface was found during this step, but the eventual Application host must implement the new signature.

## Step 84 verification limits

The service and documentation were updated in the repository. No Android build, notification permission/device test, accessibility test, or Pixel 6 Pro test was run. The foreground service and host are still not wired into a complete app render flow.
