# ViralCut

ViralCut is planned as a local-first, cross-platform AI video clipping application. Its goal is to turn long videos into useful short clips on the user's own device, with shared job semantics across Android, Windows, macOS, and Linux.

**Current status: active implementation, not release-ready.** The repository root remains the Device Lab and the browser workspace lives under [`/app/`](app/). The workspace now includes local transcription and highlight suggestions, frame analysis, crop guides, WebM clip rendering/export, caption burn-in, and a persistent on-device clips library. Source-level implementation is ahead of runtime verification: builds, inference, rendering, and device compatibility still require testing. A first Kotlin Android host scaffold now exists under [`platforms/android/`](platforms/android/), but its native media engine is not implemented and background processing is not operational yet.

## What exists today

- The existing GitHub Pages Device Lab at the repository root, retained for diagnostics.
- An initial browser workspace at [`app/`](app/) with a responsive application shell, local video library, and saved clipping-project settings using shared processing job contract v1.
- A browser worker client/runtime for request-scoped progress, source preflight, bounded container inspection, completion, timeout, and error handling.
- Browser capability checks for WebGPU, WebGL 2, WebCodecs, MediaRecorder, and device hints.
- Local video selection, preview, and basic browser decode/seek checks.
- Local MP4 compressed-audio extraction, AAC decoding through WebCodecs, Float32 PCM storage, and WAV packaging.
- A pinned Whisper Tiny model manager and a GitHub Actions build pipeline for the local whisper.cpp WebAssembly runtime.
- A dedicated local transcription worker that prepares 16 kHz mono audio and retrieves timestamped transcript segments using sequential 110-second chunks with 4-second overlap. The runtime build and inference have not yet been verified on a device.
- Transcript highlight analysis now applies a quality filter for repetitive wording, near-duplicate passages, filler-heavy text, and low-information snippets, while retaining filter counts and per-candidate quality diagnostics.
- Architecture specifications for the shared processing job, cross-platform adapters, local storage, resource policy, background lifecycle, and release distribution.
- Test fixtures, contract tests, compatibility matrices, repository validators, and release workflow configuration.

The first workspace stores source videos and project settings in browser IndexedDB. A dedicated browser worker can receive a saved job and its local source Blob for source preflight and bounded local container inspection. MP4 audio sample extraction, bounded payload validation, AAC decoding where WebCodecs supports it, Float32 PCM storage, and WAV packaging are implemented in source. It does not yet analyze, edit, render, or export clips. These diagnostics and the initial workspace are not proof that a device can process long videos reliably.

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
| Android native | Kotlin host scaffold committed | Native media engine, workspace bridge integration, background recovery, APK build and device certification remain outstanding |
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

Open the GitHub Pages URL configured in the repository's Pages settings. The root page remains the Device Lab; open the [`ViralCut workspace`](app/) for the initial application interface. Keep the browser foregrounded and the device awake while using browser diagnostics. A browser tab may be suspended when backgrounded or when the screen locks. The workspace saves files in browser storage. Local speech transcription is implemented for short audio, but requires a successful Pages runtime build and device verification. Highlight suggestions and WebM clip export are implemented but not yet verified on devices. Reliable background jobs are not yet implemented. Native Android, Windows, macOS, and Linux release packages are not yet built.

See the [installation guide](docs/release/installation-guide.md) and [first-run troubleshooting](docs/release/first-run-troubleshooting.md).

## Privacy and security

Do not commit source videos, audio, generated clips, model weights, credentials, private tokens, or signing keys. Review [SECURITY.md](SECURITY.md) before reporting a vulnerability. Report exploitable issues privately through GitHub's repository Security tab.

## Releases

The current release workflow can create a **draft source archive** only, subject to a version-matched dated changelog entry and release checks. A source archive is not an APK or desktop installer. The Android host source is not yet a tested installable build. Verify its SHA-256 checksum and GitHub provenance attestation before trusting it.

Read the [release readiness status](docs/release/release-readiness.md) before treating any platform as supported. See the [project completion report](docs/release/project-completion-report.md) for the roadmap outcome and [maintainer handover](docs/release/maintainer-handover.md) for remaining implementation priorities and source-release operations. Native packages must not be announced until their builds, signing, installation, media pipeline, and platform-specific tests have passed.


## Local speech recognition

ViralCut has selected [whisper.cpp](https://github.com/ggml-org/whisper.cpp) as its first offline speech-recognition engine, with the multilingual Whisper Tiny model as the initial baseline. The shared adapter boundary is in [app/speech/speech-engine.js](app/speech/speech-engine.js), and the decision and resource estimates are documented in [local speech recognition](docs/architecture/speech-recognition-engine.md). The model download/cache and source-level transcription pipeline are implemented. The Pages workflow builds the pinned whisper.cpp v1.9.6 WebAssembly runtime with Emscripten 7.0.5 and serves it locally. The app initializes the verified model in a dedicated worker, converts local PCM to 16 kHz mono, runs inference, and stores timestamped transcript segments locally. Long recordings are split into sequential 110-second chunks with 4-second overlap. The build and inference have not been run or verified on a device. No model weights or generated runtime binaries are stored in Git.


The workspace also includes a local Whisper Tiny model manager. Users can download the pinned multilingual model, verify its SHA-256 checksum, and store it in a dedicated IndexedDB model cache. This downloads model weights into IndexedDB. The Pages workflow builds and deploys the local WebAssembly runtime separately. The browser must support WASM SIMD and cross-origin isolation. Transcription now supports longer PCM recordings through sequential 110-second chunks with 4-second overlap, subject to local storage and device resources.


Timestamped speech results use the versioned [transcript v1 contract](docs/architecture/transcript-v1.schema.json). Each Whisper segment retains its local audio times and corresponding source-video timeline times, displayed in the workspace. The current single-pass audio source offset is zero; chunk offsets will be applied when long-audio segmentation is added.


Long audio transcription is processed locally in sequential 110-second chunks with 4-second overlap. Chunk timestamps are stitched onto the original recording timeline. The PCM storage limit and device resource constraints still apply.


Speech transcription now offers automatic language detection by default, with a manual language override. The selected mode and resolved language code are stored in the timestamped transcript. Automatic detection uses the first audio chunk to choose the language for the remaining chunks.


Completed speech transcripts are linked to each processing job under its versioned analysis metadata, making language, text, and source-timeline segments available to the upcoming highlight-detection stage.


Completed speech transcripts are attached to each processing job under `analysis.transcription`, with source-video timestamps and language metadata. The shared job contract checks transcript structure before downstream analysis consumes it.


ViralCut includes a first local transcript-highlight analysis pass. It ranks non-overlapping timestamped transcript windows using transparent text signals such as questions, contrast, story cues, explicit takeaways, emotional language, and complete thoughts. Suggestions retain source-video timecodes and supporting transcript text. This is a heuristic candidate finder, not a trained semantic-interest model; review suggestions before choosing clips.


The first meaningful-moment detector is now an explainable local heuristic. It ranks transcript windows using story, contrast, insight, question, emotion, specificity, takeaway and actionable-language cues, plus speech density and complete-thought signals. Overlapping suggestions are filtered, timestamps stay on the source-video timeline, and the results are saved in the processing job for review. It is not a trained semantic model, so candidates must be checked against the original video.


ViralCut now separately identifies potential opening hooks within transcript highlight candidates. It scores questions, curiosity gaps, counterintuitive claims, strong statements, specific stakes, audience relevance and tension, while penalizing generic introductions. Hook text, source timestamps, score and reasons are shown separately. This remains a transcript-only heuristic, not a prediction of real audience retention.


ViralCut now distinguishes transcript passages that appear to tell a story from passages that appear to explain an idea. It looks for event sequences, turning points, conflict and outcomes, as well as questions, reasoning, clarification, examples and conclusions. Results include separate structure scores and matched signals, and are displayed in a dedicated review section. This is a transparent text heuristic, not a guarantee of narrative completeness or factual correctness.


ViralCut now flags potentially emotional and engaging passages using transcript cues for excitement, fear, frustration, surprise, tension, relief, humor and empathy. Each passage has a score, intensity label and matched signals. This is text-only heuristic analysis, not voice-tone or facial-expression detection.


ViralCut now ranks suggested clips with a combined score: transcript signals 45%, opening hook 20%, story or explanation structure 15%, emotional engagement 10%, and pacing plus completeness 10%. Each suggestion displays its score breakdown, making the ranking easier to inspect rather than presenting an unexplained number. The weights are heuristic and are not a prediction of virality.


Suggested clip titles are generated from transcript excerpts, preferring strong opening hooks or the most informative sentence. Each title records its source excerpt and generation method, keeping suggestions grounded in the recognized speech.


Users can now set a per-project target of 1 to 30 clips and a duration range from 5 to 600 seconds before running transcript highlight analysis. Settings are saved locally with the processing job. The analyzer may return fewer clips when the transcript has insufficient distinct eligible passages.


## Local video frame analysis

A project can sample its source video locally without uploading the recording. The workspace uses the browser's native video decoder to seek across the recording and capture up to 24 evenly spaced frames. Each frame is downscaled to 160 × 90 pixels before analysis. ViralCut records average brightness, contrast, colorfulness, and a 64-cell luminance grid. Differences between consecutive grids produce a simple scene-change score, and the strongest sampled changes are surfaced in the project review panel.

The source video remains in local browser storage. Only compact numeric descriptors and timestamps are stored in the processing job; sampled image bitmaps are not retained. Sampling requires a browser that can decode and seek the imported format and may take time on long or high-resolution videos. The current pass also attempts browser-native face detection where the experimental FaceDetector API is available and ranks simple visual-saliency regions based on local contrast and colour. Browser support is inconsistent, and saliency regions are not semantic object recognition. Subject tracking and automatic crop selection remain future stages. Tests and device checks have not been run.
\n\n### Temporal visual tracking\n\nLocal frame analysis associates detected face boxes and heuristic visual regions across adjacent sampled frames. Results include track IDs, observation timestamps, normalized boxes, and persistence summaries. These tracks are approximate bounding-box associations, not identity recognition or semantic object tracking. Browser face-detection support remains optional.\n

### Automatic reframing guide

Local video analysis now calculates a smoothed crop guide for the project's selected output aspect ratio. It prioritizes detected faces, falls back to visual saliency, and otherwise centers the crop. The guide is saved with the job for review. It is not yet a rendered clip or a guarantee of continuous subject framing.

### Android job recovery foundation

The Android host now persists job stage, progress, attempt count, and optional checkpoint data in a versioned SQLite schema. It marks jobs interrupted after process loss and exposes a checkpoint callback contract for a future native engine. Automatic resume and actual Android background media processing are still not implemented.
