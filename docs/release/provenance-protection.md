# Release signing and provenance protection

Phase 14, Step 141

## Keyless build provenance

The source release workflow uses GitHub Actions OIDC and the GitHub artifact attestation service to create a signed build-provenance attestation for the exact source archive. It runs only after the archive checksum, metadata, and archive-path checks succeed.

The workflow grants only the permissions needed for this job:
- contents: write, to create the draft GitHub Release.
- id-token: write, so the workflow can request a short-lived OIDC identity token.
- attestations: write, so GitHub can store the signed provenance statement.

The workflow does not store a long-lived signing private key or certificate in the repository. The attestation binds the archive digest to its GitHub Actions build identity and source context. It is separate from the downloadable SHA-256 checksum.

## Verify a downloaded archive

Install and authenticate the GitHub CLI, then run:

    gh attestation verify ViralCut-v0.1.0-source.tar.gz --repo Qeelson/ViralCut

Use the exact archive downloaded from the release. Verification should succeed against the repository's published attestation. If no attestation exists, the artifact must not be treated as provenance-verified.

The release remains a draft until a maintainer reviews the source commit, checksum, provenance result, and release notes.

## Scope and limitations

- This is a signed build-provenance attestation, not a cryptographic signature embedded in the archive.
- It does not sign Android APKs, Windows installers, macOS app bundles, or Linux packages. Those artifacts do not exist in the current release pipeline.
- It does not prove that source code is benign or that the build is free of vulnerabilities.
- It does not replace dependency review, protected tags/branches, least-privilege review, or platform-specific code signing.
- Native platform signing and notarization remain release blockers until native build targets exist.

No signing secrets are added to Git, and video processing remains local to the user's device.
