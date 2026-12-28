#!/usr/bin/env python3
"""Generate release notes from the matching Keep a Changelog section."""
from __future__ import annotations
import argparse
from datetime import date
from pathlib import Path
import re
import sys

HEADING = re.compile(r"^## \[(?P<version>[^]]+)\](?: - (?P<date>\d{4}-\d{2}-\d{2}))?\s*$")
SEMVER = re.compile(r"^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z.-]+))?$")

def extract_section(text: str, version: str) -> str:
    lines = text.splitlines()
    start = None
    for index, line in enumerate(lines):
        match = HEADING.match(line.strip())
        if match and match.group("version") == version:
            start = index + 1
            break
    if start is None:
        raise ValueError(f"CHANGELOG.md has no dated section for [{version}]")
    heading = HEADING.match(lines[start - 1].strip())
    if not heading or not heading.group("date"):
        raise ValueError(f"Changelog section [{version}] must include a release date")
    end = len(lines)
    for index in range(start, len(lines)):
        if lines[index].startswith("## "):
            end = index
            break
    body = "\n".join(lines[start:end]).strip()
    if not body:
        raise ValueError(f"Changelog section [{version}] is empty")
    if not re.search(r"^- (?!Add upcoming|Record user-facing|Record behavior|Record security)", body, re.M):
        raise ValueError(f"Changelog section [{version}] has no completed bullet entries")
    return body

def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--tag", required=True)
    parser.add_argument("--changelog", default="CHANGELOG.md")
    parser.add_argument("--output", required=True)
    parser.add_argument("--source-commit", default="")
    args = parser.parse_args()
    match = SEMVER.fullmatch(args.tag)
    if not match:
        parser.error("tag must be vMAJOR.MINOR.PATCH with an optional prerelease suffix")
    version = args.tag[1:] if args.tag.startswith("v") else args.tag
    try:
        body = extract_section(Path(args.changelog).read_text(encoding="utf-8"), version)
    except (OSError, ValueError) as error:
        print(f"ERROR: {error}", file=sys.stderr)
        return 1
    notes = (
        f"# ViralCut {args.tag}\n\n"
        f"**Release date:** {date.today().isoformat()}  \n"
        f"**Source commit:** {args.source_commit or 'see release metadata'}\n\n"
        f"{body}\n\n"
        "## Distribution notes\n\n"
        "- This release contains a source snapshot, not an installable application.\n"
        "- Android APKs and Windows, macOS, and Linux installers are not included.\n"
        "- GitHub Pages remains distributed separately.\n"
        "- Video processing is designed to remain local to the user's device.\n\n"
        "Verify the SHA-256 checksum and GitHub build-provenance attestation before using this source archive.\n"
    )
    Path(args.output).write_text(notes, encoding="utf-8")
    print(f"Generated release notes for {args.tag}")
    return 0

if __name__ == "__main__":
    raise SystemExit(main())
