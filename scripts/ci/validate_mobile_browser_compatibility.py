#!/usr/bin/env python3
"""Validate mobile-browser compatibility coverage; does not run device tests."""

import json
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[2]
MATRIX = ROOT / "tests" / "platform-matrix.json"
PLAN = ROOT / "docs" / "testing" / "mobile-browser-compatibility.md"

REQUIRED_COVERAGE = {
    "responsive-layout", "file-picker", "compatibility-report",
    "foreground-only-limits", "local-download", "chrome-android-stable",
    "samsung-internet-policy", "firefox-android-stable",
    "real-entry-midrange-flagship-devices", "portrait-landscape-rotation",
    "safe-area-virtual-keyboard", "touch-targets-gestures",
    "talkback-accessibility", "android-document-picker",
    "permission-denied-revoked", "large-video-selection",
    "unicode-filenames-document-providers", "codec-container-detection",
    "web-workers-wasm-feature-detection", "webcodecs-webgpu-optional-fallback",
    "low-memory-bounded-processing", "indexeddb-opfs-quota",
    "storage-eviction-private-mode", "download-integrity-cancellation",
    "screen-lock-background-suspension", "tab-discard-process-kill-recovery",
    "battery-saver-thermal-throttle", "browser-restart-recovery",
    "media-resource-cleanup",
}
REQUIRED_EVIDENCE = {
    "device-model-tier", "android-version-build", "browser-name-version",
    "screen-size-density", "ram-gpu-chipset", "battery-thermal-state",
    "free-storage-before-after", "app-commit-build", "media-fixture-id",
    "test-case-id", "api-capability-report", "codec-processing-path",
    "download-output-verification", "test-results", "logs",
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

    targets = [p for p in data.get("platforms", []) if p.get("id") == "mobile-browser"]
    if len(targets) != 1:
        fail("exactly one mobile-browser target is required")
    target = targets[0]

    missing = sorted(REQUIRED_COVERAGE - set(target.get("coverage", [])))
    if missing:
        fail("mobile-browser target is missing coverage: " + ", ".join(missing))
    missing = sorted(REQUIRED_EVIDENCE - set(target.get("requiredEvidence", [])))
    if missing:
        fail("mobile-browser target is missing evidence fields: " + ", ".join(missing))

    if target.get("platform") != "Android" or target.get("runtime") != "browser":
        fail("mobile-browser target must remain Android browser runtime")

    if not PLAN.is_file():
        fail("docs/testing/mobile-browser-compatibility.md is missing")
    plan = PLAN.read_text(encoding="utf-8").lower()
    for phrase in ("not evidence that any mobile browser", "chrome for android", "samsung internet", "firefox for android", "talkback", "screen-off", "real-device"):
        if phrase not in plan:
            fail(f"mobile-browser test plan must explicitly cover: {phrase}")

    notes = target.get("notes", "").lower()
    if "foreground" not in notes or "screen-off" not in notes:
        fail("mobile-browser target must disclose foreground-only and screen-off limitations")

    print("PASS: mobile-browser coverage and evidence requirements are complete")
    print("PASS: Android browser plan discloses real-device and lifecycle limitations")
    print("NOTE: this validates the plan only; it does not execute mobile browser tests.")


if __name__ == "__main__":
    main()
