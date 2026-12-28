# ViralCut

ViralCut is planned as a local-first, cross-platform AI video clipping application. Its goal is to turn long videos into useful short clips on the user's own device, with shared job semantics across Android, Windows, macOS, and Linux.

**Current status: early application development. The repository root remains the Device Lab. A first browser workspace is now available under [`/app/`](app/), with local video storage, project setup, and a browser worker source-preflight operation. The AI processing engine and native Android/desktop packages are not yet built.**

## What exists today

- The existing GitHub Pages Device Lab at the repository root, retained for diagnostics.
- An initial browser workspace at [`app/`](app/) with a responsive application shell, local video library, and saved clipping-project settings using shared processing job contract v1.
- A browser worker client/runtime for request-scoped progress, source preflight, bounded container inspection, completion, timeout, and error handling.
- Browser capability checks for WebGPU, WebGL 2, WebCodecs, MediaRecorder, and device hints.
- Local video selection, preview, and basic browser decode/seek checks.
- A browser-based local speech benchmark that uses Whisper Tiny after a model download. Its current audio capture path requires the video to play through in the foreground.
- Architecture specifications for the shared processing job, cross-platform adapters, local storage, resource policy, background lifecycle, and release distribution.
- Test fixtures, contract tests, compatibility matrices, repository validators, and release workflow configuration.

The first workspace stores source videos and project settings in browser IndexedDB. A dedicated browser worker can receive a saved job and its local source Blob for source preflight and bounded local container inspection. MP4 track handler inspection and bounded audio sample-table indexing are supported; compressed sample payload extraction and PCM decoding are not implemented yet. It does not yet analyze, edit, render, or export clips. These diagnostics and the initial workspace are not proof that a device can process long videos reliably.

## Product principles

- **Local processing:** source videos, extracted audio, job data, and exports are intended to stay on the user's device.
- **No paid processing APIs:** do not introduce paid AI APIs, paid rendering services, hosted video processing, or mandatory subscriptions.
- **Shared experience:** use a common interface and versioned processing-job format, with platform-specific local processing adapters.
- **Honest capabilities:** report device limits, codec support, memory, storage, thermal pressure, and background restrictions rather than promising identical performance everywhere.
- **User control:** preserve source videos and completed exports. Make temporary files and model caches understandable and manageable.

## Planned user workflow

1. Select a local long video.
2. Choose a target clip count, duration range, aspect ratio, and caption preferences.
3. Analyze the source and identify meaningful highlight candidates.
4. Review, edit, and reorder the suggested clips.
5. Adjust captions and vertical framing.
6. Render, verify, and export clips locally.

This is the product direction, not a claim that every workflow step is already implemented.

## Platform status

| Platform | Current availability | Important limitation |
| --- | --- | --- |
| Android browser | GitHub Pages Device Lab | Foreground browser only; no guaranteed screen-off processing |
| Desktop browser | GitHub Pages Device Lab | Browser and OS may suspend work |
| Android native | Planned, not built | Foreground service and device certification remain outstanding |
| Windows native | Planned, not built | Native host, packaging, signing, and end-to-end tests remain outstanding |
| macOS native | Planned, not built | Native host, signing, notarization, and end-to-end tests remain outstanding |
| Linux native | Planned, not built | Native host, packaging, and end-to-end tests remain outstanding |

The Pixel 6 Pro is one intended Android test device, not the minimum supported device. Entry-level, mid-range, flagship, and tablet coverage is part of the planned compatibility matrix.

## Repository guide

- app/: first browser workspace entry point, styles, and local library/project persistence.
- docs/architecture/: application structure, [shared processing job contract](docs/architecture/processing-job-contract.md), build environments, and platform contracts.
- docs/testing/: cross-platform test plans and evidence requirements.
- docs/release/: distribution architecture, installation guidance, integrity, provenance, and release readiness.
- scripts/ci/: repository and architecture contract validators.
- scripts/testing/: media fixture generation and test runners.
- scripts/release/: source release note generation and artifact verification.
- .github/workflows/pages.yml: independent GitHub Pages deployment.
- .github/workflows/ci.yml: structural and contract validation.
- .github/workflows/release.yml: conditional draft source snapshot release. It does not build native installers.

## Development and checks

The repository is being migrated incrementally. The browser workspace is an initial UI and local-persistence slice, not a complete processing application. Native Tauri/Rust hosts and local media workers are not yet present, so there is no complete native application build command at this stage.

Useful checks when working from a local clone:

    python scripts/ci/validate_repository.py
    python scripts/ci/validate_release_readiness.py
    python scripts/ci/validate_installation_docs.py

The full CI workflow includes additional architecture, media fixture, platform matrix, and lifecycle contract checks. Contract checks do not replace real device or native end-to-end testing.

Media fixture commands and FFmpeg-dependent tests are documented in [cross-platform integration](docs/testing/cross-platform-integration.md).

## Browser edition

Open the GitHub Pages URL configured in the repository's Pages settings. The root page remains the Device Lab; open the [`ViralCut workspace`](app/) for the initial application interface. Keep the browser foregrounded and the device awake while using browser diagnostics. A browser tab may be suspended when backgrounded or when the screen locks. The workspace saves files in browser storage, but it does not yet run AI processing or background jobs.

See the [installation guide](docs/release/installation-guide.md) and [first-run troubleshooting](docs/release/first-run-troubleshooting.md).

## Privacy and security

Do not commit source videos, audio, generated clips, model weights, credentials, private tokens, or signing keys. Review [SECURITY.md](SECURITY.md) before reporting a vulnerability. Report exploitable issues privately through GitHub's repository Security tab.

## Releases

The current release workflow can create a **draft source archive** only, subject to a version-matched dated changelog entry and release checks. A source archive is not an APK or desktop installer. Verify its SHA-256 checksum and GitHub provenance attestation before trusting it.

Read the [release readiness status](docs/release/release-readiness.md) before treating any platform as supported. See the [project completion report](docs/release/project-completion-report.md) for the roadmap outcome and [maintainer handover](docs/release/maintainer-handover.md) for remaining implementation priorities and source-release operations. Native packages must not be announced until their builds, signing, installation, media pipeline, and platform-specific tests have passed.


## Local speech recognition

ViralCut has selected [whisper.cpp](https://github.com/ggml-org/whisper.cpp) as its first offline speech-recognition engine, with the multilingual Whisper Tiny model as the initial baseline. The shared adapter boundary is in [app/speech/speech-engine.js](app/speech/speech-engine.js), and the decision and resource estimates are documented in [local speech recognition](docs/architecture/speech-recognition-engine.md). The model download/cache is implemented. The pinned whisper.cpp WebAssembly runtime is built during the GitHub Pages deployment from upstream v1.9.6 with Emscripten 7.0.5, then served from the same origin. The app initializes the verified model in a dedicated worker when cross-origin isolation is available. The worker does not yet perform transcription. No model weights or generated runtime binaries are stored in Git.


The workspace also includes a local Whisper Tiny model manager. Users can download the pinned multilingual model, verify its SHA-256 checksum, and store it in a dedicated IndexedDB model cache. This downloads model weights into IndexedDB. The Pages workflow builds and deploys the local WebAssembly runtime separately; model initialization is available when that runtime has been deployed and the browser supports cross-origin isolation. Transcription remains a later step.
