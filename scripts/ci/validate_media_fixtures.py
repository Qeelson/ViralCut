#!/usr/bin/env python3
"""Validate the shared media-fixture manifest and generation recipe; no media is generated."""

import json
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[2]
MANIFEST = ROOT / "tests" / "media-fixtures.json"
MATRIX = ROOT / "tests" / "platform-matrix.json"
GENERATOR = ROOT / "scripts" / "testing" / "generate_media_fixtures.py"

EXPECTED_IDS = {
    "short-h264-aac-1080p", "long-h264-aac-1080p", "hevc-h265-sample",
    "variable-frame-rate-sample", "portrait-video-sample", "no-audio-video-sample",
}


def fail(message):
    print(f"FAIL: {message}", file=sys.stderr)
    raise SystemExit(1)


def main():
    try:
        manifest = json.loads(MANIFEST.read_text(encoding="utf-8"))
        matrix = json.loads(MATRIX.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as error:
        fail(f"cannot read fixture or platform manifest: {error}")

    fixtures = manifest.get("fixtures")
    if not isinstance(fixtures, list):
        fail("fixtures must be an array")
    ids = [item.get("id") for item in fixtures if isinstance(item, dict)]
    if len(ids) != len(fixtures) or len(ids) != len(set(ids)):
        fail("fixture entries must be objects with unique ids")
    if set(ids) != EXPECTED_IDS:
        fail("fixture IDs do not match the six shared cross-platform fixture IDs")

    for item in fixtures:
        if not item.get("file") or not item.get("profile") or not item.get("purpose"):
            fail(f"{item.get('id')} is missing file, profile, or purpose")
        video = item.get("video", {})
        for field in ("codec", "width", "height", "pixelFormat", "durationSeconds"):
            if field not in video:
                fail(f"{item['id']} video metadata is missing {field}")
        if item["id"] == "no-audio-video-sample" and item.get("audio") is not None:
            fail("no-audio fixture must explicitly declare audio as null")
        if item["id"] != "no-audio-video-sample" and not item.get("audio"):
            fail(f"{item['id']} must declare its expected audio stream")

    matrix_ids = {item.get("id") for item in matrix.get("mediaFixtures", [])}
    if matrix_ids != EXPECTED_IDS:
        fail("platform matrix fixture IDs must exactly match the shared fixture manifest")
    if not GENERATOR.is_file():
        fail("local FFmpeg fixture generator is missing")

    checks = manifest.get("verification", [])
    if len(checks) < 4:
        fail("fixture manifest must declare decode, stream, timestamp, and output checks")

    print(f"PASS: {len(ids)} shared fixture definitions")
    print("PASS: platform matrix and fixture manifest IDs match")
    print("PASS: local FFmpeg generator and verification requirements are present")
    print("NOTE: this validates recipes only; it does not generate or decode media.")


if __name__ == "__main__":
    main()
