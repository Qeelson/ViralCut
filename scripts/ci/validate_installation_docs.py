#!/usr/bin/env python3
"""Validate user-facing installation and first-run release documentation."""
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[2]
INSTALL = ROOT / "docs" / "release" / "installation-guide.md"
TROUBLE = ROOT / "docs" / "release" / "first-run-troubleshooting.md"
TARGETS = ROOT / "docs" / "release" / "release-targets.json"
ARCH = ROOT / "docs" / "release" / "release-architecture.md"
CI = ROOT / ".github" / "workflows" / "ci.yml"

def fail(message):
    print(f"FAIL: {message}", file=sys.stderr)
    raise SystemExit(1)

def main():
    try:
        install = INSTALL.read_text(encoding="utf-8").lower()
        trouble = TROUBLE.read_text(encoding="utf-8").lower()
        targets = TARGETS.read_text(encoding="utf-8").lower()
        arch = ARCH.read_text(encoding="utf-8").lower()
        ci = CI.read_text(encoding="utf-8")
    except OSError as error:
        fail(f"cannot read installation documentation: {error}")
    for phrase in ("source snapshot", "not an installable application",
                   "screen-off processing", "browser edition", "github pages",
                   "android", "windows", "macos", "linux", "checksum",
                   "build-provenance"):
        if phrase not in install:
            fail(f"installation guide is missing: {phrase}")
    for phrase in ("screen locks", "browser channel", "source archive",
                   "not an apk", "security policy"):
        if phrase not in trouble:
            fail(f"troubleshooting guide is missing: {phrase}")
    if '"status": "planned"' not in targets or "existing-web-channel" not in targets:
        fail("release target manifest does not distinguish planned native targets from existing browser channels")
    if "not create installers" not in arch and "native host integration" not in arch:
        fail("release architecture must disclose native packaging limitations")
    if "validate_installation_docs.py" not in ci:
        fail("CI does not validate installation documentation")
    print("PASS: installation guide accurately distinguishes browser access and planned native packages")
    print("PASS: troubleshooting covers browser lifecycle, local media, and source archive limitations")
    print("NOTE: documentation validation does not certify an installable application or device support.")

if __name__ == "__main__":
    main()
