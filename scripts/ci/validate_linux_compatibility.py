#!/usr/bin/env python3
"""Validate Linux desktop compatibility coverage; does not run Linux tests."""

import json
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[2]
MATRIX = ROOT / "tests" / "platform-matrix.json"
PLAN = ROOT / "docs" / "testing" / "linux-desktop-compatibility.md"

REQUIRED_COVERAGE = {
    "install-launch", "file-access", "decode", "encode", "gpu-fallback",
    "minimized-processing", "pause-resume", "recovery", "low-storage",
    "export-integrity", "ubuntu-lts", "fedora-debian-policy",
    "x86-64-architecture", "arm64-support-policy", "xdg-user-directories",
    "package-format-install", "package-signature-check",
    "runtime-library-diagnostics", "unicode-paths", "symbolic-links",
    "ext4-removable-volumes", "filesystem-atomicity", "vaapi-vdpau-detection",
    "gpu-driver-fallback", "sandbox-device-access",
    "forced-termination-cleanup", "suspend-resume-recovery",
    "low-memory-recovery", "gnome-kde-environments", "wayland-x11",
    "fractional-display-scaling", "screen-reader-accessibility",
}
REQUIRED_EVIDENCE = {
    "distribution-version", "kernel-libc-version", "desktop-environment",
    "display-server", "cpu-architecture", "device-hardware-gpu-driver",
    "filesystem-type", "app-build", "renderer-version", "ffmpeg-version-build",
    "package-format-verification", "media-fixture-id", "test-case-id",
    "codec-gpu-path", "free-storage-before-after", "output-verification",
    "test-results", "known-limitations",
}


def fail(message):
    print(f"FAIL: {message}", file=sys.stderr)
    raise SystemExit(1)


def main():
    try:
        data = json.loads(MATRIX.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as error:
        fail(f"cannot read platform matrix: {error}")

    targets = [p for p in data.get("platforms", []) if p.get("id") == "linux-desktop"]
    if len(targets) != 1:
        fail("exactly one linux-desktop target is required")
    target = targets[0]

    missing = sorted(REQUIRED_COVERAGE - set(target.get("coverage", [])))
    if missing:
        fail("Linux target is missing coverage: " + ", ".join(missing))
    missing = sorted(REQUIRED_EVIDENCE - set(target.get("requiredEvidence", [])))
    if missing:
        fail("Linux target is missing evidence fields: " + ", ".join(missing))

    if not PLAN.is_file():
        fail("docs/testing/linux-desktop-compatibility.md is missing")
    plan = PLAN.read_text(encoding="utf-8").lower()
    for phrase in ("not evidence that linux has passed", "ubuntu", "fedora", "xdg", "wayland", "va-api", "screen-reader", "hosted ci"):
        if phrase not in plan:
            fail(f"Linux test plan must explicitly cover: {phrase}")

    if "blocked" not in target.get("notes", "").lower():
        fail("Linux target must disclose current host-integration blockers")

    print("PASS: Linux desktop coverage and evidence requirements are complete")
    print("PASS: Linux test plan discloses host and physical-test limitations")
    print("NOTE: this validates the plan only; it does not execute Linux compatibility tests.")


if __name__ == "__main__":
    main()
