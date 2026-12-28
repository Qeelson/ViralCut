# Cross-platform audio extraction tests

Phase 13, Step 133

## Purpose

Exercise local audio extraction against the shared fixture set. The test runner uses FFmpeg as a portable reference implementation. It does not claim that ViralCut's browser or native platform adapters have passed.

## Generate and run

Install FFmpeg and FFprobe, then generate the fixtures:

```bash
python scripts/testing/generate_media_fixtures.py
python scripts/testing/run_audio_extraction_tests.py --report tests/fixtures/audio-report.json
```

Optionally preserve extracted WAV files for inspection:

```bash
python scripts/testing/run_audio_extraction_tests.py --output-dir tests/fixtures/extracted
```

Without `--output-dir`, temporary WAV files are deleted after verification. Reports contain source and extracted-output SHA-256 values, not media contents.

## Checks

- Extract the first audio stream only, without decoding video to an output file.
- Convert to uncompressed signed 16-bit PCM WAV at the fixture's declared sample rate and channel count.
- Reopen the WAV with FFprobe and verify PCM codec, sample rate, and channels.
- Compare extracted duration with the declared source duration using a bounded tolerance.
- Confirm that the video-only fixture has no audio stream and is handled as an intentional no-audio source, not as an extraction failure.
- Record FFmpeg build, fixture identity, hashes, output properties, and per-fixture status.

## Platform execution and limitations

Run on each actual platform where FFmpeg is available and record the platform-matrix target ID, device/OS build, FFmpeg build, fixture hashes, and results. This validates FFmpeg's local extraction path only. Native Android, Windows, macOS, Linux, and browser adapters still need their own integration tests for stream selection, timestamp preservation, resampling, channel mapping, cancellation, memory bounds, and long-duration processing.

The GitHub Actions workflow checks that the test contract is present. It does not generate fixtures or run extraction on hosted runners. No device compatibility result is implied.
