#!/usr/bin/env python3
"""Validate the automated source release workflow without publishing a release."""

from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[2]
WORKFLOW = ROOT / ".github" / "workflows" / "release.yml"
DOC = ROOT / "docs" / "release" / "automated-source-release.md"
PAGES = ROOT / ".github" / "workflows" / "pages.yml"


def fail(message):
    print(f"FAIL: {message}", file=sys.stderr)
    raise SystemExit(1)


def main():
    try:
        workflow = WORKFLOW.read_text(encoding="utf-8")
        doc = DOC.read_text(encoding="utf-8").lower()
        pages = PAGES.read_text(encoding="utf-8")
    except OSError as error:
        fail(f"cannot read release workflow assets: {error}")

    required = (
        'tags:', 'v*', 'contents: write', 'git archive',
        'sha256sum', 'release-metadata.json', 'gh release create',
        '--draft', '--verify-tag', 'scripts/ci/validate_repository.py',
        'scripts/ci/validate_release_architecture.py',
    )
    for token in required:
        if token not in workflow:
            fail(f"release workflow is missing {token}")
    for phrase in ("source snapshot", "not an apk", "draft", "sha-256",
                   "native", "github pages", "local"):
        if phrase not in doc:
            fail(f"release documentation is missing {phrase}")
    if "upload-pages-artifact" not in pages or "deploy-pages" not in pages:
        fail("independent GitHub Pages deployment is missing")
    if "git archive" not in workflow or "artifactType" not in workflow:
        fail("release must identify and package a source snapshot")
    print("PASS: tag/manual triggers, source archive, checksum, provenance, and draft release are defined")
    print("PASS: native installers are not falsely represented as build outputs")
    print("PASS: existing GitHub Pages deployment remains independent")
    print("NOTE: this validates workflow configuration only; it does not create or publish a release.")


if __name__ == "__main__":
    main()
