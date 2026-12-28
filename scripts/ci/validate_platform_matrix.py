#!/usr/bin/env python3
"""Validate the cross-platform test matrix without claiming device test results."""

import json
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[2]
MATRIX = ROOT / "tests" / "platform-matrix.json"


def fail(message):
    print(f"FAIL: {message}", file=sys.stderr)
    raise SystemExit(1)


def main():
    try:
        data = json.loads(MATRIX.read_text(encoding="utf-8"))
    except FileNotFoundError:
        fail("tests/platform-matrix.json is missing")
    except json.JSONDecodeError as error:
        fail(f"platform matrix is invalid JSON: {error}")

    if data.get("schemaVersion") != 1:
        fail("unsupported or missing schemaVersion")

    platforms = data.get("platforms")
    if not isinstance(platforms, list) or not platforms:
        fail("platforms must be a non-empty array")

    ids = [item.get("id") for item in platforms if isinstance(item, dict)]
    if len(ids) != len(platforms) or any(not value for value in ids):
        fail("every platform entry must be an object with a non-empty id")
    if len(ids) != len(set(ids)):
        fail("platform ids must be unique")

    required = ("platform", "deviceClass", "hardwareTier", "runtime", "coverage")
    allowed_runtimes = {"native", "desktop-native", "browser"}
    for item in platforms:
        missing = [key for key in required if key not in item]
        if missing:
            fail(f"{item['id']} is missing fields: {', '.join(missing)}")
        if item["runtime"] not in allowed_runtimes:
            fail(f"{item['id']} has unsupported runtime classification")
        if not isinstance(item["coverage"], list) or not item["coverage"]:
            fail(f"{item['id']} must declare at least one coverage item")
        if item["runtime"] == "browser":
            limitations = item.get("limitations", [])
            if not limitations:
                fail(f"{item['id']} must state browser runtime limitations")
            combined = " ".join(limitations).lower()
            if "screen-off" not in combined and "screen off" not in combined:
                fail(f"{item['id']} must explicitly limit screen-off assumptions")

    fixture_ids = [item.get("id") for item in data.get("mediaFixtures", [])]
    if not fixture_ids or any(not value for value in fixture_ids):
        fail("mediaFixtures must contain entries with ids")
    if len(fixture_ids) != len(set(fixture_ids)):
        fail("media fixture ids must be unique")

    gates = data.get("releaseGates")
    if not isinstance(gates, list) or len(gates) < 4:
        fail("releaseGates must contain at least four checks")

    expected = {
        "android-entry", "android-midrange", "android-flagship",
        "android-tablet", "windows-desktop", "macos-desktop",
        "linux-desktop", "mobile-browser", "desktop-browser",
    }
    missing_targets = sorted(expected.difference(ids))
    if missing_targets:
        fail("missing required targets: " + ", ".join(missing_targets))

    print(f"PASS: {len(platforms)} unique platform targets")
    print(f"PASS: {len(fixture_ids)} unique media fixtures")
    print("PASS: browser limitations and release gates are declared")
    print("NOTE: this validates the test plan only; it does not execute device tests.")


if __name__ == "__main__":
    main()
