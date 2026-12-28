#!/usr/bin/env python3
"""Validate the cross-platform audio extraction test contract."""

import json
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[2]
RUNNER = ROOT / "scripts" / "testing" / "run_audio_extraction_tests.py"
DOC = ROOT / "docs" / "testing" / "audio-extraction-tests.md"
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
        fail(f"cannot read audio test assets: {error}")
    audio_fixtures = [x for x in manifest.get("fixtures", []) if x.get("audio") is not None]
    silent_fixtures = [x for x in manifest.get("fixtures", []) if x.get("audio") is None]
    if not audio_fixtures or not silent_fixtures:
        fail("fixture manifest must include both audio and no-audio sources")
    for token in ("pcm_s16le", "-map", "-vn", "sampleRate", "channels", "duration", "sourceSha256", "outputSha256"):
        if token not in runner:
            fail(f"audio runner is missing required verification: {token}")
    if "validate_audio_extraction_tests.py" not in workflow:
        fail("CI workflow is missing audio extraction contract validation")
    if "no-audio" not in doc.lower() or "duration" not in doc.lower() or "local" not in doc.lower():
        fail("audio test documentation must cover no-audio sources, duration, and local processing")
    print(f"PASS: {len(audio_fixtures)} audio fixtures and {len(silent_fixtures)} no-audio fixture are covered")
    print("PASS: PCM format, sample rate, channels, duration, and SHA-256 evidence are specified")
    print("NOTE: contract validation does not execute FFmpeg or prove native-device audio compatibility.")


if __name__ == "__main__":
    main()
