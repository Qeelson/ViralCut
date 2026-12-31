# Phase 13 final cross-platform integration

Phase 13, Step 137

## Integration scope

This step cross-checks that the platform matrix, shared fixture manifest, test runners, lifecycle tests, and CI workflow describe one consistent test plan. It does not manufacture platform test results or claim that every native application host is already available.

Run the integration contract validator:

```bash
python scripts/ci/validate_cross_platform_integration.py
```

The validator checks:
- All nine required targets exist: Android entry, mid-range, flagship and tablet; Windows, macOS and Linux desktop; Android mobile browser; desktop browser.
- Platform IDs are unique.
- Fixture IDs in `tests/platform-matrix.json` exactly match `tests/media-fixtures.json`.
- CI includes media decode, audio extraction, reference rendering, export verification, background lifecycle, and platform compatibility contract checks.
- Browser targets retain explicit screen-off limitations.

## Full integration execution order

1. Generate the shared fixtures locally with `python scripts/testing/generate_media_fixtures.py`.
2. Run decode checks with `python scripts/testing/run_media_decode_tests.py`.
3. Run audio extraction checks with `python scripts/testing/run_audio_extraction_tests.py`.
4. Run reference rendering with `python scripts/testing/run_render_tests.py`.
5. Verify reference exports with `python scripts/testing/run_export_verification_tests.py`.
6. Run background lifecycle rules with `node --experimental-default-type=module scripts/testing/background-lifecycle-tests.mjs`.
7. Execute platform-specific manual tests and attach evidence to each platform-matrix row.

FFmpeg-based commands require a compatible local FFmpeg/FFprobe installation. Generated media and reports remain local unless a maintainer deliberately adds test evidence to the repository.

## Release gates and honest status

A hosted CI pass validates repository structure, shared contracts, and the JavaScript background state machine. It does not verify actual Android foreground services, screen-off processing, desktop native workers, GPU acceleration, browser codec support, or physical device performance.

Android requires real phone and tablet evidence, including process interruption and recovery. Windows, macOS, and Linux native end-to-end tests remain gated on complete native host integration. Browser processing remains foreground/best-effort and must not be presented as guaranteed screen-off processing.

For every real test, record platform target, device or runner, OS/browser build, app commit, fixture ID and hash, test case, processing path, output verification, logs, and limitations. A target without this evidence remains unverified. Do not mark a release gate passed merely because the contract validator or hosted CI succeeds.

No generated fixture, physical-device test, native-host test, or FFmpeg processing result is implied by this integration step.

Current device status: the listed platforms are not tested on physical devices.
