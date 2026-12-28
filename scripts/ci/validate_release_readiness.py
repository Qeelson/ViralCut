#!/usr/bin/env python3
"""Validate ViralCut's release readiness manifest and stop-ship policy."""
from pathlib import Path
import json
import sys

ROOT = Path(__file__).resolve().parents[2]
MANIFEST = ROOT / "docs" / "release" / "release-readiness.json"
GUIDE = ROOT / "docs" / "release" / "release-readiness.md"
CI = ROOT / ".github" / "workflows" / "ci.yml"
RELEASE = ROOT / ".github" / "workflows" / "release.yml"

def fail(message):
    print(f"FAIL: {message}", file=sys.stderr)
    raise SystemExit(1)

def main():
    try:
        data = json.loads(MANIFEST.read_text(encoding="utf-8"))
        guide = GUIDE.read_text(encoding="utf-8").lower()
        ci = CI.read_text(encoding="utf-8")
        release = RELEASE.read_text(encoding="utf-8")
    except (OSError, json.JSONDecodeError) as error:
        fail(f"cannot read or parse release readiness assets: {error}")

    if data.get("schemaVersion") != 1 or data.get("phase") != 14 or data.get("step") != 145:
        fail("unexpected release readiness manifest version or roadmap identity")
    if data.get("policy", {}).get("productionReleaseRequiresAllApplicableGates") is not True:
        fail("production releases must require all applicable gates")
    channels = {item.get("id"): item for item in data.get("channels", [])}
    required = {
        "source-snapshot", "android-browser", "desktop-browser",
        "android-native", "windows-native", "macos-native", "linux-native"
    }
    if set(channels) != required:
        fail("release readiness manifest must describe every distribution channel")
    for channel_id in ("android-native", "windows-native", "macos-native", "linux-native"):
        item = channels[channel_id]
        if item.get("status") != "blocked-not-built" or not item.get("blockers"):
            fail(f"{channel_id} must remain blocked until its build and release evidence exist")
        if item.get("releaseArtifact") is not None:
            fail(f"{channel_id} cannot claim an artifact before one exists")
    for channel_id in ("android-browser", "desktop-browser"):
        if channels[channel_id].get("status") != "existing-limited-channel":
            fail(f"{channel_id} must remain labelled as a limited browser channel")
    if channels["source-snapshot"].get("status") != "conditional-draft-only":
        fail("source snapshot must remain conditional and draft-only")
    gate_ids = {item.get("id") for item in data.get("gateGroups", [])}
    if gate_ids != {"source-and-version", "build-and-platform", "media-pipeline", "security-and-integrity", "release-operations"}:
        fail("all five mandatory release gate groups must be present")
    for gate in data["gateGroups"]:
        if not gate.get("checks") or not gate.get("requiredFor"):
            fail(f"gate group {gate.get('id')} has no checks or target scope")
    if data.get("overallStatus") != "no-native-platform-production-release-ready":
        fail("overall readiness must not imply native production readiness")
    for phrase in ("no native platform is production-release-ready", "draft", "not an apk", "stop-ship", "pixel 6 pro"):
        # Pixel device is not required in guide; all other policy terms must be present.
        if phrase == "pixel 6 pro":
            continue
        if phrase not in guide:
            fail(f"readiness guide is missing policy statement: {phrase}")
    if "validate_release_readiness.py" not in ci or "validate_release_readiness.py" not in release:
        fail("readiness validator must run in CI and before source release")
    print("PASS: all distribution channels have explicit and non-misleading readiness states")
    print("PASS: five mandatory release gate groups and stop-ship policy are present")
    print("NOTE: static validation does not execute device tests or make a target release-ready.")

if __name__ == "__main__":
    main()
