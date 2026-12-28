#!/usr/bin/env python3
"""Static Android compatibility contract checks; does not build or test on devices."""
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
GRADLE = ROOT / "android/whisper-runtime/build.gradle"
MANIFEST = ROOT / "android/whisper-runtime/src/main/AndroidManifest.xml"
MATRIX = ROOT / "tests/platform-matrix.json"
README = ROOT / "android/whisper-runtime/README.md"

def fail(message):
    print(f"Android compatibility validation failed: {message}", file=sys.stderr)
    raise SystemExit(1)

for path in (GRADLE, MANIFEST, MATRIX, README):
    if not path.is_file():
        fail(f"required Android compatibility input is missing: {path.relative_to(ROOT)}")

gradle = GRADLE.read_text(encoding="utf-8")
manifest = MANIFEST.read_text(encoding="utf-8")
readme = README.read_text(encoding="utf-8")
matrix = json.loads(MATRIX.read_text(encoding="utf-8"))

min_sdk = re.search(r"minSdk\s+(\d+)", gradle)
target_sdk = re.search(r"targetSdk\s+(\d+)", gradle)
if not min_sdk or int(min_sdk.group(1)) != 26:
    fail("Android library minSdk must remain explicitly documented as API 26.")
if not target_sdk or int(target_sdk.group(1)) < 35:
    fail("targetSdk must include the current mediaProcessing foreground-service contract (API 35+).")
for abi in ("arm64-v8a", "x86_64"):
    if abi not in gradle:
        fail(f"configured Android ABI is missing: {abi}")
if 'android:foregroundServiceType="mediaProcessing"' not in manifest:
    fail("Android manifest must declare mediaProcessing for native processing services.")
if "FOREGROUND_SERVICE_MEDIA_PROCESSING" not in manifest:
    fail("Android manifest is missing the mediaProcessing foreground-service permission.")
if "not a complete Android application" not in readme:
    fail("README must clearly disclose that this module is not an installable app.")

platforms = {item["id"]: item for item in matrix.get("platforms", [])}
android_native = [p for p in platforms.values() if p.get("platform") == "Android" and p.get("runtime") == "native"]
required = {"android-entry", "android-midrange", "android-flagship", "android-tablet"}
if not required.issubset(platforms):
    fail("Android device-class coverage is incomplete in tests/platform-matrix.json.")
for item in android_native:
    if not item.get("coverage"):
        fail(f"Android target has no coverage list: {item.get('id')}")
    if "export-integrity" not in item["coverage"]:
        fail(f"Android target lacks export-integrity coverage: {item.get('id')}")

tablet = platforms["android-tablet"]
tablet_required = {
    "portrait-landscape-rotation", "split-screen-multi-window",
    "resizable-window", "keyboard-navigation", "touch-targets",
    "file-picker-rotation", "safe-area-insets", "process-resize-resume"
}
if not tablet_required.issubset(set(tablet.get("coverage", []))):
    fail("Android tablet coverage is missing required rotation, resize, input or picker scenarios.")
if not {"screen-size-and-density", "window-size-class", "orientation"}.issubset(
    set(tablet.get("requiredEvidence", []))
):
    fail("Android tablet evidence must record display density, window size class and orientation.")

print("Android compatibility contract is structurally valid.")
print("This check does not compile an APK or establish physical-device compatibility.")
