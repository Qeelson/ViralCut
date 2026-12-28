# Windows desktop compatibility testing

Phase 13, Step 126

## Purpose and status

Define repeatable Windows compatibility coverage for ViralCut's local desktop processing path. This document is a test plan, not evidence that Windows has passed.

**Current implementation status:** the repository contains a dependency-free Rust desktop renderer adapter and background-worker/job-store groundwork. It does not yet contain a complete desktop host application, installer, bundled media runtime, or Windows packaging workflow. Therefore end-to-end Windows installation and media-processing tests remain blocked until those host components exist.

Do not mark Windows supported because a hosted GitHub Actions job passes. Run the cases below on real Windows machines and attach the required evidence.

## Hardware and OS coverage

Test at least:
- A lower-capability Windows 10/11 machine with integrated graphics and limited memory.
- A higher-capability Windows 11 machine, ideally with a discrete GPU.
- A clean user account and a standard non-administrator account. Normal import, processing, and export must not require administrator rights.

Record exact Windows edition/build, CPU, RAM, GPU/driver, filesystem, free storage, ViralCut build, renderer version, and FFmpeg version/build configuration.

## Test cases

### Installation, paths, and permissions
- Install, launch, update, and uninstall using the eventual distribution flow; document SmartScreen and security prompts rather than silently bypassing them.
- Resolve application data, cache, model, temporary, and export directories using Windows-known folders. Do not assume the current working directory.
- Import/export from paths containing spaces, Unicode characters, and non-Latin names.
- Exercise long paths and nested directories. Detect unsupported path lengths and report an actionable error; never truncate or silently redirect.
- Verify NTFS read/write permissions, read-only source files, denied destination folders, removable drives, and unavailable/network paths.
- Confirm source media is never modified and existing exports are never overwritten without explicit user approval.

### Media engine and rendering
- Resolve the selected FFmpeg executable safely and record its version/build configuration.
- Launch FFmpeg using an argument vector, never through cmd.exe or shell string concatenation.
- Test H.264/AAC baseline, long H.264/AAC, optional HEVC, variable-frame-rate, portrait, and video-only fixtures.
- Verify hardware decode/encode availability and explicit software fallback when a GPU/driver/codec path is absent or fails its self-test.
- Confirm unsupported codecs and missing FFmpeg produce clear errors, not empty or falsely successful exports.
- Reopen each output and verify duration, dimensions, audio/video synchronization, complete playback, and expected audio presence.

### Background jobs, interruption, and storage
- Minimize and restore the window during processing; confirm the worker remains independent of the UI event loop.
- Exercise pause, cooperative cancellation, application close, Windows sign-out/restart, and recovery as separate scenarios.
- Test sleep/resume and monitor whether the host safely pauses or recovers when the machine suspends. Do not promise progress while asleep.
- Test low disk space, full destination volume, removable-drive removal, and temporary-file cleanup. Preserve source files and completed exports.
- Test file locks and antivirus scanning that temporarily prevent rename/delete. Retry safely or report a recoverable error without corrupting the final output.
- Verify atomic job-record updates and output publication on NTFS. A failed publication must leave the prior completed output intact.

### Display and interaction
- Test 100%, 125%, 150%, and 200% display scaling, multiple monitors, and moving the window between displays.
- Test keyboard navigation, focus visibility, standard Windows shortcuts, high-contrast mode, and reduced motion where supported.
- Confirm progress, pause, resume, cancel, and recoverable errors remain usable while the window is minimized/restored.

## Required evidence

For every executed case, record:
- Matrix target ID, exact device model, Windows edition/build, app build, renderer and FFmpeg versions.
- Fixture ID, test-case ID, pass/fail/blocked result, elapsed time, peak memory when measurable.
- GPU/CPU path selected, fallback reason, free storage before/after, and output verification result.
- Relevant logs and a concise description of any failure or workaround.

Never record a case as passed if it was only reviewed statically. Keep blocked host-integration tests marked blocked until the Windows desktop host exists.

## Exit criteria

Windows compatibility can be considered demonstrated only after installation, import, decode, render, export verification, pause/resume, recovery, low-storage handling, and GPU-to-CPU fallback have all passed on the required Windows hardware classes. Hosted CI is supporting evidence for repository checks only.
