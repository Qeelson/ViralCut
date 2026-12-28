# macOS desktop compatibility testing

Phase 13, Step 127

## Purpose and current status

Define repeatable compatibility coverage for ViralCut's local macOS processing path. This document is a test plan, not evidence that macOS has passed.

**Current implementation status:** ViralCut has a cross-platform Rust renderer adapter and desktop background-worker/job-store groundwork. It does not yet have a complete macOS host application, signed app bundle, installer, bundled media runtime, or native UI integration. End-to-end installation and media-processing tests remain blocked until those pieces exist.

A successful macOS GitHub Actions job validates repository checks only. It does not prove compatibility on Apple hardware.

## Hardware and OS coverage

Test at least:
- An Apple Silicon Mac with integrated Apple GPU and unified memory.
- An Intel Mac if Intel support remains in the declared minimum requirements; otherwise explicitly document Intel as unsupported.
- A lower-memory and a higher-memory configuration, using both standard and non-administrator accounts.
- The oldest supported macOS release and the latest supported release at release time.

Record exact Mac model, CPU architecture, chip/CPU, memory, GPU, macOS version/build, filesystem, free storage, ViralCut build, renderer version, and FFmpeg version/build configuration.

## Test cases

### App bundle, signing, and permissions
- Install, launch, update, and uninstall the actual distribution artifact.
- Validate code signing, hardened runtime, entitlements, and notarization for the chosen distribution channel. Document Gatekeeper warnings and never instruct users to bypass them as a routine install step.
- Confirm normal import, processing, and export work from a standard account without administrator privileges.
- Resolve app support, cache, model, temporary, and export locations using macOS application directories, not the current working directory.
- Test file access through macOS file selection and security-scoped access where the host is sandboxed. Confirm access remains valid for queued jobs and is released when no longer needed.
- Test paths with spaces, Unicode, non-Latin characters, and case differences. Include APFS and, where supported, external volumes.
- Test read-only sources, denied destinations, removable-drive disconnects, full volumes, and unavailable network locations. Never modify source media or silently overwrite completed exports.

### Media engine and graphics
- Resolve the selected FFmpeg executable safely and record its version and build configuration.
- Launch media processes with an argument vector, never through a shell command string.
- Test H.264/AAC, long-duration H.264/AAC, optional HEVC, variable-frame-rate, portrait, and video-only fixtures.
- Test VideoToolbox hardware decode/encode where available. Test Metal/GPU processing only when the implementation exposes and validates that path.
- Verify explicit CPU/software fallback when hardware acceleration is unavailable, unsupported, or fails a self-test.
- Confirm missing binaries and unsupported codecs produce actionable errors rather than empty or falsely successful exports.
- Reopen each output and verify duration, dimensions, audio/video synchronization, complete playback, and expected audio presence.

### Background processing, power, and recovery
- Minimize, hide, and restore the application during a job. Verify the worker is independent of the UI event loop and does not depend on a visible preview.
- Test macOS App Nap and background scheduling behavior. Ensure the host uses only appropriate, documented activity assertions when needed and always releases them.
- Test pause, cooperative cancellation, normal app quit, forced app termination, logout, restart, sleep, and wake as separate scenarios.
- Do not promise processing while the Mac is asleep or after a forced quit. On relaunch, recover only from validated durable checkpoints.
- Test low storage, external-volume removal, file locks, temporary-file cleanup, and atomic output publication. Preserve source files and completed exports.
- Verify job records and outputs survive process interruption without partial files being presented as completed clips.

### Display, accessibility, and interaction
- Test Retina and non-Retina displays, common scaling modes, multiple displays, and moving the window between displays.
- Test keyboard navigation, VoiceOver labels, focus order, full keyboard access, increased contrast, and reduced motion where supported.
- Confirm progress, pause, resume, cancel, and error recovery remain accessible while the window is hidden or restored.

## Required evidence

For every executed case, record:
- Matrix target ID, Mac model, CPU architecture, macOS version/build, app build, renderer version, and FFmpeg version/build.
- Fixture ID, test-case ID, pass/fail/blocked result, elapsed time, peak memory when measurable, and free storage before/after.
- Hardware or software codec path, GPU path if applicable, fallback reason, and output verification result.
- Signing/notarization result and relevant permission prompts for distribution tests.
- Relevant logs and a concise description of failures or workarounds.

Never mark a test passed based on static review or hosted CI alone. Keep host-dependent cases blocked until the actual macOS host application exists.

## Exit criteria

macOS compatibility is demonstrated only after app installation and launch, file access, decode, render, export verification, hardware/software fallback, minimized processing, pause/resume, recovery, low-storage handling, and permission behavior pass on the required Mac hardware and OS versions. Hosted CI is supporting evidence for repository checks only.
