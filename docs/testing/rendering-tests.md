# Cross-platform rendering tests

Phase 13, Step 134

## Purpose

Render each shared generated fixture to a normalized H.264 MP4 reference output, then probe and fully decode that output. This creates a portable baseline for dimensions, duration, audio presence, and file integrity. It is an FFmpeg reference render, not a test of ViralCut's platform-native renderer.

## Generate and run

Install FFmpeg with `libx264` and FFprobe available, then:

```bash
python scripts/testing/generate_media_fixtures.py
python scripts/testing/run_render_tests.py --report tests/fixtures/render-report.json
```

To retain rendered MP4s:

```bash
python scripts/testing/run_render_tests.py --output-dir tests/fixtures/rendered
```

Without `--output-dir`, temporary outputs are removed after verification. Reports include input and output SHA-256 hashes.

## Verification

- Render video as H.264, yuv420p MP4 with fast-start metadata and variable frame-rate mode.
- Preserve source dimensions and verify duration within a bounded tolerance.
- Preserve whether an audio stream exists; encode included audio as AAC.
- Probe the output streams and fully decode video and optional audio.
- Record FFmpeg version, fixture ID, output properties, hashes, and per-fixture status.
- Include portrait, long-duration, VFR, optional HEVC input, and no-audio cases from the shared manifest.

## Platform coverage and limitations

Run on each target OS and device where FFmpeg is available. Record platform-matrix ID, device/OS build, FFmpeg build, fixture hashes, and results. FFmpeg's reference output does not establish that the ViralCut renderer, GPU path, CPU fallback, caption compositor, native encoder, or browser MediaRecorder path works. Those require app-level renderer integration tests on the actual platform, including pixel oracles, A/V synchronization, cancellation, output publication, and resource-pressure cases.

The CI workflow checks only that this test contract exists. It does not generate or encode fixtures on hosted runners. No native renderer or physical-device test result is implied.

The render runner works on local fixture files.
