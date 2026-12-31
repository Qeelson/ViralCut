# ViralCut release architecture and distribution plan

Phase 14, Step 138

## Release principles

- Keep the existing `Qeelson/ViralCut` repository, its Git history, and the GitHub Pages site.
- Processing stays on the user's device. Do not introduce hosted video processing, paid AI APIs, paid rendering services, or a mandatory subscription.
- GitHub Pages is the lightweight browser edition and documentation surface. It is not a native application host and must not claim guaranteed background or screen-off processing.
- Native Android and desktop editions package the same product experience and shared job format while delegating media work to platform-specific local adapters.
- Ship only reproducible, versioned artifacts. Publish checksums and release notes with each downloadable build.
- Never describe a platform as supported until its release gates and required real-device evidence are satisfied.

## Distribution channels

| Target | Planned channel | Processing model | Release state |
| --- | --- | --- | --- |
| Android phones and tablets | Signed APK for direct testing; Play Store only when separately configured and approved | Native local worker and Android foreground media-processing service | Planned; native app scaffold and device certification remain incomplete |
| Windows x64 | Signed installer/package | Local desktop worker | Planned; native host, installer, signing and end-to-end tests remain incomplete |
| macOS Apple Silicon and Intel where supported | Signed, notarized app bundle and disk image | Local desktop worker | Planned; native host, signing, notarization and end-to-end tests remain incomplete |
| Linux x64 initially; ARM64 only after validation | AppImage or supported distro package, with checksums and package metadata | Local desktop worker | Planned; native host, packaging and end-to-end tests remain incomplete |
| Android mobile browser | Existing GitHub Pages site | Foreground, best-effort browser processing | Existing web distribution; not a replacement for native screen-off processing |
| Desktop browser | Existing GitHub Pages site | Foreground, best-effort browser processing | Existing web distribution; browser codec and resource limits apply |

The target manifest in `docs/release/release-targets.json` is the machine-readable planning source. A planned target is not an available download.

## Build and artifact flow

1. Tag a release from a reviewed commit on `main` using semantic versioning, for example `v1.0.0`.
2. Build each platform artifact from pinned toolchains and declared dependencies. Keep platform builds isolated so one failed target cannot silently publish a partial release.
3. Run repository validation, media fixture checks, export verification, and the applicable platform release gates.
4. Sign platform artifacts using the platform's required signing process. Keep signing keys and certificates out of Git, logs, client bundles, and workflow source.
5. Generate SHA-256 checksums, artifact metadata, build provenance, and release notes.
6. Publish only artifacts whose build and release gates succeeded. Clearly label preview/experimental builds and unsupported targets.
7. Preserve the GitHub Pages deployment as a separate static-site workflow. A native release must not replace or disable Pages.

## Version and compatibility policy

- Use one ViralCut product version across the shared UI and job schema; record each platform adapter and bundled media-runtime version separately.
- Treat job schema changes as compatibility-sensitive. Version persisted jobs/checkpoints and define migrations before changing their shape.
- Pin model identifiers, model versions, quantization, and checksums. Models are downloaded directly to the device and cached locally; model licensing and storage requirements must be disclosed.
- Do not silently update a running job's processing engine or model. Apply updates between jobs and preserve recoverable checkpoints.
- State minimum OS/runtime requirements and supported CPU architectures in each release.
- Distinguish stable, preview, and unsupported builds. Do not promise identical codecs, GPU acceleration, speed, or background behavior across devices.

## Privacy, security, and user control

- Source videos, extracted audio, generated clips, captions, and job checkpoints remain local by default.
- No source-media upload, analytics payload containing media, or cloud inference is part of the release design.
- Request only necessary file and notification permissions. Explain why permissions are needed.
- Never delete source videos or completed exports during cleanup. Temporary files and model caches require transparent, user-controlled cleanup.
- Verify artifact checksums and validate downloaded models before loading.
- Do not embed credentials, signing secrets, private tokens, or API keys in the app or repository.

## Release gates

A target may be marked release-ready only when all applicable items are evidenced:

- Clean build from a tagged commit with recorded toolchain versions.
- Platform installation, launch, upgrade, and uninstall tested on supported OS versions.
- Local import, decode, audio extraction, highlight pipeline, rendering, export, and output reopen/decode tested.
- Pause, cancellation, checkpoint recovery, low-storage, low-memory, and thermal behavior tested where supported.
- Android screen-off processing tested through the native foreground service, not inferred from browser behavior.
- Desktop minimized/background processing and sleep/wake recovery tested on each supported OS.
- Signing, package integrity, checksums, permissions, privacy disclosures, and rollback/recovery reviewed.
- Release notes list known limitations and unsupported formats.

## Current implementation status

This document defines the distribution architecture; it does not create installers, upload artifacts, sign applications, or certify devices. The current repository still has a static GitHub Pages deployment. Android and desktop native host integration, packaging, signing, and physical-device validation remain future work. Do not present planned native packages as downloadable or production-ready.

Overall product status: not production-ready.
