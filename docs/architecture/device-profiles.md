# ViralCut automatic device profiles

Phase 3, Step 23

## Purpose

Combine the platform, resource, accelerator, codec, and storage detectors into a single structured environment profile. The profile is descriptive only. It must not claim a device is fast, assign a performance tier, or approve processing workloads.

## Profile groups

- `native-mobile`: a detected Android/iOS-class mobile environment with the ViralCut native runtime marker.
- `native-desktop`: a detected computer environment with the ViralCut native runtime marker.
- `mobile-browser`: a detected phone/tablet running ViralCut in a browser.
- `desktop-browser`: a detected computer running ViralCut in a browser.
- `unknown-environment`: insufficient platform evidence.

The current browser app will normally be classified as a browser profile. The native profile labels are reserved for a future validated native runtime; a marker alone is not proof that native processing adapters are complete.

## Evidence included

- OS, form factor, and runtime from Step 18.
- Approximate browser memory and logical processor hints from Step 19.
- WebGPU/WebGL capability hints and unknown NPU state from Step 20.
- Browser playback/decode codec hints from Step 21.
- Origin-scoped website quota and persistence state from Step 22.

Unknown values remain null or are listed in `unknowns`. The profile reports an evidence count to communicate how much information was available.

## Safety and accuracy rules

- No synthetic performance score, low/medium/high hardware tier, or benchmark result is produced.
- Browser hints can be missing, rounded, restricted, or backed by software rendering.
- Codec playback hints are not file-specific decode or export guarantees.
- Website storage quota is not device-wide free space.
- A mobile-browser profile does not imply screen-off/background processing support.
- `workloadApproval` is always false. Later workload admission must inspect the actual media, check native processing support, account for memory/storage/thermal limits, and run bounded tests.
- The profile runs locally and does not upload device information.

## Acceptance checks

1. Each supported platform/runtime/form-factor combination maps to the correct environment group.
2. Missing detector results do not throw and are represented as unknown.
3. Browser evidence is not described as exact hardware capability.
4. NPU remains unknown unless a native capability report explicitly supplies true or false.
5. Profile classification remains `environment-only; performance-unrated`.
6. Workload approval remains false for every profile.
7. Mobile browser profiles explicitly warn that background processing is not established.

## Not included

Performance modes, workload sizing, benchmarks, actual media validation, native hardware APIs, and background execution are separate steps.
