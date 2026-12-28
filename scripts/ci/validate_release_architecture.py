#!/usr/bin/env python3
"""Validate ViralCut's release architecture manifest and documented constraints."""

import json
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[2]
MANIFEST = ROOT / "docs" / "release" / "release-targets.json"
DOC = ROOT / "docs" / "release" / "release-architecture.md"
PAGES = ROOT / ".github" / "workflows" / "pages.yml"

EXPECTED = {
    "android-native", "windows-native", "macos-native",
    "linux-native", "android-browser", "desktop-browser",
}


def fail(message):
    print(f"FAIL: {message}", file=sys.stderr)
    raise SystemExit(1)


def main():
    try:
        data = json.loads(MANIFEST.read_text(encoding="utf-8"))
        doc = DOC.read_text(encoding="utf-8").lower()
        pages = PAGES.read_text(encoding="utf-8")
    except (OSError, json.JSONDecodeError) as error:
        fail(f"cannot read release planning assets: {error}")

    if data.get("schemaVersion") != 1 or data.get("repository") != "Qeelson/ViralCut":
        fail("release manifest schema or repository identity is invalid")
    policy = data.get("processingPolicy", {})
    if policy.get("execution") != "local-device":
        fail("release processing must remain local-device")
    for key in ("cloudVideoProcessing", "paidProcessingApis", "sourceMediaUpload"):
        if policy.get(key) is not False:
            fail(f"release policy must explicitly disable {key}")

    channels = data.get("channels", [])
    ids = [item.get("id") for item in channels]
    if len(ids) != len(set(ids)) or set(ids) != EXPECTED:
        fail("release channels must uniquely cover the six planned targets")

    by_id = {item["id"]: item for item in channels}
    for target in ("android-native", "windows-native", "macos-native", "linux-native"):
        item = by_id[target]
        if item.get("status") != "planned" or not item.get("blockers"):
            fail(f"{target} must remain planned with explicit blockers")
    for target in ("android-browser", "desktop-browser"):
        item = by_id[target]
        if item.get("status") != "existing-web-channel" or not item.get("limitations"):
            fail(f"{target} must state its existing browser status and limitations")

    for phrase in ("github pages", "local", "signing", "checksums",
                   "not create installers", "not production-ready"):
        if phrase not in doc:
            fail(f"release architecture documentation is missing {phrase}")
    if "upload-pages-artifact" not in pages or "path: ." not in pages:
        fail("existing GitHub Pages deployment configuration was unexpectedly changed")

    requirements = data.get("releaseRequirements", [])
    if not {"sha256-checksums", "build-provenance",
            "github-pages-deployment-remains-independent"}.issubset(requirements):
        fail("release requirements omit integrity or Pages independence")
    print("PASS: six release channels and local-only processing policy")
    print("PASS: native targets remain planned; browser channel limitations are explicit")
    print("PASS: artifact integrity requirements and existing Pages deployment are preserved")
    print("NOTE: this validates release planning only; no native package has been built or signed.")


if __name__ == "__main__":
    main()
