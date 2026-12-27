# ViralCut RAM and CPU hints

Phase 3, Step 19

## Purpose

Collect the limited memory and processor information that a browser can expose, while preserving unknown values instead of guessing. This step does not choose a processing profile or start a workload.

## Implementation

- Shared detector: `assets/js/resource-detection.js`.
- Dashboard displays a short summary when browser hints are available.
- `navigator.deviceMemory` is recorded as an approximate, coarse device-memory value in GB.
- `navigator.hardwareConcurrency` is recorded as a browser-reported logical processor count.
- Chromium's non-standard `performance.memory.jsHeapSizeLimit` is recorded separately when exposed. It is the JavaScript heap ceiling, not total RAM.
- Missing or invalid values are returned as `null` with source `unavailable`.

## Accuracy and privacy constraints

- Do not treat deviceMemory as exact installed RAM or free RAM. Browsers may round, cap, or omit it.
- Do not treat hardwareConcurrency as a CPU model, physical core count, clock speed, or guaranteed available cores. Browsers may reduce the value.
- Do not treat JavaScript heap limit as physical memory.
- Do not infer a device performance tier from these values alone.
- No hardware fingerprint, serial number, or identifying device data is collected or transmitted. The detector runs locally and the dashboard only displays the summary.
- A future native adapter may supply OS-authorized memory and processor data, but must identify its source and measurement semantics.

## Acceptance checks

1. Missing navigator values produce nulls and an unavailable label, without throwing.
2. A positive finite deviceMemory value is exposed as an approximate estimate, not exact RAM.
3. A positive integer hardwareConcurrency value is exposed as a logical processor hint.
4. Invalid, zero, negative, or non-finite values are treated as unavailable.
5. JavaScript heap limit is kept in its own field and explicitly labelled as not total RAM.
6. Dashboard shows available hints and includes the accuracy caveat.
7. No resource values are used to start processing or select a quality profile in this step.

## Not included

GPU/NPU, codec support, storage capacity/free space, thermal state, battery, and actual native memory APIs remain separate steps. Real-world benchmarks and resource-aware workload tuning come later.
