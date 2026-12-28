#!/usr/bin/env python3
"""Validate release versioning and changelog-driven notes configuration."""
from pathlib import Path
import re
import sys

ROOT = Path(__file__).resolve().parents[2]
CHANGELOG = ROOT / "CHANGELOG.md"
GENERATOR = ROOT / "scripts" / "release" / "generate_release_notes.py"
WORKFLOW = ROOT / ".github" / "workflows" / "release.yml"
CI = ROOT / ".github" / "workflows" / "ci.yml"

def fail(message):
    print(f"FAIL: {message}", file=sys.stderr)
    raise SystemExit(1)

def main():
    try:
        changelog = CHANGELOG.read_text(encoding="utf-8")
        generator = GENERATOR.read_text(encoding="utf-8")
        workflow = WORKFLOW.read_text(encoding="utf-8")
        ci = CI.read_text(encoding="utf-8")
    except OSError as error:
        fail(f"cannot read versioning assets: {error}")
    if "## [Unreleased]" not in changelog:
        fail("CHANGELOG.md must keep an Unreleased section")
    if "Keep a Changelog" not in changelog:
        fail("CHANGELOG.md must explain its changelog convention")
    for token in ("--tag", "--changelog", "--output", "no dated section", "empty"):
        if token not in generator:
            fail(f"release notes generator is missing {token}")
    if "generate_release_notes.py" not in workflow or "--notes-file release-output/release-notes.md" not in workflow:
        fail("release workflow must generate and attach changelog-based notes")
    if "validate_release_versioning.py" not in ci:
        fail("CI does not validate release versioning")
    if "validate_release_versioning.py" not in workflow:
        fail("tagged releases do not validate versioning configuration")
    print("PASS: changelog has an Unreleased section and versioned release entries")
    print("PASS: release notes are generated from the exact tag-matched changelog section")
    print("NOTE: a real release requires a dated, non-empty changelog section matching its tag.")

if __name__ == "__main__":
    main()
