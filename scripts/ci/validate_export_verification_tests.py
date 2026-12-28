#!/usr/bin/env python3
"""Validate the cross-platform export verification test contract."""

import json
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[2]
RUNNER = ROOT / "scripts" / "testing" / "run_export_verification_tests.py"
DOC = ROOT / "docs" / "testing" / "export-verification-tests.md"
WORKFLOW = ROOT / ".github" / "workflows" / "ci.yml"
MANIFEST = ROOT / "tests" / "media-fixtures.json"


def fail(message):
    print(f"FAIL: {message}", file=sys.stderr)
    raise SystemExit(1)


def main():
    try:
        manifest = json.loads(MANIFEST.read_text(encoding="utf-8"))
        runner = RUNNER.read_text(encoding="utf-8")
        doc = DOC.read_text(encoding="utf-8")
        workflow = WORKFLOW.read_text(encoding="utf-8")
    except (OSError, json.JSONDecodeError) as error:
        fail(f"cannot read export verification assets: {error}")
    if len(manifest.get("fixtures", [])) != 6:
        fail("expected six shared fixture definitions")
    for token in ("ffprobe", "full export decode", "sha256", "is_symlink", "unexpectedOrPartialFiles", "relative_to"):
        if token not in runner:
            fail(f"export verifier is missing required check: {token}")
    if "validate_export_verification_tests.py" not in workflow:
        fail("CI workflow is missing export verification contract validation")
    for phrase in ("path containment", "partial", "audio", "duration", "local"):
        if phrase not in doc.lower():
            fail(f"documentation is missing {phrase} coverage")
    print("PASS: cross-platform export verification contract is defined")
    print("NOTE: contract validation does not run FFmpeg or validate a device export implementation.")


if __name__ == "__main__":
    main()
