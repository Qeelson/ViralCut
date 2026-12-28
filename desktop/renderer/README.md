# ViralCut desktop renderer adapter groundwork

Phase 8, Step 77.

This directory contains a small Rust adapter crate for invoking a locally installed FFmpeg executable on Windows, macOS and Linux. It does not download, bundle or update FFmpeg and has no network dependency.

## Integration

1. The desktop host resolves an FFmpeg executable installed or selected by the user and performs the required licence/build-configuration review.
2. The host translates the shared render request into `DesktopRenderRequest`.
3. The trusted render planner supplies the approved video filter graph. Never forward arbitrary text entered by a user as filter syntax.
4. `build_command_plan` validates paths, trim interval, dimensions, bitrate, and output naming without starting a process.
5. `spawn_render` starts FFmpeg with an argument vector directly, never through a shell.
6. The host reads `-progress pipe:1`, checks process exit status, probes the output, verifies duration/timestamps/audio-video sync/checksum, then calls `publish_verified_output`.
7. Cancellation uses `cancel_render`; the host must checkpoint and remove incomplete output.

The initial command profile is local MP4/H.264/yuv420p with optional AAC audio. It uses accurate output-side trimming and an approved video filter graph. The host remains responsible for feeding policy decisions from the shared render scheduler.

## Licensing

FFmpeg is not one uniform licence configuration. Its core is generally LGPL, while enabling GPL components makes the resulting build GPL; optional external libraries/codecs can add further obligations. Before distributing or invoking a particular binary, inspect its exact build configuration and licence notices (for example, `ffmpeg -L` and `ffmpeg -buildconf`), review included codecs and dependencies, and obtain legal review where needed. This crate does not declare an FFmpeg binary compliant and does not bundle one. libx264 availability and its separate licensing obligations must be reviewed for each distribution.

## Security and output safety

- Executable and media paths are passed as individual arguments; no shell is used.
- Output names are restricted and outputs are never overwritten.
- FFmpeg writes a temporary file. Publication is a separate step after host verification.
- The filter graph must come from the trusted render-plan/compositor layer.
- Source files are read-only.
- The caller must ensure the output directory is app-managed and writable.

## Limitations

This is adapter groundwork, not a complete desktop rendering application. It does not include a compositor, source inspector, FFmpeg binary, installation workflow, audio resampling, robust progress parser, output probing, checksum generation, checkpoint database, thermal/resource telemetry, or platform UI integration. Process cancellation currently kills the child; safe resume depends on the host's durable job/checkpoint layer.

No Rust build or Windows/macOS/Linux runtime test was performed in this step.
