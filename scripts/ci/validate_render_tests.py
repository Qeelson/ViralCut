#!/usr/bin/env python3
"""Validate the shared cross-platform render test contract."""

import json
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[2]
RUNNER = ROOT / "scripts" / "testing" / "run_render_tests.py"
DOC = ROOT / "docs" / "testing" / "rendering-tests.md"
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
        fail(f"cannot read render test assets: {error}")
    fixtures = manifest.get("fixtures", [])
    if len(fixtures) != 6:
        fail("expected six shared media fixture definitions")
    for token in ("libx264", "yuv420p", "ffprobe", "full output decode", "outputSha256", "faststart"):
        if token not in runner:
            fail(f"render runner is missing required verification: {token}")
    if "validate_render_tests.py" not in workflow:
        fail("CI workflow is missing render test contract validation")
    for phrase in ("portrait", "no-audio", "duration", "local"):
        if phrase not in doc.lower():
            fail(f"render test documentation is missing {phrase} coverage")
    print("PASS: shared fixture render coverage and output verification are defined")
    print("NOTE: this validates the test contract only; it does not encode media or test native renderers.")


if __name__ == "__main__":
    main()
