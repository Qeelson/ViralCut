# Cross-platform test matrix

Phase 13, Step 122

## Goal

Define the target platform and media-fixture coverage before running compatibility tests. This matrix is a test plan, not a statement that any device or operating system has passed.

The machine-readable source of truth is `tests/platform-matrix.json`.

## Device and runtime coverage

- Android phones: entry-level, mid-range, and flagship hardware.
- Android tablets: responsive layout, file access, media processing, and background behavior.
- Desktop native runtimes: Windows, macOS, and Linux, each with lower- and higher-capability hardware.
- Browser-only runtimes: Android mobile browsers and desktop browsers. Browser coverage is limited to the capabilities browsers can honestly provide.

## Media fixtures

Use the fixture IDs in the JSON matrix. Keep test media local and record a stable fixture ID rather than uploading source videos to a test service. Include baseline H.264/AAC, long-duration media, optional HEVC, variable-frame-rate media, portrait video, and video without an audio stream.

## Evidence required

For each executed test, record:
- Device model or hosted runner, OS version, app/browser build.
- Matrix target ID and media fixture ID.
- Test case, result, elapsed time, peak memory when measurable, and output verification.
- Logs for failures, plus known device-specific limitations.

A planned row with no evidence remains untested. Hosted CI is repository validation, not proof of native media compatibility.

## Required safety and correctness checks

- Verify output by reopening it and checking complete playback, duration, dimensions, and audio/video synchronization.
- Exercise low-storage and low-memory handling without deleting source media or completed exports.
- Test background execution and recovery independently on each native platform.
- Treat browser screen-off processing as unsupported unless a separate native host is actually present and tested.
- Record codec failures and supported fallbacks explicitly.

## Current status

No physical-device test results are recorded by this step. The Pixel 6 Pro remains a planned Android mid-range/flagship-class test target, not a verified pass.
