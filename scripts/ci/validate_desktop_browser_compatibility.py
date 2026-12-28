#!/usr/bin/env python3
"""Validate desktop-browser compatibility coverage; does not run browser tests."""

import json
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[2]
MATRIX = ROOT / "tests" / "platform-matrix.json"
PLAN = ROOT / "docs" / "testing" / "desktop-browser-compatibility.md"

REQUIRED_COVERAGE = {
    "responsive-layout", "file-picker", "compatibility-report",
    "foreground-only-limits", "local-download", "chrome-stable",
    "edge-stable", "firefox-stable-esr", "safari-webkit-macos",
    "windows-macos-linux-pairs", "secure-context", "file-picker-drag-drop",
    "unicode-filenames", "web-workers", "webassembly-simd-threads-policy",
    "sharedarraybuffer-isolation-detection", "webcodecs-feature-detection",
    "webgpu-self-test-fallback", "mediarecorder-audio-context",
    "codec-demux-decode", "indexeddb-opfs-quota",
    "storage-eviction-private-mode", "persistent-storage-permission",
    "file-system-access-policy", "large-download-integrity",
    "tab-hidden-visible", "tab-discard-reload-recovery",
    "sleep-wake-lifecycle", "worker-cancellation-cleanup",
    "keyboard-screen-reader-accessibility", "zoom-high-dpi-multidisplay",
    "offline-transition",
}
REQUIRED_EVIDENCE = {
    "browser-name-version-build", "os-version-build", "cpu-ram-gpu-driver",
    "app-commit-build", "media-fixture-id", "test-case-id",
    "api-capability-report", "codec-decode-path", "storage-quota-before-after",
    "download-output-verification", "test-results", "logs", "known-limitations",
}


def fail(message):
    print(f"FAIL: {message}", file=sys.stderr)
    raise SystemExit(1)


def main():
    try:
        data = json.loads(MATRIX.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as error:
        fail(f"cannot read platform matrix: {error}")

    targets = [p for p in data.get("platforms", []) if p.get("id") == "desktop-browser"]
    if len(targets) != 1:
        fail("exactly one desktop-browser target is required")
    target = targets[0]

    missing = sorted(REQUIRED_COVERAGE - set(target.get("coverage", [])))
    if missing:
        fail("desktop-browser target is missing coverage: " + ", ".join(missing))
    missing = sorted(REQUIRED_EVIDENCE - set(target.get("requiredEvidence", [])))
    if missing:
        fail("desktop-browser target is missing evidence fields: " + ", ".join(missing))

    if not PLAN.is_file():
        fail("docs/testing/desktop-browser-compatibility.md is missing")
    plan = PLAN.read_text(encoding="utf-8").lower()
    for phrase in ("not evidence that any browser has passed", "chrome", "firefox", "safari", "webcodecs", "webgpu", "indexeddb", "screen-off", "github pages"):
        if phrase not in plan:
            fail(f"desktop-browser test plan must explicitly cover: {phrase}")

    notes = target.get("notes", "").lower()
    if "foreground" not in notes or "screen-off" not in notes:
        fail("desktop-browser target must disclose foreground-only and screen-off limitations")

    print("PASS: desktop-browser coverage and evidence requirements are complete")
    print("PASS: browser plan discloses lifecycle and background-processing limits")
    print("NOTE: this validates the plan only; it does not execute browser compatibility tests.")


if __name__ == "__main__":
    main()
