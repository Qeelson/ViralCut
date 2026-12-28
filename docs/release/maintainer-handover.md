# ViralCut maintainer handover

Phase 14, Step 147

## Handover status

ViralCut is handed over as an actively developed repository with a Device Lab, architecture and contract specifications, test scaffolding, and guarded source-release automation. It is **not a finished AI clipping product and is not ready for a native production release**.

Repository: https://github.com/Qeelson/ViralCut

The repository and its Git history must be preserved. Keep GitHub Pages available while the product is implemented. Do not replace the Device Lab until the replacement application has reached feature parity for the diagnostics that still matter.

## What is present

- Existing GitHub Pages Device Lab with browser capability checks and local media diagnostics.
- Written product architecture, processing-job contract, platform adapters, resource and lifecycle policies.
- Test fixtures, contract validators, compatibility plans, and CI configuration.
- Security policy, dependency review configuration, source archive checksum verification, and provenance workflow.
- Release installation guidance, troubleshooting, readiness gates, and final repository audit.
- Draft-only source snapshot release workflow. It does not compile or package native apps.

## What is not present

- Complete AI long-video-to-short-clips application workflow.
- Shared production frontend and native host application scaffolds.
- Direct local audio extraction pipeline for all supported platforms.
- Complete transcription, highlight ranking, face tracking/reframing, editing, and rendering pipeline.
- Native Android foreground processing service and recoverable background job runner.
- Native Windows, macOS, or Linux local workers and installers.
- Signed native packages, notarization, and physical-device/OS certification.

Do not describe a documented contract or a static validator as an implemented production feature.

## Recommended implementation order after this handover

1. Establish the shared frontend and job orchestration against the existing documented job schema.
2. Build one end-to-end local media path on desktop first: import, direct audio extraction, transcription, candidate selection, preview, render, and verified export.
3. Add Android-native integration with a foreground processing service, local persistence, checkpoints, cancellation, and restart recovery.
4. Add platform-specific desktop workers and lifecycle recovery for Windows, macOS, and Linux.
5. Add resource-aware scheduling, model caching, GPU/CPU fallback, thermal behavior, and storage controls.
6. Run the full real-device and operating-system matrix, including the Pixel 6 Pro plus lower-resource Android devices and tablets.
7. Only then prepare platform-specific signing, installers, release workflows, and production support declarations.

Keep each implementation step scoped, preserve existing Pages diagnostics, and do not claim support until the evidence for that platform is recorded.

## Source release operator checklist

A source snapshot is a developer artifact, not an end-user installer.

- [ ] Confirm the intended commit is reviewed and on `main`.
- [ ] Replace the Unreleased changelog template with real entries and create a dated heading matching the exact semantic-version tag.
- [ ] Review CI results and the release readiness report. Static checks alone are insufficient.
- [ ] Create and push the matching version tag.
- [ ] Inspect the generated draft release, tag, source commit, metadata, and release notes.
- [ ] Verify the archive SHA-256 checksum.
- [ ] Verify the GitHub build-provenance attestation.
- [ ] Publish the draft only after maintainer approval.
- [ ] Describe the artifact accurately as a source snapshot. Do not call it an APK, desktop app, or stable native release.

Never create a release tag just to test the workflow. The current changelog contains only the Unreleased template and is not ready for a versioned release.

## Device and product validation still required

- [ ] Verify local media import and supported codec behavior on each declared platform.
- [ ] Verify direct audio extraction without real-time video playback.
- [ ] Verify transcription quality and local model storage/licensing.
- [ ] Verify meaningful highlight selection and user control over clip boundaries.
- [ ] Verify portrait reframing and face tracking where available.
- [ ] Verify full-length rendering, audio/video synchronization, and export playback.
- [ ] Verify pause, cancel, crash recovery, storage exhaustion, low memory, heat, and OS background restrictions.
- [ ] Verify screen-off Android operation only through the native foreground service; browser behavior is not evidence.
- [ ] Record tested device/OS, app commit, model versions, artifact hashes, results, and known limitations.

## Operational constraints

- Keep source media and generated outputs local. Do not add paid processing APIs or hosted video-processing services.
- Treat downloaded models as versioned, licensed, checksummed local assets.
- Never commit media samples, model weights, private credentials, tokens, or signing keys.
- Keep Pages deployment independent from native release work.
- Do not delete or recreate the repository or rewrite its Git history.
- Do not promise processing continues after force-stop, shutdown, or operating-system termination.

## Verification disclosure

This handover documents repository state and next actions. It does not claim that CI has passed, a release has been published, a native build exists, or physical-device tests have been performed. The final project report must distinguish committed work from unverified runtime behavior.
