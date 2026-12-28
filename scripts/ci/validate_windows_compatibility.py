#!/usr/bin/env python3
"""Validate Windows desktop compatibility coverage; does not run Windows tests."""

import json
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[2]
MATRIX = ROOT / "tests" / "platform-matrix.json"
PLAN = ROOT / "docs" / "testing" / "windows-desktop-compatibility.md"

REQUIRED_COVERAGE = {
    "install-launch", "file-access", "decode", "encode", "gpu-fallback",
    "minimized-processing", "pause-resume", "recovery", "low-storage",
    "export-integrity", "unicode-paths", "long-paths", "ntfs-permissions",
    "read-only-source", "file-lock-retry", "ffmpeg-resolution",
    "no-shell-process-launch", "codec-fallback", "sleep-resume",
    "disk-full-recovery", "atomic-publication", "display-scaling",
    "keyboard-accessibility",
}
REQUIRED_EVIDENCE = {
    "windows-edition-build", "device-model", "cpu-ram-gpu-driver",
    "filesystem", "app-build", "renderer-version", "ffmpeg-version-build",
    "media-fixture-id", "test-case-id", "gpu-or-cpu-path",
    "free-storage-before-after", "output-verification", "test-results",
    "known-limitations",
}


def fail(message):
    print(f"FAIL: {message}", file=sys.stderr)
    raise SystemExit(1)


def main():
    try:
        data = json.loads(MATRIX.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as error:
        fail(f"cannot read platform matrix: {error}")

    windows = [p for p in data.get("platforms", []) if p.get("id") == "windows-desktop"]
    if len(windows) != 1:
        fail("exactly one windows-desktop target is required")
    target = windows[0]

    missing_coverage = sorted(REQUIRED_COVERAGE - set(target.get("coverage", [])))
    if missing_coverage:
        fail("Windows target is missing coverage: " + ", ".join(missing_coverage))

    missing_evidence = sorted(REQUIRED_EVIDENCE - set(target.get("requiredEvidence", [])))
    if missing_evidence:
        fail("Windows target is missing evidence fields: " + ", ".join(missing_evidence))

    if not PLAN.is_file():
        fail("docs/testing/windows-desktop-compatibility.md is missing")
    plan = PLAN.read_text(encoding="utf-8").lower()
    for phrase in ("not evidence that windows has passed", "hosted github actions", "unicode", "ntfs", "gpu", "recovery"):
        if phrase not in plan:
            fail(f"Windows test plan must explicitly cover: {phrase}")

    if "blocked" not in target.get("notes", "").lower():
        fail("Windows target must disclose current host-integration blockers")

    print("PASS: Windows desktop coverage and evidence requirements are complete")
    print("PASS: Windows test plan discloses host and physical-test limitations")
    print("NOTE: this validates the plan only; it does not execute Windows compatibility tests.")


if __name__ == "__main__":
    main()
