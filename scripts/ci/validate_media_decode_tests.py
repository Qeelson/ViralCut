#!/usr/bin/env python3
"""Check that the cross-platform FFmpeg decode suite remains wired and documented."""

import json
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[2]
RUNNER = ROOT / "scripts" / "testing" / "run_media_decode_tests.py"
DOC = ROOT / "docs" / "testing" / "media-decoding-tests.md"
MANIFEST = ROOT / "tests" / "media-fixtures.json"
WORKFLOW = ROOT / ".github" / "workflows" / "ci.yml"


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
        fail(f"cannot read decode test assets: {error}")
    ids = {item["id"] for item in manifest.get("fixtures", [])}
    if len(ids) != 6:
        fail("expected six shared fixture definitions")
    for token in ("ffprobe", "-xerror", "sha256", "fixture[\"required\"]", "profile") :
        if token not in runner:
            fail(f"decode runner is missing required check: {token}")
    if "variable-frame-rate" not in doc or "audio" not in doc.lower() or "full decode" not in doc.lower():
        fail("decode test documentation must cover VFR, audio, and full-file decoding")
    if "validate_media_decode_tests.py" not in workflow:
        fail("CI workflow is missing decode-suite contract validation")
    print("PASS: six shared fixture definitions are covered by the FFmpeg decode runner")
    print("PASS: codec metadata, audio presence, full decode, VFR timing, and SHA-256 reporting are defined")
    print("NOTE: this validates test wiring only; it does not run FFmpeg or claim device compatibility.")


if __name__ == "__main__":
    main()
