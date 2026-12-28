#!/usr/bin/env python3
"""Cross-check the complete Phase 13 integration test surface."""

import json
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[2]
MATRIX = ROOT / "tests" / "platform-matrix.json"
FIXTURES = ROOT / "tests" / "media-fixtures.json"
WORKFLOW = ROOT / ".github" / "workflows" / "ci.yml"
DOC = ROOT / "docs" / "testing" / "cross-platform-integration.md"

REQUIRED_PLATFORMS = {
    "android-entry", "android-midrange", "android-flagship", "android-tablet",
    "windows-desktop", "macos-desktop", "linux-desktop",
    "mobile-browser", "desktop-browser",
}
REQUIRED_CI_CHECKS = (
    "validate_platform_matrix.py",
    "validate_media_fixtures.py",
    "validate_media_decode_tests.py",
    "validate_audio_extraction_tests.py",
    "validate_render_tests.py",
    "validate_export_verification_tests.py",
    "background-lifecycle-tests.mjs",
    "validate_background_recovery_tests.py",
    "validate_android_compatibility.py",
    "validate_windows_compatibility.py",
    "validate_macos_compatibility.py",
    "validate_linux_compatibility.py",
    "validate_desktop_browser_compatibility.py",
    "validate_mobile_browser_compatibility.py",
)


def fail(message):
    print(f"FAIL: {message}", file=sys.stderr)
    raise SystemExit(1)


def main():
    try:
        matrix = json.loads(MATRIX.read_text(encoding="utf-8"))
        fixtures = json.loads(FIXTURES.read_text(encoding="utf-8"))
        workflow = WORKFLOW.read_text(encoding="utf-8")
        doc = DOC.read_text(encoding="utf-8").lower()
    except (OSError, json.JSONDecodeError) as error:
        fail(f"cannot read integration assets: {error}")

    platforms = matrix.get("platforms", [])
    ids = [item.get("id") for item in platforms if isinstance(item, dict)]
    if len(ids) != len(platforms) or len(ids) != len(set(ids)):
        fail("platform matrix contains malformed or duplicate platform IDs")
    missing = sorted(REQUIRED_PLATFORMS.difference(ids))
    if missing:
        fail("platform matrix is missing targets: " + ", ".join(missing))

    matrix_fixtures = {item.get("id") for item in matrix.get("mediaFixtures", [])}
    manifest_fixtures = {item.get("id") for item in fixtures.get("fixtures", [])}
    if not matrix_fixtures or matrix_fixtures != manifest_fixtures:
        fail("platform matrix fixture IDs do not exactly match the media fixture manifest")

    for check in REQUIRED_CI_CHECKS:
        if check not in workflow:
            fail(f"CI workflow is missing integration check: {check}")

    for phrase in ("android", "windows", "macos", "linux", "mobile browser",
                   "desktop browser", "fixture", "release gate", "not tested"):
        if phrase not in doc:
            fail(f"integration documentation is missing {phrase} coverage")

    if "screen-off" not in " ".join(
        " ".join(item.get("limitations", [])) for item in platforms if item.get("runtime") == "browser"
    ).lower():
        fail("browser targets must explicitly document screen-off limitations")

    print(f"PASS: {len(platforms)} platform targets are unique and required targets exist")
    print(f"PASS: {len(manifest_fixtures)} media fixture IDs match across both manifests")
    print(f"PASS: {len(REQUIRED_CI_CHECKS)} cross-platform checks are wired into CI")
    print("NOTE: this is integration-contract validation, not proof of device or native-app compatibility.")


if __name__ == "__main__":
    main()
