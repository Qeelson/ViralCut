# Release artifact integrity and checksum verification

Phase 14, Step 140

## Automated verification

The release workflow verifies the generated source archive before attaching it to a draft GitHub Release. Run the verifier locally with the actual release tag and source commit:

    python scripts/release/verify_release_artifacts.py --archive release-output/ViralCut-v0.1.0-source.tar.gz --checksum release-output/ViralCut-v0.1.0-source.tar.gz.sha256 --metadata release-output/release-metadata.json --tag v0.1.0 --commit "$GITHUB_SHA"

The archive, checksum, and metadata paths must refer to the same build output.

The verifier:
- Recomputes SHA-256 by streaming the archive in bounded blocks and compares it with the checksum file.
- Requires the checksum to name the exact archive being checked.
- Matches product, release tag, source commit, artifact filename, artifact classification, digest, and native-artifact flag against metadata.
- Opens the gzip tar without extracting it, rejects empty archives, absolute paths, traversal paths, paths outside the expected release root, unsafe symlinks/hardlinks, and unsupported entry types.
- Never executes archive contents or changes the source archive.

## What checksum verification proves

A matching SHA-256 digest establishes that the checked file matches the digest in the checksum file. It does not independently prove who built the file or that the source code is safe. Review the GitHub release tag, source commit, workflow run, and release metadata as well. The workflow creates a draft release for human review.

## Manual verification after downloading

On Linux or macOS:

    sha256sum -c ViralCut-v0.1.0-source.tar.gz.sha256

On Windows PowerShell:

    Get-FileHash .\ViralCut-v0.1.0-source.tar.gz -Algorithm SHA256

Compare the displayed hash with the .sha256 file or sha256 field in release-metadata.json. Do not extract an archive whose checksum or metadata does not match.

This step verifies the source archive produced by the current release workflow. It does not add signatures, certify native installers, or claim that an actual release artifact has been generated or downloaded.
