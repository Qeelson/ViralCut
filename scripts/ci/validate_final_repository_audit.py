#!/usr/bin/env python3
"""Audit core ViralCut repository entry points and honest release status."""
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[2]
REQUIRED = (
    "README.md",
    "index.html",
    "SECURITY.md",
    ".github/workflows/pages.yml",
    ".github/workflows/ci.yml",
    ".github/workflows/release.yml",
    "docs/architecture/application-structure.md",
    "docs/architecture/processing-job-format.md",
    "docs/testing/cross-platform-integration.md",
    "docs/release/installation-guide.md",
    "docs/release/first-run-troubleshooting.md",
    "docs/release/release-readiness.md",
    "docs/release/release-readiness.json",
    "docs/release/final-repository-audit.md",
    "scripts/ci/validate_release_readiness.py",
)

def fail(message):
    print(f"FAIL: {message}", file=sys.stderr)
    raise SystemExit(1)

def main():
    missing = [path for path in REQUIRED if not (ROOT / path).is_file()]
    if missing:
        fail("required audit entry points are missing: " + ", ".join(missing))
    readme = (ROOT / "README.md").read_text(encoding="utf-8").lower()
    audit = (ROOT / "docs/release/final-repository-audit.md").read_text(encoding="utf-8").lower()
    pages = (ROOT / ".github/workflows/pages.yml").read_text(encoding="utf-8")
    release = (ROOT / ".github/workflows/release.yml").read_text(encoding="utf-8")
    targets = (ROOT / "docs/release/release-readiness.json").read_text(encoding="utf-8")
    for phrase in ("device lab", "not yet built", "source archive", "github pages", "local processing"):
        if phrase not in readme:
            fail(f"README is missing accurate project status: {phrase}")
    for phrase in ("no root readme", "not production-ready", "no ci result", "changelog currently contains only the unreleased template"):
        if phrase not in audit:
            fail(f"final audit report is missing finding: {phrase}")
    if "Deploy ViralCut to GitHub Pages" not in pages:
        fail("existing GitHub Pages workflow is missing or unexpectedly replaced")
    if "gh release create" not in release or "--draft" not in release:
        fail("source release workflow must remain draft-only")
    if '"status": "blocked-not-built"' not in targets:
        fail("native platforms must remain explicitly blocked until artifacts and evidence exist")
    print("PASS: repository entry points and release documentation are present")
    print("PASS: README and audit disclose the Device Lab and native build limitations")
    print("PASS: Pages remains independent and source releases remain draft-only")
    print("NOTE: this structural audit does not run CI or certify application functionality.")

if __name__ == "__main__":
    main()
