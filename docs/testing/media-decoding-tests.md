# Cross-platform media decoding tests

Phase 13, Step 132

## Purpose

Run the same generated local media fixtures through FFmpeg probing and full decode on each available target machine. This checks that fixture files are readable and their declared streams match. It is a portable decoder baseline, not proof that ViralCut's Android, desktop-native, or browser adapter uses the same decode path.

## Generate and run

Install FFmpeg with both `ffmpeg` and `ffprobe` available on PATH, then generate fixtures:

```bash
python scripts/testing/generate_media_fixtures.py
python scripts/testing/run_media_decode_tests.py --report tests/fixtures/decode-report.json
```

The runner reads `tests/fixtures/generated/` by default. Supply `--fixture-dir` to use another local directory and `--timeout` to change the per-file decode timeout. Required fixtures that are missing fail the run. The optional HEVC fixture may be absent and is reported as missing without failing the suite.

## Checks performed

- Probe the container and require exactly one video stream.
- Match video codec, dimensions, pixel format, and expected audio stream presence.
- Where audio is expected, verify codec, sample rate, and channel count.
- Decode the complete video and any audio stream with FFmpeg error detection enabled.
- For the variable-frame-rate fixture, inspect packet presentation timestamps and require multiple distinct positive frame intervals.
- Record fixture SHA-256, FFmpeg version, duration, stream properties, and per-fixture status in the optional JSON report.

## Cross-platform execution

Run this suite separately on each physical device or target OS where FFmpeg is available. Record the platform-matrix target ID, device/OS build, FFmpeg build, fixture hash, and output. A successful FFmpeg decode is not evidence that the app's native decoder, browser decoder, hardware acceleration, or GPU path passed. Those require adapter-level tests on the actual target.

The GitHub Actions workflow validates that this suite is present and documented. It does not generate large media or run full decodes on hosted runners. No physical-device test result is implied by CI contract validation.
