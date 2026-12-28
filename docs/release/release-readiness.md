# ViralCut release readiness and final release gates

Phase 14, Step 145

## Current decision

**No native platform is production-release-ready.** The current release plan distinguishes a source-code snapshot, the existing limited browser channel, and future native applications. Passing repository configuration checks does not certify an installable application, media quality, performance, or device compatibility.

The machine-readable source of truth is [release-readiness.json](release-readiness.json). It deliberately records blocked targets and their outstanding blockers. Do not change a target to ready merely because a workflow or static validator passes.

## Channel status

| Channel | Current status | What can be distributed |
| --- | --- | --- |
| Source snapshot | Conditional, draft only | Git source archive, not an installer |
| Android browser | Existing, limited | GitHub Pages foreground browser edition |
| Desktop browser | Existing, limited | GitHub Pages foreground browser edition |
| Android native | Blocked, not built | Nothing yet |
| Windows native | Blocked, not built | Nothing yet |
| macOS native | Blocked, not built | Nothing yet |
| Linux native | Blocked, not built | Nothing yet |

The browser edition does not guarantee screen-off processing, native background execution, or consistent codecs and performance across devices. Native Android and desktop distribution requires the platform host, local worker, packaging, signing, and release evidence described in the release architecture.

## Mandatory release gate groups

A maintainer must review every applicable group for the target being released:

1. **Source and version:** reviewed tagged commit, valid semantic version, matching dated and non-empty changelog entry, and recorded source metadata.
2. **Build and platform:** reproducible native build using pinned toolchains, installation lifecycle evidence, supported OS and CPU matrix, and platform background lifecycle tests.
3. **Media pipeline:** local import, decode, audio extraction, transcription, highlight selection, reframing, render, reopen/decode, cancellation, checkpoint recovery, and resource-pressure evidence.
4. **Security and integrity:** dependency and secret review, checksum, provenance, platform signing/notarization where required, permissions, and local privacy disclosures.
5. **Release operations:** accurate notes and known limitations, rollback/recovery guidance, verified installation instructions, and explicit maintainer approval.

A check that is not applicable must be justified in the release record. Missing evidence is a failed gate, not an assumed pass. Do not publish a partially built multi-platform release as if every target were supported.

## Source snapshot publication

The existing automated workflow creates a **draft** source release. Before publishing it, a maintainer must verify the exact tag and commit, confirm the version-matched changelog entry, inspect generated notes, verify the SHA-256 checksum and GitHub provenance attestation, and approve the draft.

This source archive is for developers. It is not an APK, EXE/MSI, DMG, AppImage, or end-user installer. A successful source release must not be described as completion of native app distribution.

## Native release approval

For each native platform separately:

- Resolve every blocker in the readiness manifest.
- Attach reproducible build and test evidence for the exact release commit.
- Verify platform package signing and artifact integrity.
- Confirm install, upgrade, uninstall, media processing, export, recovery, and background behavior on the declared support matrix.
- Publish only the targets that passed. Keep unsupported targets clearly marked as unavailable.
- Record the approver, date, commit, artifact hashes, tested OS/device matrix, and remaining known limitations.

## Stop-ship conditions

Do not publish or announce a target as stable if its artifact is missing, checksum or provenance verification fails, required signing is absent, local-media privacy claims are not verified, a critical media pipeline test fails, or platform-specific lifecycle behavior is untested. Never imply that browser behavior proves native background processing.

## Scope and limitations

This readiness plan defines release gates and the current status. It does not execute physical-device tests, generate native installers, certify the Pixel 6 Pro or other devices, publish a release, or change the existing GitHub Pages deployment.
