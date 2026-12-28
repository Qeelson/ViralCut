#!/usr/bin/env python3
"""Validate repository security policy and dependency-review configuration."""
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[2]
SECURITY = ROOT / "SECURITY.md"
DEPENDABOT = ROOT / ".github" / "dependabot.yml"
REVIEW = ROOT / ".github" / "workflows" / "dependency-review.yml"
CI = ROOT / ".github" / "workflows" / "ci.yml"
RELEASE = ROOT / ".github" / "workflows" / "release.yml"

def fail(message):
    print(f"FAIL: {message}", file=sys.stderr)
    raise SystemExit(1)

def main():
    try:
        security = SECURITY.read_text(encoding="utf-8").lower()
        dependabot = DEPENDABOT.read_text(encoding="utf-8").lower()
        review = REVIEW.read_text(encoding="utf-8")
        ci = CI.read_text(encoding="utf-8")
        release = RELEASE.read_text(encoding="utf-8")
    except OSError as error:
        fail(f"cannot read security assets: {error}")

    for phrase in ("report a vulnerability", "private report", "do not commit credentials",
                   "on-device", "sha-256", "build-provenance"):
        if phrase not in security:
            fail(f"SECURITY.md is missing guidance: {phrase}")
    for token in ("version: 2", "package-ecosystem: github-actions",
                  "directory: /", "interval: weekly"):
        if token not in dependabot:
            fail(f"Dependabot configuration is missing: {token}")
    for token in ("pull_request:", "contents: read", "pull-requests: read",
                  "actions/dependency-review-action@v4", "fail-on-severity: high"):
        if token not in review:
            fail(f"dependency review workflow is missing: {token}")
    if "validate_release_security.py" not in ci:
        fail("CI does not validate the release security configuration")
    if "validate_release_security.py" not in release:
        fail("tagged releases do not validate the release security configuration")
    print("PASS: private vulnerability reporting and local-media security expectations are documented")
    print("PASS: Dependabot weekly GitHub Actions update checks are configured")
    print("PASS: pull requests receive dependency review with high-severity findings blocking the check")
    print("NOTE: this checks configuration only; it does not establish that dependencies are vulnerability-free.")

if __name__ == "__main__":
    main()
