# Android transcription worker and background execution

Phase 5, Step 42

## Service boundary

`AndroidTranscriptionService` is a non-exported Android foreground service. It accepts only a bounded job identifier and intentionally runs one transcription job at a time. Native inference is delegated to a dedicated single-thread executor, never the Android main thread.

The service starts only through an explicit host call made from a visible, user-initiated workflow, enters foreground state immediately, displays an ongoing notification with a cancel action, delegates execution and cancellation to `AndroidTranscriptionJobHost`, and stops itself after completion or failure. It returns `START_NOT_STICKY`, so Android does not silently replay an in-memory request after process recreation.

## Host responsibilities

The Android host application's `Application` class must implement `AndroidTranscriptionJobHost`.

Its `runTranscriptionJob` implementation must restore the job and latest durable checkpoint, resolve local media/audio artifacts, resolve the installed model through `AndroidManagedModelStore`, pass the resulting `VerifiedModelFile` to `AndroidWhisperRuntime`, process bounded audio chunks sequentially, persist each safe checkpoint, publish short progress updates, and release model/resources in a `finally` block.

The host's `cancelTranscriptionJob` must be non-blocking: immediately signal `AndroidWhisperRuntime.requestAbort()` and return. The running worker then waits for the native chunk to reach a safe cancellation boundary, persists the latest completed-chunk checkpoint, releases resources, and exits. The service calls the signal from the main thread, so it must never perform disk I/O or wait there.

The persistent queue, source-document permission recovery, Android database, and concrete Application host are not implemented by this service module yet.

## Android version behavior

The manifest declares the Android 15 `mediaProcessing` foreground-service type and its permission. On API 35+, the service starts with that type and handles the system timeout callback by requesting cancellation and stopping promptly. Android documents a six-hour aggregate limit in a 24-hour period for this service type. Older Android versions use the two-argument `startForeground` path; they do not provide the API 35 timeout callback.

This is not a promise of unlimited background execution. Android may stop work after force-stop, shutdown, resource pressure, OEM policy, or other system restrictions. The durable job/checkpoint must make interrupted work recoverable.

## Validation still required

Build with Android Gradle Plugin, SDK 35, and NDK; verify manifest merging in the host app; test foreground start, notification, cancel during inference, completion, failure, screen-off operation, process recreation, API 35 timeout, and checkpoint recovery across multiple device classes including Pixel 6 Pro.

No native build, Android host integration, or physical-device test is claimed by this source change.
