# ViralCut installation and first-run guide

Phase 14, Step 144

## Current availability

ViralCut currently has an existing GitHub Pages browser edition and a draft-only source release pipeline. The Android, Windows, macOS, and Linux native applications are planned, but their installable packages are not yet available.

Do not install a source archive expecting it to behave like an APK or desktop application. There is no published native installer, and the current repository does not include a web app manifest or service worker that would justify promising an installable/offline PWA experience.

## Open the browser edition

1. Open the ViralCut GitHub Pages URL published in the repository's Pages settings.
2. Use a current browser with local file access and video playback support.
3. Select a video using the page's file picker. The current root page is a Device Lab and capability test, not the finished AI clipping application.
4. Keep the page open and the device awake during browser tests. Browser tabs can be suspended when backgrounded or when the screen locks.
5. Treat browser capability indicators as diagnostics only. They do not certify that a device can process a long video reliably.

The browser edition is designed for local processing. Do not select or use a workflow that uploads private source media to a remote service.

## Android guidance

- Use a current Chrome or other supported Android browser.
- Grant access only to the video file you intend to test.
- Keep the browser in the foreground and the screen awake during current browser-based processing.
- Expect the browser or Android to pause or discard work under memory, battery, thermal, or background pressure.
- Do not rely on the browser edition for screen-off processing or durable background jobs.

The planned native Android app is intended to use a visible foreground media-processing service and recoverable local checkpoints. That native app is not yet available. Force-stopping an eventual app or shutting down the phone cannot be promised to preserve active processing.

## Desktop guidance

Use a current Chrome, Edge, Firefox, or Safari browser on a supported desktop operating system. Select a local video file and keep the browser session open while testing. Browser processing may pause when the tab is suspended or the computer sleeps.

The planned native desktop applications are not yet available. No Windows installer, macOS app bundle, or Linux package should be downloaded or expected from the current source release.

## Source archive is for developers

A GitHub source release named `ViralCut-vX.Y.Z-source.tar.gz` is a source snapshot, not an installable application. It is intended for inspection and development. It does not contain an APK, installer, bundled native media runtime, or certified model package.

Before trusting a source archive:

1. Download the archive and its `.sha256` file from the same GitHub draft or published release.
2. Verify the SHA-256 checksum using the commands in [artifact integrity](artifact-integrity.md).
3. Verify the GitHub build-provenance attestation using the instructions in [provenance protection](provenance-protection.md).
4. Inspect the release tag, source commit, metadata, and known limitations.

A draft release is not a published stable release. Do not use it as an end-user installation package.

## Privacy and storage

Source videos, audio, generated clips, and job data are intended to remain on the device. AI models, when supported by an implemented processing workflow, may require a substantial one-time download and local storage. Review model identity, license, size, and checksum before use.

Keep sufficient free storage for temporary decoded media and exported clips. Do not delete source videos to make room for a test unless you have a separate backup.

## Support status

A platform should be considered supported for a release only after its native package, installation, media pipeline, export integrity, recovery behavior, and platform-specific release gates have been tested. A browser feature check or a successful page load is not equivalent to that evidence.
