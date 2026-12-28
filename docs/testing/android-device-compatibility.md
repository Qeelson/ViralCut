# Android device compatibility test plan

Phase 13, Step 124

## Current status

This is a test plan and static compatibility contract, not a report of completed device tests. The repository currently contains the `android/whisper-runtime` Android library module, not an installable Android application or APK. Physical-device install, playback, codec, thermal, background and export tests remain blocked until the native host application and its build pipeline exist.

## Android coverage tiers

| Tier | Representative hardware | Required focus |
| --- | --- | --- |
| Entry-level phone | Low-memory, slower CPU, limited storage | Import permissions, bounded memory, CPU fallback, low-storage handling, safe pause and recovery |
| Mid-range phone | Typical multi-core Android phone | H.264/AAC decode and encode, long jobs, captions, thermal throttling, screen-off foreground processing |
| Flagship phone | High-performance CPU/GPU and hardware codecs | GPU eligibility/fallback, sustained render behavior, thermal limits, output integrity |
| Tablet | Multiple screen sizes and orientations | Responsive layout, file access, rotation, background job controls |

The Google Pixel 6 Pro is included as a named mid/high-tier reference device for a future physical run. Record its exact Android release, build fingerprint, RAM/storage state and ViralCut build at test time. Do not infer those values from the device name.

## API-level compatibility boundaries

- API 26 is the current native library minimum. Verify install and core library integration on the oldest supported API before release.
- API 29 introduces public thermal status callbacks used by the resource monitor. Verify both supported telemetry and graceful `UNKNOWN` fallback on older devices.
- API 33 requires notification permission handling for user-visible foreground work. Test granted, denied and later-enabled states.
- API 34 and later enforce foreground-service type and start restrictions. Verify that processing starts only from a valid visible user action and reports failures clearly.
- API 35 applies the `mediaProcessing` foreground-service time limit. Verify timeout cancellation, safe checkpointing and user-visible recovery.
- Test arm64-v8a as the primary phone ABI and x86_64 where emulator/desktop-compatible Android environments are supported. Do not claim other ABIs until configured and built.

## Required physical-device test sequence

1. Install, launch, upgrade and relaunch; verify app-private storage and permissions.
2. Import short H.264/AAC, long H.264/AAC, HEVC, variable-frame-rate, portrait and no-audio fixtures. Unsupported formats must fail clearly.
3. Decode and encode with hardware acceleration where available, then force CPU fallback and compare output integrity.
4. Run sustained workloads while recording memory, battery, thermal state, elapsed time and storage use.
5. Lock the screen during a user-started native job. Verify foreground notification, progress, cancellation and safe checkpointing.
6. Exercise notification permission denial, battery saver, low battery, low storage, thermal pressure and process interruption independently.
7. Resume only after source, plan and committed artifacts validate. Confirm no duplicate outputs or lost completed work.
8. Reopen every export and verify dimensions, duration, audio/video synchronization and complete playback.
9. Repeat the critical path after app upgrade and device reboot. Force-stop and shutdown behavior must be documented separately.

## Evidence record

For every physical run, record device model, Android version/build, ABI, app commit/build, fixture IDs, free storage, memory/thermal/battery observations, test steps, result, logs and known limitations. A hosted CI runner or static source check is not physical-device evidence.

## Current known blockers

- No installable Android host app or APK is present yet.
- No pinned Android SDK/NDK build pipeline exists for this library.
- The whisper.cpp source tree is an external, licence-reviewed build prerequisite.
- No physical-device results are recorded by this plan.
