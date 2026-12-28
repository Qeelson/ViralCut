#!/usr/bin/env python3
"""Validate final handover and roadmap completion disclosures."""
from pathlib import Path
import json
import sys

ROOT = Path(__file__).resolve().parents[2]
DOC = ROOT / "docs/release/maintainer-handover.md"
REPORT = ROOT / "docs/release/project-completion-report.md"
STATUS = ROOT / "docs/release/handover-status.json"

def fail(message):
    print(f"FAIL: {message}", file=sys.stderr)
    raise SystemExit(1)

def main():
    try:
        doc = DOC.read_text(encoding="utf-8").lower()
        report = REPORT.read_text(encoding="utf-8").lower()
        data = json.loads(STATUS.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as error:
        fail(f"cannot read handover assets: {error}")
    for phrase in ("not a finished ai clipping product", "what is present", "what is not present",
                   "recommended implementation order", "source release operator checklist",
                   "device and product validation still required", "verification disclosure"):
        if phrase not in doc:
            fail(f"handover document is missing section or disclosure: {phrase}")
    for phrase in ("roadmap outcome", "not production-ready", "still required before the intended product is complete",
                   "verification statement", "product constraints carried forward"):
        if phrase not in report:
            fail(f"completion report is missing section or disclosure: {phrase}")
    if data.get("repository") != "Qeelson/ViralCut" or data.get("branch") != "main":
        fail("handover repository identity must remain Qeelson/ViralCut main")
    if data.get("repositoryHistoryPreserved") is not True or data.get("githubPagesMustRemainEnabled") is not True:
        fail("repository history and GitHub Pages preservation requirements are missing")
    if data.get("productStatus") != "development-not-production-ready":
        fail("handover must not claim production readiness")
    roadmap = data.get("roadmap", {})
    if (roadmap.get("phaseCount"), roadmap.get("stepCount"), roadmap.get("completedSteps"),
        roadmap.get("remainingRoadmapSteps")) != (14, 148, 148, 0):
        fail("roadmap completion totals must be 14 phases and 148 completed steps")
    if roadmap.get("status") != "roadmap-complete-product-implementation-outstanding":
        fail("roadmap completion must remain distinct from product completion")
    native = data.get("nativePackages", {})
    if any(native.get(platform) != "not-built" for platform in ("android", "windows", "macos", "linux")):
        fail("native package status must remain explicit and accurate")
    verification = data.get("verification", {})
    if any(verification.get(key) is not False for key in
           ("ciRunClaimed", "physicalDeviceTestsClaimed", "nativeBuildClaimed", "publicReleaseClaimed")):
        fail("handover must not claim unverified CI, device, build, or release results")
    constraints = data.get("constraints", {})
    if constraints.get("localMediaProcessing") is not True or constraints.get("paidProcessingApis") is not False:
        fail("local-first and no-paid-processing constraints must be preserved")
    if not data.get("nextImplementationPriorities"):
        fail("remaining implementation priorities are missing")
    print("PASS: final report distinguishes roadmap completion from unfinished product implementation")
    print("PASS: repository preservation, local-processing constraints, and verification limits are explicit")

if __name__ == "__main__":
    main()
