# Linux desktop compatibility testing

Phase 13, Step 128

## Purpose and current status

Define repeatable compatibility coverage for ViralCut's local Linux processing path. This document is a test plan, not evidence that Linux has passed.

**Current implementation status:** ViralCut has a cross-platform Rust renderer adapter and desktop background-worker/job-store groundwork. It does not yet have a complete Linux desktop host, packaged application, installer, or native UI integration. End-to-end installation and media-processing tests remain blocked until those components exist.

A passing Ubuntu GitHub Actions job validates repository checks only. It does not prove compatibility across Linux distributions, desktop environments, graphics drivers, or physical machines.

## Distribution and hardware coverage

Test at least:
- Ubuntu LTS on a lower-capability integrated-graphics system and a higher-capability system with a discrete GPU.
- One additional supported distribution family, such as Fedora or Debian, before claiming broad Linux support.
- X11 and Wayland sessions where the chosen UI toolkit supports both.
- x86_64 as the initial desktop architecture. Treat ARM64 as unsupported until explicitly built and tested.
- Standard non-root user accounts. Normal import, processing, and export must never require running ViralCut as root.

Record distribution/version, kernel, libc version, desktop environment, display server, CPU architecture, CPU/RAM/GPU/driver, filesystem, free storage, app build, renderer version, and FFmpeg version/build configuration.

## Test cases

### Packaging, installation, and runtime dependencies
- Install, launch, update, and uninstall the actual package format selected for release (for example, AppImage, Flatpak, or distribution package). Test each format independently.
- Verify package signatures/checksums and document trust prompts. Do not tell users to disable signature verification or system security controls.
- Test missing runtime libraries, incompatible libc versions, missing FFmpeg, and unsupported FFmpeg builds. Provide actionable diagnostics rather than silent failure.
- Confirm application data, cache, model, temporary, and export paths use the correct XDG user directories and do not assume the current working directory.
- Confirm the application runs as a normal user and does not change ownership or permissions of user files.

### Filesystems and file access
- Test paths containing spaces, Unicode, non-Latin characters, and symbolic links.
- Test case-sensitive and case-insensitive filesystems where available, including ext4 and an external/removable volume. Record filesystem type rather than assuming all Linux volumes behave alike.
- Test read-only sources, denied destinations, full volumes, removable-drive disconnects, stale mounts, and unavailable network filesystems.
- Test file locks and concurrent access. Never modify source media or silently overwrite completed exports.
- Verify atomic job-record and output publication semantics on the tested filesystems; do not assume rename durability is identical across all mounted filesystems.

### Media engine and graphics
- Resolve the selected FFmpeg executable safely and record version/build configuration.
- Launch FFmpeg with an argument vector, never shell string concatenation.
- Test H.264/AAC baseline, long-duration H.264/AAC, optional HEVC, variable-frame-rate, portrait, and video-only fixtures.
- Test available VA-API, VDPAU, or other supported hardware paths only when explicitly detected and self-tested. Confirm a reliable software fallback when drivers or codecs are absent or fail.
- Test GPU driver changes, permission/device-node access, and sandbox restrictions for packaged formats. Do not assume hardware devices are exposed inside every sandbox.
- Reopen each output and verify duration, dimensions, audio/video synchronization, complete playback, and expected audio presence.

### Background jobs, process lifecycle, and storage
- Minimize and restore the application during processing; confirm the worker is independent of the UI event loop.
- Test pause, cooperative cancellation, normal application exit, forced termination, logout, reboot, suspend, and resume separately.
- Do not promise processing while the machine is suspended or after a forced kill. Recover only from validated durable checkpoints.
- Test low memory, low storage, full destination volume, temporary-file cleanup, removable-drive removal, and file locks. Preserve source media and completed exports.
- Test process signals and child-process cleanup. A UI crash must not leave an orphaned FFmpeg process consuming resources indefinitely.
- Verify that job recovery never presents incomplete output as a completed clip.

### Desktop environments and accessibility
- Test GNOME and KDE Plasma at minimum if both are in the declared support scope; record other environments separately.
- Test Wayland and X11 file-picker behavior, window minimize/restore, multiple monitors, fractional scaling, and common display resolutions.
- Test keyboard navigation, visible focus, screen-reader labels, high contrast, and reduced motion where supported by the selected toolkit.
- Confirm progress, pause, resume, cancel, and error recovery remain usable after window restoration.

## Required evidence

For every executed case, record:
- Matrix target ID, distribution/version, kernel, libc, desktop environment, display server, architecture, and exact device hardware.
- App build, renderer version, FFmpeg version/build, package format, and package verification result.
- Fixture ID, test-case ID, pass/fail/blocked result, elapsed time, peak memory when measurable, and free storage before/after.
- Hardware/software codec path, driver and sandbox constraints, fallback reason, and output verification result.
- Relevant logs and a concise description of failures or workarounds.

Never mark a test passed based only on static review or hosted CI. Keep host-dependent cases blocked until the actual Linux host and package formats exist.

## Exit criteria

Linux compatibility is demonstrated only after package installation, launch, file access, decode, render, export verification, hardware/software fallback, minimized processing, pause/resume, process cleanup, recovery, low-storage handling, and accessibility checks pass on the declared distributions and desktop environments. Broad Linux support requires evidence beyond a single Ubuntu runner.
