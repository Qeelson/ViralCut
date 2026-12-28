#!/usr/bin/env python3
"""Validate the cross-platform background lifecycle test contract."""

import json
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[2]
TEST = ROOT / "scripts" / "testing" / "background-lifecycle-tests.mjs"
CONTRACT = ROOT / "assets" / "js" / "background-processing-contract.js"
DOC = ROOT / "docs" / "testing" / "background-recovery-tests.md"
WORKFLOW = ROOT / ".github" / "workflows" / "ci.yml"
MATRIX = ROOT / "tests" / "platform-matrix.json"


def fail(message):
    print(f"FAIL: {message}", file=sys.stderr)
    raise SystemExit(1)


def main():
    try:
        test = TEST.read_text(encoding="utf-8")
        contract = CONTRACT.read_text(encoding="utf-8")
        doc = DOC.read_text(encoding="utf-8")
        workflow = WORKFLOW.read_text(encoding="utf-8")
        matrix = json.loads(MATRIX.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as error:
        fail(f"cannot read background test assets: {error}")
    for token in ("sourceRevalidated", "resourcesRechecked", "safeCheckpointSaved",
                  "interruptionReason", "outputsVerified", "screenOffExecution"):
        if token not in contract or token not in test:
            fail(f"background contract/test is missing {token}")
    for token in ("recovery_required", "process_terminated", "browser-screenoff", "assert.equal"):
        if token not in test:
            fail(f"lifecycle scenario missing {token}")
    if "background-lifecycle-tests.mjs" not in workflow:
        fail("CI workflow does not run the lifecycle tests")
    if "validate_background_recovery_tests.py" not in workflow:
        fail("CI workflow does not validate the test contract")
    ids = {item.get("id"): item for item in matrix.get("platforms", [])}
    for platform_id in ("android-entry", "android-midrange", "android-flagship",
                        "android-tablet", "windows-desktop", "macos-desktop",
                        "linux-desktop", "mobile-browser", "desktop-browser"):
        item = ids.get(platform_id)
        if not item:
            fail(f"platform matrix is missing {platform_id}")
        coverage = set(item.get("coverage", []))
        if not {"pause-resume", "recovery"}.issubset(coverage):
            fail(f"{platform_id} lacks pause-resume and recovery coverage")
    for phrase in ("screen-off", "force-stop", "checkpoint", "browser", "native"):
        if phrase not in doc.lower():
            fail(f"documentation is missing {phrase} limitation or scenario")
    print("PASS: background lifecycle scenarios, platform matrix, and limitations are defined")
    print("NOTE: contract validation is separate from running the JavaScript lifecycle tests or device tests.")


if __name__ == "__main__":
    main()
