# Security policy

## Supported code

Security fixes are prioritized for the latest code on the `main` branch. Older commits and draft source releases may not receive fixes.

## Reporting a vulnerability

Please do not publish exploitable vulnerability details in a public issue or pull request. Use GitHub's **Report a vulnerability** option on this repository's Security tab to send a private report.

Include, when safe:
- A concise description and affected file or component.
- Reproduction steps or a proof of concept that does not expose real user data.
- The impact and any practical mitigation.
- The affected commit, release tag, operating system, and browser or native runtime version.

Do not include private videos, access tokens, passwords, signing keys, or other personal data in a report.

Please allow maintainers reasonable time to investigate and prepare a fix before public disclosure. Do not test against systems or data you do not own or have permission to use.

## Supply-chain and privacy expectations

- Video and audio processing is intended to remain on the user's device. Do not introduce source-media uploads or remote processing dependencies.
- Do not commit credentials, private keys, access tokens, or local user media.
- Review dependency changes for known vulnerabilities, license compatibility, maintenance status, and necessity.
- Prefer maintained, pinned or lockfile-resolved dependencies. Keep GitHub Actions updated through Dependabot and review workflow permission changes.
- Report suspicious release artifacts. Verify SHA-256 checksums and GitHub build-provenance attestations before trusting a source archive.

Automated dependency review is a signal for maintainers, not proof that code or dependencies are safe.

The browser workspace is designed for on-device processing. Downloading the speech model still requires a network request.
