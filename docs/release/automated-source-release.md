# Automated source release pipeline

Phase 14, Step 139

## Trigger and output

The workflow `.github/workflows/release.yml` runs when a semantic-version tag such as `v0.1.0` is pushed, or when manually dispatched with a semantic-version tag selected as the workflow ref. It validates the repository and release architecture before creating a source snapshot.

The workflow creates a **draft GitHub Release**, not a public release. A maintainer must review the draft and publish it deliberately.

Attached files:
- `ViralCut-vX.Y.Z-source.tar.gz`: Git-tracked source snapshot from the tagged commit.
- `ViralCut-vX.Y.Z-source.tar.gz.sha256`: SHA-256 checksum for integrity verification.
- `release-metadata.json`: tag, source commit, artifact hash, build time, and explicit artifact classification.

## What this pipeline does not build

The archive is a source snapshot, not a compiled browser bundle, APK, Windows installer, macOS app, or Linux package. Native application jobs are intentionally absent until the corresponding native host scaffolds, pinned toolchains, signing setup, and release gates exist.

GitHub Pages remains deployed by the independent `.github/workflows/pages.yml` workflow. This release workflow does not modify Pages or upload video content.

## Release procedure

1. Ensure the desired commit is on `main` and its CI checks have been reviewed.
2. Create and push a semantic-version tag, for example `git tag v0.1.0` followed by `git push origin v0.1.0`.
3. Review the generated draft release and verify its tag, source commit, archive checksum, and notes.
4. Publish the draft only when the source snapshot is intended for distribution.
5. Do not announce native installers until platform-specific build workflows actually produce and verify them.

The workflow requires the repository's GitHub Actions token to have contents write permission. It uses GitHub CLI on the hosted Ubuntu runner to create the draft release. No signing keys, third-party build service, paid AI API, or cloud video-processing service is used.

The release asset is a source archive, not an APK or installer, built from local repository files on the CI runner.
