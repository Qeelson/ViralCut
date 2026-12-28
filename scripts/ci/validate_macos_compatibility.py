#!/usr/bin/env python3
"""Validate macOS desktop compatibility coverage; does not run Mac tests."""

import json
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[2]
MATRIX = ROOT / "tests" / "platform-matrix.json"
PLAN = ROOT / "docs" / "testing" / "macos-desktop-compatibility.md"

REQUIRED_COVERAGE = {
    "install-launch", "file-access", "decode", "encode", "gpu-fallback",
    "minimized-processing", "pause-resume", "recovery", "low-storage",
    "export-integrity", "apple-silicon", "intel-architecture-policy",
    "app-bundle-signing", "hardened-runtime", "notarization-gatekeeper",
    "sandbox-file-access", "security-scoped-access", "unicode-paths",
    "apfs-external-volumes", "videotoolbox-decode-encode", "metal-gpu-fallback",
    "app-nap-background", "sleep-wake-recovery", "forced-quit-recovery",
    "low-storage-recovery", "retina-multidisplay", "voiceover-accessibility",
}
REQUIRED_EVIDENCE = {
    "mac-model", "cpu-architecture", "macos-version-build", "memory-gpu",
    "filesystem-volume-type", "app-build", "renderer-version",
    "ffmpeg-version-build", "signing-notarization-result", "permission-prompts",
    "media-fixture-id", "test-case-id", "codec-gpu-path",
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

    targets = [p for p in data.get("platforms", []) if p.get("id") == "macos-desktop"]
    if len(targets) != 1:
        fail("exactly one macos-desktop target is required")
    target = targets[0]

    missing = sorted(REQUIRED_COVERAGE - set(target.get("coverage", [])))
    if missing:
        fail("macOS target is missing coverage: " + ", ".join(missing))
    missing = sorted(REQUIRED_EVIDENCE - set(target.get("requiredEvidence", [])))
    if missing:
        fail("macOS target is missing evidence fields: " + ", ".join(missing))

    if not PLAN.is_file():
        fail("docs/testing/macos-desktop-compatibility.md is missing")
    plan = PLAN.read_text(encoding="utf-8").lower()
    for phrase in ("not evidence that macos has passed", "apple silicon", "notarization", "security-scoped", "videotoolbox", "app nap", "voiceover", "hosted ci"):
        if phrase not in plan:
            fail(f"macOS test plan must explicitly cover: {phrase}")

    if "blocked" not in target.get("notes", "").lower():
        fail("macOS target must disclose current host-integration blockers")

    print("PASS: macOS desktop coverage and evidence requirements are complete")
    print("PASS: macOS test plan discloses host and physical-test limitations")
    print("NOTE: this validates the plan only; it does not execute Mac compatibility tests.")


if __name__ == "__main__":
    main()
