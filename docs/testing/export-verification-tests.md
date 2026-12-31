# Cross-platform export and output verification

Phase 13, Step 135

## Run

Generate fixtures, create reference exports, then verify the output directory:

```bash
python scripts/testing/generate_media_fixtures.py
python scripts/testing/run_render_tests.py --output-dir tests/fixtures/rendered
python scripts/testing/run_export_verification_tests.py --export-dir tests/fixtures/rendered --report tests/fixtures/export-verification-report.json
```

FFmpeg and FFprobe must be installed locally. The verifier reads files and writes only the optional JSON report. It never deletes or repairs exports.

## Checks

- Every required fixture export exists and is a regular file, not a symlink.
- Resolved paths remain inside the selected export directory.
- Files use the expected MP4 extension and are not empty or trivially small.
- FFprobe confirms one H.264/yuv420p video stream, expected dimensions, duration within tolerance, and audio presence matching the source.
- Included audio is AAC.
- FFmpeg fully decodes the exported video and optional audio.
- Report records file size, SHA-256, duration, stream details, and result.
- Unexpected files and interrupted `.part`, `.tmp`, or `.partial` outputs are reported without being removed.

## Platform execution

Run the same commands on Windows, macOS, Linux, and supported Android/native test environments where a compatible local FFmpeg build is available. Store evidence with platform ID, OS/device version, FFmpeg build, fixture hashes, and test report. The runner checks reference MP4 exports; it does not prove the ViralCut app's own output picker, native file provider, browser download, SAF, desktop save dialog, atomic publication, or export history integration. Those require platform-level tests.

The CI job validates that the contract and documentation exist. It does not run FFmpeg exports. No real device, browser download, or native app export result is implied.

The verifier enforces path containment: exports outside the chosen output folder are rejected.
