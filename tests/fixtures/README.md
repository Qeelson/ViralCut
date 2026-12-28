# ViralCut shared media fixtures

Phase 13, Step 131

The machine-readable fixture definitions live in `tests/media-fixtures.json`. Generate files locally with FFmpeg:

```bash
python scripts/testing/generate_media_fixtures.py
```

Generate one profile:

```bash
python scripts/testing/generate_media_fixtures.py --profile baseline
python scripts/testing/generate_media_fixtures.py --profile long --long-duration 1800
```

By default, generated files are written to `tests/fixtures/generated/` and are not committed. The `all` profile attempts the optional HEVC fixture; it reports a skip if the installed FFmpeg build lacks `libx265`. Required profiles fail clearly if an encoder or generation step is unavailable.

## Shared fixture set

| Fixture ID | Purpose |
|---|---|
| `short-h264-aac-1080p` | Baseline decode, audio sync, render, and export |
| `long-h264-aac-1080p` | Five-minute streaming and resource-pressure smoke test |
| `hevc-h265-sample` | Optional HEVC support or clear unsupported-codec handling |
| `variable-frame-rate-sample` | Variable timestamps and A/V synchronization |
| `portrait-video-sample` | Portrait reframing and export |
| `no-audio-video-sample` | Correct handling of video without an audio stream |

The long fixture defaults to five minutes to keep routine generation practical. Use `--long-duration 1800` for a 30-minute endurance fixture or `3600` for a one-hour run. Longer durations increase generation time and disk use.

## Reproducibility and evidence

FFmpeg builds can produce different byte-level output. Do not expect identical SHA-256 values across operating systems or encoder builds. For each test run, record the exact FFmpeg version/build, generated fixture SHA-256, fixture ID, platform target, and result.

Before using a generated file, probe it with FFprobe and verify its declared streams, dimensions, duration, frame timestamps, and audio properties. Verify output clips by reopening and decoding them to completion. Never treat fixture generation or manifest validation as a media compatibility pass.

No generated video is committed, no media is uploaded, and the generator invokes FFmpeg directly with argument arrays rather than a shell.
